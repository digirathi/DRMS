const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../feature-search.js'),'utf8');
const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
function fixture(role='Super Admin'){
  const actions=[];
  const noop=()=>{};
  function element(){
    return {addEventListener(name,fn){this[name]=fn},querySelector:()=>null,
      setAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]},focus:noop,
      scrollIntoView:noop,showModal(){this.open=true},close(){this.open=false},
      set innerHTML(value){
        this.html=value;
        this.children=[...value.matchAll(/id="(feature-\d+)"/g)].map(m=>Object.assign(element(),{id:m[1]}));
      }};
  }
  const dialog=element(), input=element(), list=element(), trigger=element();
  dialog.querySelector=()=>element();
  const nodes={featureFinder:dialog,featureQuery:input,featureResults:list,featureTrigger:trigger,featureCount:element(),mainContent:element()};
  const pages=[...html.matchAll(/class="nav-item[^"]*" data-view="(\w+)"[^>]*>([\s\S]*?)<\/button>/g)]
    .map(([,view,body])=>({...element(),dataset:{view},textContent:body.replace(/<[^>]*>/g,'')}));
  const document={...element(),body:{classList:{contains:k=>k==='authenticated'}},getElementById:id=>nodes[id],
    querySelectorAll:()=>pages,querySelector:selector=>{
      if(selector.includes('data-hr-action="apply"')||selector.includes('bank-new'))
        return {...element(),click:()=>actions.push(selector)};
      return null;
    }};
  const appState={role,backendUser:{}};
  const ctx={appState,document,navigator:{platform:'Windows'},closeNotifications:noop,closeSidebar:noop,
    canAccess:view=>role==='Super Admin'||!['employees','reports','data'].includes(view),
    escapeHtml:String,setView:view=>actions.push(view),LocalHRMS:{data:{provider:'SUPABASE'}}};
  ctx.window=ctx;
  vm.runInNewContext(source,ctx);
  const shortcut=(mod='ctrlKey')=>document.keydown({[mod]:true,key:'k',preventDefault:noop});
  const key=key=>input.keydown({key,preventDefault:noop});
  const query=value=>{input.value=value;input.input()};
  return {appState,dialog,input,list,trigger,actions,shortcut,key,query};
}
test('Ctrl+K searches pages and aliases, handles empty results and keyboard selection',()=>{
  const f=fixture();
  f.shortcut();
  assert.equal(f.dialog.open,true);
  f.query('zzzzz');
  f.key('Enter');
  assert.deepEqual(f.actions,[]);
  f.query('charts');
  f.key('Enter');
  assert.deepEqual(f.actions,['data']);
  f.trigger.click();
  f.key('ArrowDown');
  assert.equal(f.input['aria-activedescendant'],'feature-1');
  f.key('ArrowUp');
  f.key('Enter');
  assert.equal(f.actions.at(-1),'dashboard');
});
test('employee search limits destinations and opens forms through existing buttons',()=>{
  const f=fixture('Employee');
  f.shortcut('metaKey');
  assert.doesNotMatch(f.list.html,/>Data<|>Reports<|>Employees<|Edit company|Create salary structure/);
  f.query('apply leave');
  f.key('Enter');
  assert.equal(f.actions[0],'leave');
  assert.match(f.actions[1],/data-hr-action="apply"/);
  f.shortcut();
  f.query('bank update');
  f.key('Enter');
  assert.equal(f.actions[2],'payroll');
  assert.match(f.actions[3],/bank-new/);
});
test('signed-out shortcut does not intercept browser search',()=>{
  const f=fixture();
  f.appState.backendUser=null;
  f.shortcut();
  assert.ok(!f.dialog.open);
});
