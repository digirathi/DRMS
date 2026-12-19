const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=name=>fs.readFileSync(require.resolve('../'+name),'utf8');
const app=source('app.js');
function fixture(){
  const inputs={'#ed-dept':{value:'Ops'},'#ed-days':{value:'7'}};
  const root={querySelector:key=>inputs[key],replaceChildren(){this.innerHTML=''}};
  const punch={date:'2026-12-17',employeeId:'A',clockIn:'09:00',mode:'WFH'};
  const data={
    employees:[{id:'A',dept:'Ops',status:'Active',monthlyGross:25000,designation:'<Lead>'},
      {id:'B',dept:'Sales',status:'Active',monthlyGross:40000}],
    records:[punch,punch,{...punch,employeeId:'B'},{...punch,date:'2026-12-10'}],
    hr:{requests:[{employee_id:'A',dates:['2026-12-11','2026-12-12'],day_type:'FIRST_HALF',status:'APPROVED'}]}
  };
  const ctx={appState:{backendUser:{},role:'Super Admin'},document:{getElementById:()=>root},
    LocalHRMS:{data},HRDomain:require('../domain'),EmployeeDomain:{companyDate:()=> '2026-12-18'},
    escapeHtml:v=>v.replaceAll('<','&lt;')};
  ctx.window=ctx;
  vm.runInNewContext(app.slice(app.indexOf('function canAccess('),app.indexOf('function roleNotifications('))+source('employee-data.js'),ctx);
  return {ctx,inputs,root};
}
test('Data scopes pay, check-ins and partial leave by department and date',()=>{
  const {ctx,inputs,root}=fixture();
  ctx.renderEmployeeData();
  assert.match(root.innerHTML,/₹25,000/);
  assert.match(root.innerHTML,/&lt;Lead>/);
  assert.match(root.innerHTML,/Recorded check-ins<\/span><strong>1</);
  assert.match(root.innerHTML,/Approved leave days<\/span><strong>0.5</);
  inputs['#ed-days'].value='30';
  inputs['#ed-dept'].value='';
  ctx.renderEmployeeData();
  assert.match(root.innerHTML,/₹65,000/);
  assert.match(root.innerHTML,/Recorded check-ins<\/span><strong>3</);
  assert.match(root.innerHTML,/Approved leave days<\/span><strong>1</);
});
test('Data is available to HR and clears for personal roles and signed-out sessions',()=>{
  const {ctx,root}=fixture();
  ctx.appState.role='HR Admin';
  ctx.renderEmployeeData();
  assert.match(root.innerHTML,/Employee overview/);
  for(const role of ['Employee','Team Lead','Manager','Super Admin']){
    ctx.appState.role=role;
    if(role==='Super Admin') ctx.appState.backendUser=null;
    root.innerHTML='private';
    ctx.renderEmployeeData();
    assert.equal(root.innerHTML,'');
  }
});
