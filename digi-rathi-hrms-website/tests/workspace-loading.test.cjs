const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../app.js'),'utf8');

function startup(connectBackend,protocol='https:'){
  const noop=()=>{};
  const events=[];
  const context={
    appState:{theme:'dark'},bindEvents:noop,closeSidebar:noop,updateThemeIcon:noop,
    showLogin:()=>events.push('login'),$:()=>({}),connectBackend,
    document:{documentElement:{dataset:{}},querySelectorAll:()=>[],
      body:{classList:{remove:name=>events.push(name)}},
      getElementById:id=>({remove:()=>events.push(id)})},
    window:{location:{protocol},addEventListener:(event,fn)=>context.start=fn}
  };
  vm.runInNewContext(source.slice(source.indexOf('function init()'),source.indexOf('async function connectBackend()'))+
    source.slice(source.lastIndexOf('window.addEventListener("DOMContentLoaded"')),context);
  return {events,ready:context.start()};
}

test('loading screen remains until session restoration finishes',async()=>{
  const pending=Promise.withResolvers();
  const {events,ready}=startup(()=>pending.promise);
  await Promise.resolve();
  assert.deepEqual(events,[]);
  pending.resolve();
  await ready;
  assert.deepEqual(events,['workspace-loading','workspaceSkeleton']);
});
test('loading screen clears on startup failure and local file sign-in',async()=>{
  const failed=startup(async()=>{throw Error('offline')});
  await assert.rejects(failed.ready,/offline/);
  assert.deepEqual(failed.events,['workspace-loading','workspaceSkeleton']);
  const local=startup(null,'file:');
  await local.ready;
  assert.deepEqual(local.events,['login','workspace-loading','workspaceSkeleton']);
});
