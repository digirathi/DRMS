const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../attendance-policy-ui.js'),'utf8');
const P=require('../attendance-policy');

function setup(role='Super Admin'){
  const context={
    appState:{role,backendUser:{},attendanceLatePolicy:P.defaults,officeSettings:{version:5,lat:0,lng:0}},
    LocalHRMS:{data:{records:[],editablePolicy:{...P.defaults,effective:'2025-10-01'},policyRevision:7},reload(){}},
    EmployeeDomain:{companyDate:()=>'2026-12-16'},HRDomain:require('../domain'),AttendancePolicy:P,
    HRWorkspaceUI:{icon:()=>'',details:JSON.stringify,area:()=>'',finish(){},
      dialog(title,hint,html,apply){context.review={html,apply};}},
    FormData:class extends Map {constructor(values){super(Object.entries(values));}},
    leaveStore:{requests:[],holidays:[]},escapeHtml:String,administrativeEmployee:()=>({id:'A'}),
    currentUser:()=>({id:'A'}),renderAttendance(){},renderDashboard(){},canAccess:()=>false,refreshIcons(){},
    showToast(message){context.error=message;},
    apiRequest(path,options){context.sent={path,body:JSON.parse(options.body)};}
  };
  context.window=context;
  vm.runInNewContext(source,context);
  return context;
}
const submit=target=>({target,preventDefault(){}});
test('older policies start at the current month and scheduled policies retain their month',async()=>{
  const c=setup();
  assert.match(c.renderAttendancePolicies(),/name="effective" min="2026-12" value="2026-12"/);
  c.LocalHRMS.data.editablePolicy.effective='2027-03-01';
  assert.match(c.renderAttendancePolicies(),/name="effective" min="2026-12" value="2027-03"/);
  const values={gracePeriod:'15',workHours:'9',lateThreshold:'3',lateAction:'Half Day'};
  c.saveLatePolicy(submit({...values,effective:'2026-11'}));
  assert.match(c.error,/current or a future/);
  c.saveLatePolicy(submit({...values,effective:'2027-03'}));
  assert.match(c.review.html,/without reducing pay/);
  assert.equal(c.sent,undefined);
  await c.review.apply({reason:'Adjust grace period'});
  assert.equal(c.sent.path,'/api/v1/attendance/policy');
  assert.equal(c.sent.body.effective,'2027-03-01');
  assert.equal(c.sent.body.expectedVersion,7);
  assert.equal(c.sent.body.deductionsEnabled,false);
});
test('office setup requires explicit coordinates and retains saved GPS settings when switching to IP only',async()=>{
  const c=setup();
  assert.match(c.renderAttendancePolicies(),/name="lat" required value=""/);
  c.saveOfficeSettings(submit({requireGps:'on',lat:'',lng:''}));
  assert.match(c.error,/latitude/);
  c.appState.officeSettings={version:5,requireGps:true,lat:28.6,lng:77.2,radiusMeters:300};
  c.saveOfficeSettings(submit({requireIp:'on',ips:'192.0.2.10'}));
  assert.equal(c.sent,undefined);
  await c.review.apply({reason:'Use office network'});
  assert.equal(c.sent.path,'/api/v1/attendance/office');
  assert.equal(c.sent.body.requireGps,false);
  assert.equal(c.sent.body.lat,28.6);
  assert.equal(c.sent.body.radiusMeters,300);
  assert.equal(c.sent.body.expectedVersion,5);
  assert.equal(c.sent.body.ips,'192.0.2.10');
});
test('HR has read-only settings and employees see only the policy guide',()=>{
  const hr=setup('HR Admin'),employee=setup('Employee');
  assert.match(hr.renderAttendancePolicies(),/fieldset disabled/);
  assert.doesNotMatch(hr.renderAttendancePolicies(),/Review office checks|Use current location/);
  assert.doesNotMatch(employee.renderAttendancePolicies(),/officeSettingsForm|latePolicyForm/);
  hr.saveOfficeSettings(submit({requireIp:'on',ips:'192.0.2.10'}));
  assert.match(hr.error,/Only Super Admin/);
});
test('unverified hosting connection keeps GPS available and blocks new network rules',()=>{
 const c=setup();
 c.LocalHRMS.data.observedIp='';
 const html=c.renderAttendancePolicies();
 assert.match(html,/name="requireIp"\s+disabled/);
 assert.doesNotMatch(html,/name="requireGps"\s+disabled/);
 assert.match(html,/could not verify your IP/);
});
