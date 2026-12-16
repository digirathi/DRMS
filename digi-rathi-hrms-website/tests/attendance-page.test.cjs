const test=require('node:test'),assert=require('node:assert/strict');
const {model,filter,csv}=require('../attendance-page.js');
const today='2026-12-16',now=Date.parse(today+'T19:00:00+05:30');
const staff=[{id:'SA',name:'Owner',role:'Super Admin'},{id:'E1',name:'Riya',role:'Employee'},{id:'E2',name:'Jay',role:'Employee'}];
const data={
 records:[
  {employeeId:'SA',date:today,mode:'WFH',checkInAt:today+'T09:00:00+05:30'},
  {employeeId:'E1',date:today,mode:'OFFICE',checkInAt:today+'T09:00:00+05:30',checkOutAt:today+'T18:01:45+05:30',verification:'GPS_VERIFIED'},
  {employeeId:'E2',date:today,status:'ON_LEAVE'},
  {employeeId:'E1',date:'2026-11-25',checkInAt:'2026-11-25T22:00:00+05:30',checkOutAt:'2026-11-26T06:00:00+05:30'},
  {employeeId:'SA',date:'2026-11-14',checkInAt:'2026-11-14T09:00:00+05:30'}
 ],
 corrections:[
  {employee_id:'E2',date:today,status:'APPROVED'},
  {employee_id:'SA',date:today,status:'PENDING_REVIEW'},
  {employee_id:'E1',date:'2026-11-25',status:'PENDING_REVIEW'}
 ]
};
const team=model(data,staff,'SA','Super Admin',true,now);
test('summary separates today from older shifts and prioritizes actionable corrections',()=>{
 assert.deepEqual(team.metrics.map(m=>m[1]),[1,1,1,2]);
 assert.deepEqual(team.requests.map(r=>r.review),[true,false,false]);
 assert.equal(team.requests[0].employee_id,'E1');
 assert.equal(team.requests[1].employee_id,'SA');
 assert.equal(team.records.at(-1).state,'Missing out');
});
test('employee and personal scopes filter records and requests before counts and export',()=>{
 const personal=model(data,staff,'SA','Super Admin',false,now);
 assert.deepEqual(personal.metrics.map(m=>m[1]),[1,0,0,1]);
 const emp=model(data,staff,'E1','Employee',true,now);
 assert.equal(emp.all,false);
 assert.equal(emp.requests.length,1);
 assert.equal(emp.requests[0].review,false);
 assert.equal(emp.records.length,2);
 assert.doesNotMatch(csv(emp.records),/Owner|Jay/);
});
test('combined date, name, ID, work mode and status filters match the displayed records',()=>{
 const run=query=>filter(team.records,query,today);
 const rows=run({text:' rIyA ',period:'today',state:'Completed',mode:'WFO'});
 assert.equal(rows.length,1);
 assert.equal(rows[0].duration,'09:01');
 assert.equal(rows[0].verification,'GPS verified');
 assert.equal(run({text:'E1',period:'2026-11'})[0].duration,'08:00');
 assert.equal(run({text:'16/12/2026',mode:'Leave'})[0].state,'On leave');
 assert.equal(run({text:'E1',mode:'WFH'}).length,0);
});
test('CSV keeps overnight clock-out dates, escapes quotes and protects spreadsheet cells',()=>{
 const night=team.records.find(r=>r.nextDay);
 assert.equal(night.outDate,'2026-11-26');
 assert.match(csv([night]),/"22:00","06:00","2026-11-26","08:00"/);
 const encoded=csv([{...night,person:{name:'=1,"text"',id:'E1'}}]);
 assert.ok(encoded.includes(`"'=1,""text"""`));
 assert.equal(encoded.split('\r\n').length,2);
});
