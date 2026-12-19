const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./cloud-harness.cjs');
const bootstrap=async c=>(await c.call('/api/v1/local/bootstrap')).body;
const leave={typeId:'unpaid',startDate:'21/10/2026',endDate:'21/10/2026',dayType:'FULL',reason:'Private leave reason'};
const decision={version:1,decision:'APPROVED',note:'Reviewed by administrator',reason:'Reviewed by administrator'};
test('Team Leads see department dates without reasons, other departments or review access',async()=>{
 const h=await harness();
 try{
  const owner=await h.setup();
  const add=async (email,role)=>(await h.add(owner,email+'@example.test',role)).activate();
  const lead=await add('lead','TEAM_LEAD'),member=await add('staff'),other=await add('other'),hr=await add('hr','HR_ADMIN');
  h.db.prepare('UPDATE employees SET department=? WHERE id=?').run('Sales',other.id);
  const request=async c=>c.call('/api/v1/leave/requests','POST',leave);
  const pending=await request(member.client);
  assert.equal(pending.status,201);
  assert.equal((await request(other.client)).status,201);
  const path='/api/v1/leave/requests/'+pending.body.id+'/decision';
  const data=await bootstrap(lead.client);
  assert.equal(data.employees.length,1);
  assert.equal(data.employees[0].role,'Team Lead');
  assert.equal(data.hr.requests.length,0);
  assert.equal(data.planning.leave.length,1);
  assert.deepEqual(Object.keys(data.planning.leave[0]).sort(),['dates','day_type','department','end_date','name','start_date','status']);
  assert.equal(data.planning.leave[0].status,'PENDING_APPROVAL');
  assert.deepEqual((await bootstrap(member.client)).planning,null);
  assert.equal((await lead.client.call(path,'POST',decision)).status,403);
  assert.equal((await lead.client.call('/api/admin/leave/audit')).status,403);
  assert.equal((await hr.client.call(path,'POST',decision)).status,200);
  assert.equal((await bootstrap(lead.client)).planning.leave[0].status,'APPROVED');
  const own=await request(hr.client);
  assert.equal((await hr.client.call('/api/v1/leave/requests/'+own.body.id+'/decision','POST',decision)).status,403);
  assert.equal((await hr.client.call('/api/admin/leave/manual','POST',{...leave,employeeId:hr.id})).status,403);
  const correction=await hr.client.call('/api/v1/attendance/corrections','POST',{date:'2026-10-18',clockIn:'09:00',clockOut:'18:00',workMode:'WFH',reason:'Forgot my punch'});
  assert.equal(correction.status,201);
  assert.equal((await hr.client.call('/api/v1/attendance/corrections/'+correction.body.id+'/decision','POST',decision)).status,403);
  const employee=(await bootstrap(owner)).employees.find(p=>p.id===lead.id);
  assert.equal((await hr.client.call('/api/v1/employees/'+lead.id,'PUT',{role:'EMPLOYEE',version:employee.version,reason:'Changed responsibilities'})).status,200);
  assert.deepEqual((await bootstrap(lead.client)).planning,null);
 }finally{await h.close();}
});

test('department events hide years and private records, and only independent admins close reminders',async()=>{
 const h=await harness();
 try{
  const owner=await h.setup();
  const lead=await(await h.add(owner,'calendar@example.test','TEAM_LEAD')).activate();
  const peer=await(await h.add(owner,'birthday@example.test')).activate();
  const hr=await(await h.add(owner,'ops@example.test','HR_ADMIN')).activate();
  const until='2026-11-02';
  h.db.prepare('UPDATE employees SET probation_until=? WHERE id IN (?,?)').run(until,peer.id,hr.id);
  const original={dateOfBirth:'1991-10-23',joiningDate:'2023-10-20',personalEmail:'private@hidden.test'};
  h.db.prepare('INSERT INTO employee_onboarding(employee_id,record) VALUES(?,?)').run(peer.id,h.nativeAuth.seal(original));
  const {planning}=await bootstrap(lead.client);
  assert.deepEqual(planning.events.map(e=>e.day),['2026-10-20','2026-10-23']);
  assert.doesNotMatch(JSON.stringify(planning),/1991|2023|hidden|probation|email/i);
  assert.equal((await bootstrap(peer.client)).planning,null);
  const review=(client,id,end=until)=>client.call('/api/v1/employees/'+id+'/probation-review','POST',{until:end});
  assert.equal((await review(lead.client,peer.id)).status,403);
  assert.equal((await review(hr.client,hr.id)).status,403);
  assert.equal((await review(hr.client,peer.id,'2026-11-01')).status,409);
  assert.equal((await review(hr.client,peer.id)).status,200);
  assert.equal((await review(hr.client,peer.id)).status,409);
  const employee=(await bootstrap(hr.client)).employees.find(p=>p.id===peer.id);
  assert.equal(employee.probationUntil,until);
  assert.equal(employee.probationReviewedUntil,until);
 }finally{await h.close();}
});
