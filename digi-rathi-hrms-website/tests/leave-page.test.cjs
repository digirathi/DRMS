const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../notifications-ui.js'),'utf8');
function fixture(){
  const leave={},results={scrollIntoView(){}},handlers={},dialog={};
  const request=(id,employee_id,status,dates)=>({id,employee_id,status,dates,policy:{name:'Annual'},reason:'Travel',decision_note:'Plans changed',days:dates.length,day_type:'FULL',start_date:dates[0],end_date:dates.at(-1)});
  const requests=[
    request('self','SA','PENDING_APPROVAL',['2026-12-18']),
    request('cancel','A','CANCELLATION_REQUESTED',['2026-12-18','2026-12-21']),
    request('pending','B','PENDING_APPROVAL',['2026-12-20']),
    request('future','A','APPROVED',['2026-12-25']),
    request('later','C','APPROVED',['2026-12-26'])
  ];
  const ctx={window:{},document:{
    addEventListener:(k,f)=>handlers[k]=f,querySelector:()=>null,getElementById:id=>id==='leave'?leave:results
  },appState:{backendUser:{},role:'Super Admin'},currentUser:()=>({id:'SA'}),
  employees:['SA','A','B','C'].map(id=>({id,name:'Staff '+id,role:id==='SA'?'Super Admin':'Employee'})),
  HRDomain:require('../domain'),EmployeeDomain:{companyDate:()=>'2026-12-18'},LocalHRMS:{data:{hr:{requests,balances:[],leaveTypes:[]}}},
  HRWorkspaceUI:{icon:String,select:()=>'',table:(_,rows)=>rows.join(''),badge:String,row:r=>r.join(' '),details:JSON.stringify,area:()=>'',dialog:(a,b,c,submit)=>Object.assign(dialog,{html:c,submit,title:a}),field:String,empty:String},
  escapeHtml:String,refreshIcons(){},AbortSignal,URLSearchParams,location:{search:''}};
  vm.runInNewContext(source,ctx);
  ctx.window.renderLeave();
  return {ctx,leave,results,dialog,handlers,requests,click:(hrAction,id)=>handlers.click({target:{closest:()=>({dataset:{hrAction,id}})}})};
}
test('Super Admin review queue excludes self and shows cancellation context',async()=>{
  const {leave,click,dialog}=fixture();
  assert.match(leave.innerHTML,/Needs my review<strong>2 /);
  await click('leave-filter','REVIEW');
  assert.doesNotMatch(leave.innerHTML,/Staff SA/);
  await click('review','cancel');
  assert.match(dialog.html,/Cancellation reason.*Plans changed/);
  await click('leave-tab','personal');
  assert.match(leave.innerHTML,/Staff SA/);
  assert.doesNotMatch(leave.innerHTML,/Staff A|data-hr-action="review"/);
});
test('Absence shortcuts count unique staff and keep pending cancellations until reviewed',async()=>{
  const {leave,click,handlers,results}=fixture();
  assert.match(leave.innerHTML,/Next 7 days<strong>1 /);
  await click('leave-filter','WEEK');
  assert.match(leave.innerHTML,/1\u20132 of 2/);
  assert.doesNotMatch(leave.innerHTML,/Staff C/);
  await click('leave-filter','TODAY');
  assert.match(leave.innerHTML,/CANCELLATION_REQUESTED/);
  handlers.change({target:{name:'hnMonth',value:'2027-01'}});
  assert.match(leave.innerHTML,/No matching/);
  await click('leave-reset','');
  handlers.input({target:{id:'hnLeaveSearch',value:'pending'}});
  assert.match(results.innerHTML,/Staff B/);
  assert.doesNotMatch(results.innerHTML,/Staff A/);
});
test('Pagination resets after filtering and management tools remain accessible',async()=>{
  const {leave,click,handlers,requests}=fixture();
  for(let i=0;i<10;i++)requests.push({...requests[4],id:'item'+i});
  await click('leave-filter','ALL');
  assert.match(leave.innerHTML,/1\u201312 of 15/);
  await click('leave-page','1');
  assert.match(leave.innerHTML,/13\u201315 of 15/);
  handlers.change({target:{name:'hnLeaveStatus',value:'REVIEW'}});
  assert.match(leave.innerHTML,/1\u20132 of 2/);
  await click('leave-tab','balances');
  assert.match(leave.innerHTML,/Assign leave/);
  await click('leave-tab','policies');
  assert.match(leave.innerHTML,/Add leave policy/);
  await click('leave-tab','requests');
  assert.match(leave.innerHTML,/1\u20132 of 2/);
});

test('Assign leave previews individual quotas and confirms only on the final step',async()=>{
  const {ctx,leave,dialog,click}=fixture();
  assert.match(leave.innerHTML,/data-hr-action="assign"/);
  ctx.employees.forEach(p=>p.status='Active');
  ctx.LocalHRMS.data.hr.leaveTypes=[{id:'paid',name:'Paid',active:true,isPaid:true,leavesAllowedPerYear:12,version:1}];
  const calls=[];
  ctx.apiRequest=async(path,opt)=>{
    calls.push([path,JSON.parse(opt.body)]);
    return {rows:calls.length===1?[{id:'A',missing:true}]:[{id:'A',joined:'2026-07-03',months:6,quota:6,previous:0,available:6,version:0}]};
  };
  ctx.LocalHRMS.reload=async()=>{};
  ctx.HRWorkspaceUI.finish=ctx.renderAll=()=>{};
  await click('assign');
  assert.match(dialog.html,/nearest half-day/);
  await dialog.submit({scope:'selected',year:'2026',typeId:'paid',reason:'Annual review'},{elements:{employeeIds:{selectedOptions:[{value:'A'}]}}});
  assert.equal(dialog.title,'Enter missing joining dates');
  await dialog.submit({joined0:'2026-07-03'});
  assert.match(dialog.html,/Staff A.*6 0 6 6/);
  assert.ok(calls.every(([url])=>url.endsWith('/preview')));
  await dialog.submit();
  assert.equal(calls[2][0],'/api/admin/leave/assign');
  assert.deepEqual(calls[2][1].joiningDates,{A:'2026-07-03'});
  assert.deepEqual(calls[2][1].expectedVersions,{A:0});
});
