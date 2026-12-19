const test=require('node:test');
const assert=require('node:assert/strict');
const {harness,password}=require('./cloud-harness.cjs');

const reason='Verified during admin workflow review';
const approvals={version:1,decision:'APPROVED',reason,note:reason};
const leave=(date,typeId='unpaid')=>({typeId,dayType:'FULL',startDate:date,endDate:date,reason});
async function request(client,path,method,status,input){
  const r=await client.call(path,method,input);
  assert.equal(r.status,status,JSON.stringify(r.body));
  return r.body;
}
const bootstrap=client=>request(client,'/api/v1/local/bootstrap','GET',200);
const access=(client,target,action,status=200)=>request(client,'/api/v1/employees/'+target.id+'/access','PUT',status,{action,version:target.version,reason});

test('the owner’s HR reviewer can independently review only designated workflows',async()=>{
  const h=await harness();
  try{
    const admin=await h.setup(),reviewer=await(await h.add(admin,'reviewer@example.test','HR_ADMIN')).activate();
    const adminData=await bootstrap(admin),first=adminData.employees.find(p=>p.role==='Super Admin');
    const target=adminData.employees.find(p=>p.id===reviewer.id);
    await access(admin,target,'GRANT_SUPER_ADMIN',400);
    const settings='/api/v1/settings/independent-reviewer';
    await request(reviewer.client,settings,'PUT',403,{reviewerId:target.id,version:target.version,reason});
    const mine=await request(admin,'/api/v1/leave/requests','POST',201,leave('2026-10-21'));
    const review='/api/v1/leave/requests/'+mine.id+'/decision';
    await request(admin,review,'POST',403,approvals);
    await request(reviewer.client,review,'POST',403,approvals);
    const selfSlip=await request(admin,'/api/v1/salary-slips/draft','POST',201,{
      employeeId:first.id,year:2026,month:9,attendanceReviewed:true,reviewedStatutory:true
    });
    await request(admin,settings,'PUT',200,{reviewerId:target.id,version:first.version,reason});
    assert.deepEqual((await request(reviewer.client,'/api/v1/auth/me','GET',200)).roles,['HR_ADMIN']);
    await request(reviewer.client,'/api/admin/leave/audit','GET',403);
    await request(reviewer.client,'/api/v1/payroll/payout-export','POST',403,{year:2026,month:9,preview:true});
    await request(reviewer.client,review,'POST',200,approvals);
    const firstFresh=(await bootstrap(admin)).employees.find(p=>p.id===first.id);
    const ownerSalary='/api/v1/salary-slips/'+selfSlip.id;
    await request(admin,ownerSalary+'/finalize','POST',403,{version:selfSlip.version});
    await request(reviewer.client,ownerSalary,'GET',200);
    await request(reviewer.client,'/api/v1/salary-slips/draft','POST',403,{employeeId:first.id,year:2026,month:9});
    await request(reviewer.client,ownerSalary+'/finalize','POST',200,{version:selfSlip.version});
    await request(reviewer.client,ownerSalary,'GET',403);
    await request(admin,'/api/v1/employees/'+first.id,'PUT',200,{shift:'22:00 - 06:00',version:firstFresh.version,reason});
    const correction=await request(admin,'/api/v1/attendance/corrections','POST',201,{
      date:'2026-10-18',clockIn:'22:00',clockOut:'06:00',workMode:'WFH',reason
    });
    const correctionReview='/api/v1/attendance/corrections/'+correction.id+'/decision';
    await request(admin,correctionReview,'POST',403,approvals);
    await request(reviewer.client,correctionReview,'POST',200,approvals);
    const record=(await bootstrap(admin)).records.find(r=>r.date==='2026-10-18');
    assert.equal(record.checkInAt,'2026-10-18T16:30:00.000Z');
    assert.equal(record.checkOutAt,'2026-10-19T00:30:00.000Z');
    await access(admin,firstFresh,'OFFBOARD',403);
    await request(admin,'/api/v1/payroll/bank-request','POST',201,{holder:'Owner',bankName:'Fixture Bank',accountNumber:'00123456789',confirmAccountNumber:'00123456789',ifsc:'TEST0000123',reason});
    const bank=(await bootstrap(reviewer.client)).extra.bankRequests.find(b=>b.employee_id===first.id);
    const bankPath='/api/v1/payroll/bank-requests/'+bank.id;
    await request(reviewer.client,bankPath,'GET',200);
    await request(admin,bankPath+'/decision','POST',403,approvals);
    await request(reviewer.client,bankPath+'/decision','POST',200,approvals);
    await request(reviewer.client,bankPath,'GET',403);
    await access(admin,target,'OFFBOARD');
    assert.equal((await bootstrap(admin)).employees.find(p=>p.id===first.id).independentReviewerId,null);
  }finally{await h.close();}
});

test('offboarding ends sessions, keeps HR history and safely supports email and shift changes',async()=>{
  const h=await harness();
  try{
    const admin=await h.setup(),staff=await(await h.add(admin,'existing@example.test')).activate();
    await request(staff.client,'/api/v1/attendance/clock-in','POST',201,{mode:'WFH'});
    let employee=(await bootstrap(admin)).employees.find(p=>p.id===staff.id);
    const old=staff.client.cookie;
    await access(admin,employee,'OFFBOARD');
    await request(staff.client,'/api/v1/auth/me','GET',401);
    await request(staff.client,'/api/v1/auth/login','POST',401,{email:employee.email,password});
    const after=await bootstrap(admin);
    employee=after.employees.find(p=>p.id===staff.id);
    assert.equal(employee.status,'Inactive');
    assert.equal(after.records.some(r=>r.employeeId===staff.id),true);
    assert.equal(after.extra.directory.some(r=>r.id===staff.id),false);
    await access(admin,employee,'REACTIVATE');
    staff.client.cookie=old;
    await request(staff.client,'/api/v1/auth/me','GET',401);
    employee=(await bootstrap(admin)).employees.find(p=>p.id===staff.id);
    await request(admin,'/api/v1/employees/'+staff.id,'PUT',200,{
      email:'changed@example.test',shift:'22:00 - 06:00',version:employee.version,reason
    });
    await request(staff.client,'/api/v1/auth/login','POST',401,{email:'existing@example.test',password});
    await request(staff.client,'/api/v1/auth/login','POST',200,{email:'changed@example.test',password});
    employee=(await bootstrap(admin)).employees.find(p=>p.id===staff.id);
    assert.equal(employee.email,'changed@example.test');
    assert.equal(employee.shift,'22:00 - 06:00');
    await request(admin,'/api/v1/employees/onboard','POST',409,{email:'existing@example.test',name:'Another Employee',role:'EMPLOYEE'});
  }finally{await h.close();}
});

test('leave previews, policy rules, balance movements and audit records agree with saved attendance',async()=>{
  const h=await harness();
  try{
    const admin=await h.setup(),staff=await(await h.add(admin,'paid@example.test')).activate();
    await request(admin,'/api/admin/leave/policies','PUT',200,{version:0,name:'Fixture Paid',code:'FPAID',isPaid:true,leavesAllowedPerYear:10,
      allowedUnderProbation:false,allowedUnderNoticePeriod:false,carryForwardEnabled:true,maximumCarryForward:3,encashmentEnabled:true,
      encashmentMinBalance:2,encashmentMaxDays:2,reason});
    const data=await bootstrap(admin),policy=data.hr.leaveTypes.find(p=>p.code==='FPAID'),employee=data.employees.find(p=>p.id===staff.id);
    await request(admin,'/api/admin/leave/assign','POST',200,{typeId:policy.id,policyVersion:policy.version,year:2026,employeeIds:[staff.id],joiningDates:{[staff.id]:'2025-01-01'},reason});
    await request(admin,'/api/v1/employees/'+staff.id,'PUT',200,{probationUntil:'2026-10-20',noticeStart:'2026-10-23',noticeEnd:'2026-10-24',version:employee.version,reason});
    await request(staff.client,'/api/v1/leave/requests','POST',400,leave('2026-10-20',policy.id));
    await request(staff.client,'/api/v1/leave/requests','POST',400,leave('2026-10-23',policy.id));
    const rejected=await request(staff.client,'/api/v1/leave/requests','POST',201,leave('2026-10-21',policy.id));
    const review=await request(admin,'/api/v1/leave/requests/'+rejected.id+'/decision','POST',200,{...approvals,decision:'REJECTED'});
    assert.match(review.message,/1 paid day\(s\) released from reservation/);
    const absence={...leave('2026-10-22',policy.id),employeeId:staff.id};
    await request(admin,'/api/admin/leave/manual','POST',409,absence);
    const preview=await request(admin,'/api/admin/leave/manual','POST',200,{...absence,preview:true});
    assert.equal(preview.after,9);
    const recorded=await request(admin,'/api/admin/leave/manual','POST',201,{...absence,...preview});
    const cancellation=await request(staff.client,'/api/v1/leave/requests/'+recorded.id+'/cancel','POST',200,{...approvals,reason});
    assert.match(cancellation.message,/cancellation requested/);
    const denial=await request(admin,'/api/v1/leave/requests/'+recorded.id+'/decision','POST',200,{...approvals,version:2,decision:'REJECTED'});
    assert.match(denial.message,/cancellation rejected.*balance is unchanged/);
    h.db.prepare('INSERT INTO leave_balances(employee_id,type_id,year,opening) VALUES(?,?,2025,5)').run(staff.id,policy.id);
    const move=async(action,days)=>{
      const input={employeeId:staff.id,typeId:policy.id,year:2026,action,days,reason};
      const change=await request(admin,'/api/admin/leave/balance-movement','POST',200,{...input,preview:true});
      await request(admin,'/api/admin/leave/balance-movement','POST',200,{...input,...change});
      return change;
    };
    assert.equal((await move('CARRY_FORWARD',2)).to,11);
    assert.equal((await move('CREDIT',0.25)).to,11.25);
    assert.equal((await move('ENCASH',1)).to,10.25);
    assert.equal((await move('DEBIT',0.25)).to,10);
    const report=await request(admin,'/api/v1/reports?year=2026&month=10','GET',200);
    assert.equal(report.attendance.find(r=>r.employee_id===staff.id).status,'ON_LEAVE');
    assert.equal(report.leave.find(r=>r.id===recorded.id).days,1);
    const audit=await request(admin,'/api/admin/leave/audit','GET',200);
    for(const action of ['MANUAL_LEAVE_RECORDED','LEAVE_BALANCE_CREDITED','LEAVE_ENCASHED','LEAVE_CARRIED_FORWARD']){
      assert.ok(audit.entries.some(entry=>entry.action===action),action);
    }
    await request(staff.client,'/api/admin/leave/audit','GET',403);
  }finally{await h.close();}
});

test('bulk payroll changes are atomic, payout uses approved bank details, and holiday edits are versioned',async()=>{
  const h=await harness();
  try{
    const admin=await h.setup(),one=await(await h.add(admin,'one@example.test')).activate(),two=await(await h.add(admin,'two@example.test')).activate();
    const endpoint='/api/v1/salary-slips/bulk',cycle={year:2026,month:9};
    const prepared=await request(admin,endpoint,'POST',200,{...cycle,action:'PREPARE',employeeIds:[one.id,two.id]});
    assert.equal(prepared.total,2);
    const repeat=await request(admin,endpoint,'POST',200,{...cycle,action:'PREPARE',employeeIds:[one.id,two.id]});
    assert.equal(repeat.total,0);
    const drafts=(await bootstrap(admin)).hr.slips;
    const draft=drafts.find(r=>r.employee_id===one.id),other=drafts.find(r=>r.employee_id===two.id);
    const reviewed=await request(admin,'/api/v1/salary-slips/draft','POST',201,{
      ...cycle,employeeId:one.id,version:draft.version,attendanceReviewed:true,reviewedStatutory:true
    });
    await request(admin,endpoint,'POST',400,{...cycle,action:'FINALIZE',slips:[reviewed,other].map(r=>({id:r.id,version:r.version}))});
    assert.ok((await bootstrap(admin)).hr.slips.every(r=>r.status==='DRAFT'));
    await request(admin,endpoint,'POST',200,{...cycle,action:'FINALIZE',slips:[{id:reviewed.id,version:reviewed.version}]});
    const payout='/api/v1/payroll/payout-export';
    assert.equal((await request(admin,payout,'POST',200,{...cycle,preview:true})).missing[0].id,one.id);
    await request(one.client,'/api/v1/payroll/bank-request','POST',201,{
      holder:'Fixture Person',bankName:'Fixture Bank',accountNumber:'00123456789',confirmAccountNumber:'00123456789',ifsc:'TEST0000123',reason
    });
    const bank=(await bootstrap(admin)).extra.bankRequests.find(b=>b.employee_id===one.id);
    await request(admin,'/api/v1/payroll/bank-requests/'+bank.id+'/decision','POST',200,{...approvals,version:bank.version});
    const ready=await request(admin,payout,'POST',200,{...cycle,preview:true});
    assert.equal(ready.count,1);
    assert.equal(JSON.stringify(ready).includes('00123456789'),false);
    const exported=await request(admin,payout,'POST',200,{...cycle,fingerprint:ready.fingerprint});
    assert.equal(exported.rows[0][4],'00123456789');
    await request(one.client,payout,'POST',403,{...cycle,preview:true});
    const path='/api/v1/settings/holidays';
    await request(admin,path,'POST',201,{name:'First entry',date:'2026-10-23',reason});
    const holiday=(await bootstrap(admin)).extra.holidays[0],route=path+'/'+holiday.id;
    await request(admin,route,'PUT',200,{name:'Corrected entry',date:'2026-10-26',version:1,reason});
    await request(admin,route,'DELETE',409,{version:1,reason});
    await request(admin,route,'DELETE',200,{version:2,reason});
    assert.deepEqual((await bootstrap(admin)).extra.holidays,[]);
  }finally{await h.close();}
});


test('calendar leave uses each saved joining month, previews legacy dates and saves atomically',async()=>{
  const h=await harness();
  try{
    const admin=await h.setup(),staff=[],clients=[];
    for(const month of ['01','07','12','legacy']){
      const emp=await(await h.add(admin,month+'@example.test')).activate();
      staff.push(emp.id);
      clients.push(emp.client);
      if(month!=='legacy')h.db.prepare('INSERT INTO employee_onboarding(employee_id,record) VALUES(?,?)')
        .run(emp.id,h.nativeAuth.seal({joiningDate:'2026-'+month+'-25'}));
    }
    await request(admin,'/api/admin/leave/policies','PUT',200,{version:0,name:'Annual paid',code:'APD',isPaid:true,leavesAllowedPerYear:10,reason});
    const p=(await bootstrap(admin)).hr.leaveTypes.find(p=>p.code==='APD');
    const input={employeeIds:staff,year:2026,typeId:p.id,policyVersion:p.version,reason};
    const path='/api/admin/leave/assign';
    const preview=async v=>(await request(admin,path+'/preview','POST',200,v)).rows;
    const rows=await preview(input);
    assert.deepEqual(rows.map(r=>r.quota),[10,5,0.5,undefined]);
    assert.equal(rows[3].missing,true);
    await request(admin,path,'POST',400,input);
    assert.equal((await bootstrap(admin)).hr.balances.filter(b=>b.type_id===p.id).length,0);
    input.joiningDates={[staff[1]]:'2025-01-01',[staff[3]]:'2026-04-12'};
    assert.deepEqual((await preview(input)).map(r=>r.quota),[10,5,0.5,7.5]);
    await request(admin,path,'POST',200,input);
    assert.deepEqual((await preview(input)).map(r=>r.previous),[10,5,0.5,7.5]);
    await request(admin,path,'POST',409,input);
    const first=staff[0];
    await request(clients[0],'/api/v1/leave/requests','POST',201,leave('2026-10-21',p.id));
    h.db.prepare('UPDATE leave_balances SET used=1,adjustments=0.5 WHERE employee_id=? AND type_id=?').run(first,p.id);
    const repeat={...input,employeeIds:[first],expectedVersions:{[first]:(await preview(input))[0].version}};
    await request(admin,path,'POST',200,repeat);
    assert.equal((await preview(repeat))[0].available,8.5);
    assert.deepEqual((await preview({...input,year:2027})).map(r=>r.quota),[10,10,10,10]);
    await request(admin,path+'/preview','POST',400,{...input,joiningDates:{[staff[3]]:'2027-01-01'}});
  }finally{await h.close();}
});
