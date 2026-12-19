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
test('Excel template round trips one or multiple profiles with real Excel dates and text account numbers',async()=>{
  const Excel=require('../exceljs.min.js');
  const {template,read,columns}=require('../employee-import.js');
  const book=new Excel.Workbook();
  await book.xlsx.load(await template(Excel));
  const sheet=book.getWorksheet('Employees');
  const add=fields=>sheet.addRow(columns.map(([key])=>fields[key]??null));
  add({...profile,dateOfBirth:new Date('1996-04-02T00:00:00Z')});
  const parse=async()=>read(Excel,await book.xlsx.writeBuffer(),'HR Admin');
  assert.deepEqual(await parse(),[{n:2,profile:D.onboarding(profile)}]);
  const row=add({...profile,email:'second@example.test',role:'Team Lead'});
  assert.equal((await parse())[1].profile.role,'TEAM_LEAD');
  assert.equal((await parse()).length,2);
  row.getCell(columns.findIndex(([key])=>key==='email')+1).value=profile.email.toUpperCase();
  await assert.rejects(parse(),/Row 3.*Duplicate/);
  row.getCell(columns.findIndex(([key])=>key==='role')+1).value='HR_ADMIN';
  await assert.rejects(parse(),/Row 3.*access/);
});
test('200 KB per image applies to photos and document images',()=>{
  const image=size=>({name:'card.jpg',base64:Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(size-3)]).toString('base64')});
  for(const key of ['profilePhoto','panUpload']){
    assert.ok(D.onboarding({...profile,[key]:image(204800)}));
    assert.throws(()=>D.onboarding({...profile,[key]:image(204801)}),/200 KB/);
  }
});

test('Excel review defers welcome mail and sends only to selected successful accounts',async()=>{
  const Excel=require('../exceljs.min.js'),fs=require('node:fs'),vm=require('node:vm');
  const {template,columns}=require('../employee-import.js');
  const book=new Excel.Workbook();
  await book.xlsx.load(await template(Excel));
  for(const email of ['one@example.test','two@example.test','existing@example.test']){
    book.getWorksheet('Employees').addRow(columns.map(([key])=>({...profile,email})[key]??null));
  }
  const calls=[],modal={open:true,querySelector:()=>({})};
  let screen;
  const context={
    HRDomain:D,ExcelJS:Excel,Date,AbortSignal,escapeHtml:String,
    document:{getElementById:()=>modal,createElement:()=>({}),head:{append:script=>script.onload()}},
    appState:{backendUser:{},role:'HR Admin'},currentUser:()=>({id:'admin'}),
    HRWorkspaceUI:{dialog:(title,subtitle,body,submit)=>{screen={title,body,submit};}},
    renderAll(){},FormData:class{getAll(){return ['1'];}},
    async apiRequest(path,options){
      const body=JSON.parse(options.body);
      calls.push({path,body});
      if(body.profile?.email==='existing@example.test')throw Error('Already exists');
      return body.profile?{employee:{id:'id'+calls.length}}:{emailDelivery:{status:'PENDING'}};
    }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../employee-import.js'),'utf8'),context);
  context.openEmployeeImport({actor:'admin',status:{configured:true},reload:async()=>{},deliveryLabel:String});
  const form={isConnected:true,querySelector:()=>({}),querySelectorAll:()=>[]};
  await screen.submit({workbook:{name:'staff.xlsx',arrayBuffer:()=>book.xlsx.writeBuffer()}},form);
  assert.equal(calls.length,0);
  await screen.submit({},form);
  assert.equal(calls.length,3);
  assert.ok(calls.every(c=>c.body.sendWelcome===false));
  assert.match(screen.title,/2 of 3 onboarded/);
  assert.match(screen.body,/Already exists/);
  await screen.submit({},form);
  assert.equal(calls.length,4);
  assert.equal(calls[3].path,'/api/v1/employees/id2/welcome-email');
  assert.match(screen.body,/PENDING/);
});
