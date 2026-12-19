const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const D=require('../domain'),E=require('../employee-domain'),P=require('../attendance-policy');
const ui=fs.readFileSync(require.resolve('../local-backend-ui.js'),'utf8');
const today='2026-12-16';
const staff=id=>({id,name:id,role:id==='SA'?'Super Admin':'Employee',status:'Active',shift:'09:00 - 18:00'});
const punch=(id,mode='OFFICE')=>({employeeId:id,date:today,mode,clockIn:'09:45',clockOut:'18:15'});
function fixture(){
  return {
    employees:['SA','A','B','C','D','E'].map(staff),records:[],corrections:[],holidays:[],
    hr:{absences:[],requests:[],slips:[]},policy:P.defaults,weekendSchedules:[]
  };
}
async function dashboard(data,role='Super Admin',time='19:00',view='renderDashboard'){
  const root={};
  const now=Date.parse(today+'T'+time+':00+05:30');
  const context={
    Date:class extends Date {static now(){return now;}},
    HRDomain:D,AttendancePolicy:P,EmployeeDomain:{...E,companyDate:(v=now)=>E.companyDate(v)},
    HRWorkspaceUI:{icon:()=>'',row:cells=>cells.join(' '),table:(_,rows)=>rows.join(' '),details:()=>'',metrics:JSON.stringify},escapeHtml:v=>String(v).replaceAll('<','&lt;'),
    document:{addEventListener(){},getElementById:()=>root},setInterval(){},
    appState:{role,backendUser:{employeeCode:'SA'}},currentUser:()=>({id:'SA',name:'Test Admin'}),
    employees:[],leaveStore:{},notifications:[],applyAttendanceState(){},
    apiRequest:async path=>path.endsWith('bootstrap')?data:{}
  };
  context.window=context;
  vm.runInNewContext(ui,context);
  await context.LocalHRMS.reload();
  context[view]();
  return root.innerHTML;
}
function values(html){
  return Object.fromEntries([...html.matchAll(/<span>([^<]+)<\/span>\s*<strong[^>]*>([^<]+)<\/strong>/g)].map(([,label,value])=>[label,value]));
}
test('today uses active staff, distinct punches, confirmed lateness and approved leave',async()=>{
  const d=fixture();
  d.employees.push({...staff('Old'),status:'Inactive'});
  d.records=[punch('SA'),punch('SA'),punch('Old'),punch('A','WFH'),{...punch('B'),clockOut:''},
    {...punch('C'),date:'2026-12-15'},{employeeId:'D',date:today,status:'ON_LEAVE'}];
  d.hr.requests=[{employee_id:'E',dates:[today],day_type:'FIRST_HALF',status:'CANCELLATION_REQUESTED'}];
  d.corrections=[{employee_id:'A',status:'PENDING_REVIEW',date:today}];
  const cards=values(await dashboard(d));
  assert.equal(cards['Total employees'],'6');
  assert.equal(cards['Present today'],'3');
  assert.equal(cards['In office today'],'2');
  assert.equal(cards['WFH today'],'1');
  assert.equal(cards['Late today'],'1');
  assert.equal(cards['On leave today'],'2');
  assert.equal(cards['Absent today'],'1');
  assert.equal(cards['Attendance corrections'],'1');
});
test('shift time, overnight shifts, holidays and pending corrections prevent false absences',async()=>{
  const d=fixture();
  d.employees[0].shift='22:00 - 06:00';
  d.corrections=[{employee_id:'A',status:'PENDING_REVIEW',date:today}];
  assert.equal(values(await dashboard(d,'Super Admin','08:00'))['Absent today'],'0');
  assert.equal(values(await dashboard(d))['Absent today'],'4');
  d.holidays=[{date:today,name:'<holiday>'}];
  d.records=[punch('B')];
  const html=await dashboard(d);
  assert.match(html,/&lt;holiday>/);
  assert.equal(values(html)['Absent today'],'0');
  assert.equal(values(html)['Late today'],'0');
  assert.equal(values(html)['Present today'],'1');
});
test('cloud queues exclude self reviews and distinguish current payroll from all drafts',async()=>{
  const d=fixture();
  d.provider='SUPABASE';
  d.extra={bankRequests:[{employee_id:'SA',status:'PENDING'},{employee_id:'A',status:'PENDING'}],
    assets:[{status:'Available'},{status:'Assigned'}],tickets:[{status:'In progress'},{status:'Open'},{status:'Resolved'}]};
  d.hr.requests=[{employee_id:'SA',status:'PENDING_APPROVAL'},{employee_id:'A',status:'PENDING_APPROVAL'},{employee_id:'B',status:'CANCELLATION_REQUESTED'}];
  d.hr.slips=[{year:2026,month:11,status:'DRAFT',employee_id:'A'}];
  const html=await dashboard(d),cards=values(html);
  assert.doesNotMatch(html,/Supabase connected|lb-live/);
  assert.match(html,/Clock in · WFH/);
  assert.equal(cards['Pending leaves'],'2');
  assert.equal(cards['Bank changes'],'1');
  assert.equal(cards['Salary drafts'],'1');
  assert.equal(cards['Payroll status'],'Not started');
  assert.match(html,/Available assets \(1\)/);
  assert.match(html,/Unresolved tickets \(2\)/);
  d.hr.slips.push({year:2026,month:12,status:'DRAFT',employee_id:'B'});
  assert.equal(values(await dashboard(d))['Payroll status'],'Draft');
  d.hr.slips[1].status='FINALIZED';
  assert.equal(values(await dashboard(d))['Payroll status'],'In progress');
  d.hr.slips=d.employees.map(p=>({year:2026,month:12,status:'FINALIZED',employee_id:p.id}));
  assert.equal(values(await dashboard(d))['Payroll status'],'Finalized');
});
test('company cards are shared by HR and Super Admin and local shortcuts omit cloud-only tools',async()=>{
  const html=await dashboard(fixture());
  assert.equal((html.match(/class="sa-stat"/g)||[]).length,8);
  assert.match(html,/data-local-action="onboard"/);
  assert.match(html,/data-hr-action="prepare-payroll"/);
  assert.match(html,/data-sb-action="holiday"/);
  assert.doesNotMatch(html,/Register asset|Bank changes|Employee directory/);
  for(const role of ['HR Admin','Employee']){
    const other=await dashboard(fixture(),role);
    if(role==='HR Admin'){
      assert.match(other,/sa-stats/);
      assert.match(other,/Prepare payroll/);
    }else assert.doesNotMatch(other,/sa-stats|Prepare payroll|Salary drafts|Quick actions/);
    assert.match(other,/My attendance/);

  }
});

test('dashboard header offers sign out for every signed-in role',async()=>{
  for(const role of ['Super Admin','HR Admin','Employee']){
    const header=(await dashboard(fixture(),role)).split('</header>')[0];
    assert.match(header,/data-local-action="logout"[^>]*>Sign out<\/button>/);
  }
});
test('full profile name, image and role badge appear on the Super Admin dashboard',async()=>{
 const d=fixture();
 d.identity={avatar:'photo.png',company:{name:'Example Ltd'}};
 const html=await dashboard(d);
 assert.match(html,/Hello, Test Admin<\/h2>/);
 assert.match(html,/class="sa-role">Super Admin</);
 assert.match(html,/src="photo.png"/);
 assert.match(html,/Example Ltd/);
 assert.match(await dashboard(d,'HR Admin'),/class="sa-role">HR Admin/);
});

test('Settings directs owners to staff setup until an HR reviewer is eligible',async()=>{
  const d=fixture(),settings=()=>dashboard(d,'Super Admin','19:00','renderSettings');
  const hr=d.employees[1];
  hr.role='HR Admin';
  hr.accountState='PASSWORD_SETUP';
  const empty=await settings();
  assert.match(empty,/completed first sign-in/);
  assert.match(empty,/data-local-action="employees"/);
  assert.doesNotMatch(empty,/Choose HR reviewer/);
  hr.accountState='ACTIVE';
  assert.match(await settings(),/Choose HR reviewer/);
  assert.doesNotMatch(await dashboard(d,'HR Admin','19:00','renderSettings'),/Independent review/);
});

test('Team Lead dashboard shows only the department schedule and employee tools',async()=>{
 const d=fixture();
 d.employees[0].role='Team Lead';
 d.employees[0].department='Support';
 d.planning={departments:[{department:'Support',count:5,starts:[]}],events:[],leave:[{department:'Support',name:'Sam',dates:[today],start_date:today,end_date:today,status:'PENDING_APPROVAL',day_type:'FIRST_HALF'}]};
 const html=await dashboard(d,'Employee');
 assert.match(html,/Upcoming department leave/);
 assert.match(html,/Sam.*First half.*Requested/);
 assert.doesNotMatch(html,/sa-stats|Prepare payroll|Review leave/);
 d.employees[0].role='Employee';
 assert.doesNotMatch(await dashboard(d,'Employee'),/Upcoming department leave/);
});

test('coverage subtracts only approved leave in the relevant half and respects holidays',async()=>{
 const d=fixture();
 const leave=(status,day_type)=>({status,day_type,department:'Ops',name:'Colleague',start_date:today,end_date:today,dates:[today]});
 d.planning={departments:[{department:'Ops',count:6,starts:['2027-01-02']}],events:[{name:'Sam',kind:'Birthday',day:today}],
   leave:[leave('APPROVED','FIRST_HALF'),leave('CANCELLATION_REQUESTED','FULL'),leave('PENDING_APPROVAL','SECOND_HALF')]};
 d.employees[1].department='Ops';
 d.employees[1].probationUntil='2027-01-03';
 const html=await dashboard(d,'HR Admin');
 assert.match(html,/4 \/ 6<\/strong><strong>5 \/ 6/);
 assert.match(html,/Sam · Birthday/);
 assert.match(html,/data-local-action="review-probation"/);
 d.employees[1].probationReviewedUntil='2027-01-03';
 d.holidays.push({date:today,name:'Holiday'});
 const closed=await dashboard(d,'HR Admin');
 assert.match(closed,/0 \/ 6<\/strong><strong>0 \/ 6/);
 assert.doesNotMatch(closed,/data-local-action="review-probation"/);
 d.employees[0].role='Team Lead';
 assert.doesNotMatch(await dashboard(d,'Employee'),/confirmation reviews|dpDepartment/);
});
test('missing clock-out alerts use shift end and do not show colleagues to Team Leads',async()=>{
 const d=fixture();
 d.employees[0].role='Team Lead';
 d.records=['SA','A'].map(id=>({id,employeeId:id,date:today,checkInAt:today+'T09:00:00+05:30',shift:'09:00 - 18:00'}));
 assert.doesNotMatch(await dashboard(d,'Employee','17:58'),/Missing clock-outs/);
 assert.match(await dashboard(d,'Employee'),/Missing clock-outs · 1/);
 assert.match(await dashboard(d,'HR Admin'),/Missing clock-outs · 2/);
 d.records[0].shift='18:00 - 03:00';
 assert.doesNotMatch(await dashboard(d,'Employee'),/Missing clock-outs/);
});
