const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./cloud-harness.cjs');
const {clockSlot}=require('../attendance-policy');
const {notificationMessage}=require('../mailer');
const endpoint='/api/v1/attendance/clock-in-alert';
const poll=async c=>{
  const r=await c.call(endpoint,'POST',{});
  assert.equal(r.status,200,JSON.stringify(r.body));
  return r.body.alert;
};
const minutes=n=>n*60000;

test('IST clock alerts use the correct shift date on both sides of midnight',()=>{
  assert.equal(clockSlot('12:10 AM - 09:10 AM',Date.parse('2026-10-19T23:49:59+05:30')),null);
  const pre=clockSlot('12:10 AM - 09:10 AM',Date.parse('2026-10-19T23:50:00+05:30'));
  assert.equal(pre.day,'2026-10-20');
  assert.equal(pre.offset,-20);
  const late=clockSlot('23:40 - 08:40',Date.parse('2026-10-21T00:40:00+05:30'));
  assert.equal(late.day,'2026-10-20');
  assert.equal(late.offset,60);
  assert.equal(clockSlot('23:40 - 08:40',Date.parse('2026-10-21T00:55:00+05:30')),null);
});

test('three distinct alerts per shift and channel for staff, HR and team leads only',async()=>{
 const h=await harness();
 try{
  const owner=await h.setup(),users=[];
  for(const role of ['EMPLOYEE','TEAM_LEAD','HR_ADMIN'])users.push(await(await h.add(owner,role.toLowerCase()+'@example.test',role)).activate());
  h.db.exec("UPDATE employees SET shift='10:20 AM - 07:20 PM'");
  const worker=h.client();
  for(const [advance,label] of [[0,'Clock-in reminder'],[50,'1 of 2'],[30,'2 of 2']]){
    h.advance(minutes(advance));
    const queued=await worker.call('/api/internal/email/claim','POST',{});
    assert.equal(queued.status,200,JSON.stringify(queued.body));
    const messages=queued.body.messages;
    assert.equal(messages.length,3);
    for(const m of messages){
      assert.equal(m.kind,'CLOCK_IN_REMINDER');
      const email=notificationMessage({...m.values,websiteUrl:'https://hrms.company.test'});
      assert.ok(email.subject.includes(label));
      assert.match(email.text,/10:20 IST/);
      assert.match(email.text,/20\/10\/2026/);
      assert.equal((await worker.call('/api/internal/email/complete','POST',{id:m.id,lease:m.lease,accepted:true})).status,200);
    }
    assert.equal(await poll(owner),null);
    for(const {client} of users){
      const tabs=await Promise.all([poll(client),poll(client)]);
      assert.equal(tabs.filter(Boolean).length,1);
      assert.ok(tabs.find(Boolean).title.includes(label));
    }
    assert.equal((await worker.call('/api/internal/email/claim','POST',{})).body.messages.length,0);
  }
  assert.equal(h.db.prepare("SELECT count(*) n FROM email_outbox WHERE kind='CLOCK_IN_REMINDER'").get().n,9);
 }finally{await h.close();}
});

test('clock-in cancels queued email, suppresses later reminders, and off days are skipped',async()=>{
 const h=await harness();
 try{
  const owner=await h.setup(),staff=await(await h.add(owner,'punched@example.test')).activate();
  h.db.exec("UPDATE employees SET shift='10:20 - 19:20'");
  assert.ok(await poll(staff.client));
  assert.equal((await staff.client.call('/api/v1/attendance/clock-in','POST',{mode:'WFH'})).status,201);
  await h.drain();
  assert.equal(h.db.prepare("SELECT status FROM email_outbox WHERE kind='CLOCK_IN_REMINDER'").get().status,'CANCELLED');
  h.advance(minutes(50));
  assert.equal(await poll(staff.client),null);
  h.advance(minutes(30));
  assert.equal(await poll(staff.client),null);
  await staff.client.call('/api/v1/attendance/clock-out','POST',{});
  h.advance(minutes(1440-80));
  h.db.exec("INSERT INTO holidays(id,date,name) VALUES('holiday','2026-10-21','Company holiday')");
  const claim=async()=>h.client().call('/api/internal/email/claim','POST',{});
  assert.deepEqual((await claim()).body.messages,[]);
  h.advance(minutes(3*1440));
  assert.deepEqual((await claim()).body.messages,[]);
 }finally{await h.close();}
});

test('approved leave covering shift start and future joining dates suppress alerts',async()=>{
 const h=await harness();
 try{
  const owner=await h.setup();
  const assigned=async label=>(await h.add(owner,label+'@example.test')).activate();
  const future=await assigned('future');
  h.db.prepare('INSERT INTO employee_onboarding(employee_id,record) VALUES(?,?)').run(future.id,h.nativeAuth.seal({joiningDate:'2026-11-01'}));
  h.db.prepare('UPDATE employees SET shift=? WHERE id=?').run('10:20 - 19:20',future.id);
  assert.equal(await poll(future.client),null);
  for(const dayType of ['FULL','FIRST_HALF','SECOND_HALF']){
    const staff=await assigned(dayType.toLowerCase());
    h.db.prepare('UPDATE employees SET shift=? WHERE id=?').run('10:20 - 19:20',staff.id);
    const r=await staff.client.call('/api/v1/leave/requests','POST',{typeId:'unpaid',startDate:'20/10/2026',endDate:'20/10/2026',dayType,reason:'Test leave request'});
    assert.equal(r.status,201,JSON.stringify(r.body));
    const approval=await owner.call('/api/v1/leave/requests/'+r.body.id+'/decision','POST',{version:1,decision:'APPROVED',reason:'Test approval'});
    assert.equal(approval.status,200,JSON.stringify(approval.body));
    assert.equal(Boolean(await poll(staff.client)),dayType==='SECOND_HALF');
  }
 }finally{await h.close();}
});

test('open workspace shows one toast and one bell item per due slot, never for Super Admin',async()=>{
 const vm=require('node:vm'),fs=require('node:fs'),timers=[],toasts=[],notifications=[];
 const person={id:'A',name:'Pat',role:'Team Lead',status:'Active',shift:'09:00 - 18:00'};
 let renders=0;
 const ctx={
  Date:class extends Date{static now(){return Date.parse('2026-10-20T08:40:00+05:30');}},
  HRDomain:require('../domain'),EmployeeDomain:require('../employee-domain'),AttendancePolicy:require('../attendance-policy'),
  appState:{role:'Employee',backendUser:{employeeCode:'A'}},employees:[],notifications,leaveStore:{},
  currentUser:()=>person,document:{addEventListener(){}},setInterval:fn=>timers.push(fn),AbortSignal,
  HRWorkspaceUI:{},escapeHtml:String,applyAttendanceState(){},renderNotifications(){renders++;},showToast:t=>toasts.push(t),
  apiRequest:async path=>path.endsWith('bootstrap')?{employees:[person],corrections:[],records:[]}:
    path.endsWith('clock-in-alert')?{alert:{employeeId:'A',message:'Clock in',title:'Reminder',time:'08:40'}}:{}
 };
 ctx.window=ctx;
 vm.runInNewContext(fs.readFileSync(require.resolve('../local-backend-ui.js'),'utf8'),ctx);
 await ctx.LocalHRMS.reload();
 const tick=timers.find(t=>t.name==='checkClockAlert');
 await tick();
 assert.equal(renders,1);
 assert.equal(notifications[0].read,false);
 assert.equal(toasts.length,1);
 ctx.appState.role='Super Admin';
 person.shift='09:01 - 18:00';
 ctx.Date.now=()=>Date.parse('2026-10-20T08:41:00+05:30');
 await tick();
 assert.equal(toasts.length,1);
});
