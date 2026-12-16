const {test}=require('node:test'),assert=require('node:assert/strict');
const {harness}=require('./cloud-harness.cjs');
const D=require('../domain.js');
const profile={
  "name": "Sample Hire",
  "phone": "9876543210",
  "dateOfBirth": "1996-04-02",
  "personalEmail": "private@example.test",
  "gender": "Female",
  "currentAddress": "Test Street",
  "permanentAddress": "Test Avenue",
  "emergencyContactName": "Contact",
  "emergencyRelationship": "Parent",
  "emergencyMobile": "9876501234",
  "email": "hire@example.test",
  "role": "EMPLOYEE",
  "department": "Finance",
  "designation": "Associate",
  "employmentType": "Full-time",
  "joiningDate": "2026-10-01",
  "probationUntil": "2027-01-01",
  "shift": "10:00 PM - 06:00 AM",
  "basicSalary": 20000,
  "hra": 5000,
  "specialAllowance": 2000,
  "otherEarnings": 500,
  "manualDeductions": 250,
  "bankName": "Test Bank",
  "accountHolderName": "Sample Hire",
  "accountNumber": "00123456789",
  "ifscCode": "TEST0123456",
  "branchName": "Head Office",
  "aadhaarNumber": "123456789012",
  "panNumber": "ABCDE1234F"
};
test('onboarding validates all steps and derives salary without trusting the client',()=>{
  assert.equal(D.onboardingSteps.length,7);
  for(const bad of [{role:'SUPER_ADMIN'},{probationUntil:'2025-12-01'},{emergencyMobile:'123'},{manualDeductions:30000},{ifscCode:'fake'},{resumeUpload:{name:'bad.pdf',base64:'AAAA'}}])
    assert.throws(()=>D.onboarding({...profile,...bad}));
  assert.equal(D.onboarding({...profile,monthlyGross:1}).monthlyGross,27500);
});
test('full onboarding is atomic, private, and assigns available inventory',async()=>{
  const h=await harness();
  try{
    const admin=await h.setup(),staff=await (await h.add(admin,'other@example.test')).activate();
    const create=p=>admin.call('/api/v1/employees/onboard','POST',{profile:p});
    const resumeUpload={name:'sample.pdf',base64:Buffer.from('%PDF-1.4\n'+'x'.repeat(50000)).toString('base64')};
    const p={...profile,resumeUpload,assetIds:['laptop'],managerId:staff.id};
    assert.equal((await create(p)).status,409);
    assert.equal(h.db.prepare('SELECT id FROM employees WHERE email=?').get(p.email),undefined);
    h.db.prepare("INSERT INTO assets(id,name,serial,category,history) VALUES('laptop','Test laptop','ABC-123','Laptop','[]')").run();
    const r=await create(p);
    assert.equal(r.status,201,JSON.stringify(r.body));
    const emp=r.body.employee;
    assert.equal(emp.monthlyGross,27500);
    assert.equal(emp.probationUntil,p.probationUntil);
    assert.equal(emp.phone,p.phone);
    assert.equal(h.db.prepare('SELECT employee_id FROM assets').get().employee_id,emp.id);
    const path='/api/v1/employees/'+emp.id+'/onboarding';
    assert.equal((await staff.client.call(path)).status,403);
    assert.deepEqual((await admin.call(path)).body.profile,D.onboarding(p));
    assert.ok(!h.db.prepare('SELECT record FROM employee_onboarding').get().record.includes(p.personalEmail));
    assert.ok(!JSON.stringify((await admin.call('/api/v1/local/bootstrap')).body).includes(p.personalEmail));
    assert.equal((await create(p)).status,409);
    const later=await admin.call('/api/v1/employees/onboard','POST',{profile:{...profile,email:'later@example.test'},sendWelcome:false});
    assert.equal(later.body.emailDelivery.status,'DEFERRED');
    assert.equal(h.db.prepare('SELECT employee_id FROM accounts WHERE employee_id=?').get(later.body.employee.id),undefined);
    assert.equal((await admin.call('/api/v1/employees/'+later.body.employee.id+'/welcome-email','POST',{})).status,200);
  }finally{await h.close();}
});