const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const {createSupabaseProxy}=require('../supabase-proxy');
const env={SUPABASE_URL:'https://example.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',HRMS_GATEWAY_TOKEN:'private-fixture-token-with-at-least-40-characters'};

test('cloud onboarding and resend wake email delivery even during a startup claim', {timeout:5000}, async t=>{
 const {createMailer}=require('../mailer');
 const initialClaim=Promise.withResolvers(),releaseClaim=Promise.withResolvers();
 const completions=[Promise.withResolvers(),Promise.withResolvers()];
 const messages=[],sent=[];
 let attempts=0;
 const email='new-employee@example.test',employeeId='EMP-TEST';
 const mailer=createMailer({
  env:{SMTP_USER:'sender@example.test',SMTP_PASSWORD:'fixture',HRMS_PUBLIC_URL:'https://hrms.company.test/'},
  transport:{async sendMail(message){sent.push(message);return {accepted:[email]};}}
 });
 const response=(status,body)=>({ok:true,json:async()=>({status,body:JSON.stringify(body)})});
 const proxy=createSupabaseProxy({env,mailer,fetcher:async(_url,{body})=>{
  const request=JSON.parse(body);
  if(request.path==='/api/internal/email/claim'){
   const batch=messages.splice(0);
   if(attempts++===0){initialClaim.resolve();await releaseClaim.promise;}
   return response(200,{messages:batch});
  }
  if(request.path==='/api/internal/email/complete'){
   const completion=JSON.parse(request.body);
   completions[Number(completion.id)].resolve(completion);
   return response(200,{success:true});
  }
  const resend=request.path===`/api/v1/employees/${employeeId}/welcome-email`;
  assert.ok(resend||request.path==='/api/v1/employees/onboard');
  const id=resend?'1':'0';
  messages.push({id,lease:'lease-'+id,kind:'WELCOME',values:{
   name:'New Employee',email,employeeId,role:'Employee',temporaryPassword:'FixturePassword!'+id,
   expiresAt:Date.now()+86400000
  }});
  return response(resend?200:201,{emailDelivery:{status:'PENDING'}});
 }});
 const server=http.createServer(proxy.handle);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port;
 t.after(async()=>{
  releaseClaim.resolve();
  proxy.close();
  await new Promise(resolve=>server.close(resolve));
 });
 proxy.startJobs();
 await initialClaim.promise;
 for(const [index,route,status] of [[0,'/api/v1/employees/onboard',201],[1,`/api/v1/employees/${employeeId}/welcome-email`,200]]){
  const result=await fetch(url+route,{method:'POST',body:'{}'});
  assert.equal(result.status,status);
  assert.deepEqual(await result.json(),{emailDelivery:{status:'PENDING'}});
  releaseClaim.resolve();
  assert.deepEqual(await completions[index].promise,{
   id:String(index),lease:'lease-'+index,accepted:true,code:null
  });
  assert.equal(sent[index].to,email);
  for(const value of ['Welcome',email,employeeId,'FixturePassword!'+index])assert.ok(sent[index].text.includes(value),value);
 }
 assert.equal(attempts,3);
});
test('cloud gateway blocks private worker routes, hostile hosts and cross-origin writes without leaking credentials',async()=>{let calls=0;const proxy=createSupabaseProxy({env,mailer:{status:()=>({configured:false})},fetcher:async(url,options)=>{calls++;assert.equal(options.headers.Authorization,'Bearer '+env.HRMS_GATEWAY_TOKEN);return {ok:true,json:async()=>({status:401,headers:{},body:JSON.stringify({message:'Sign in required.'})})};}}),server=http.createServer(proxy.handle);await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;try{assert.equal((await fetch(origin+'/api/internal/email/claim')).status,404);assert.equal(await new Promise((resolve,reject)=>{const r=http.get(origin+'/api/v1/setup',{headers:{Host:'evil.example'}},s=>{s.resume();resolve(s.statusCode);});r.on('error',reject);}),403);assert.equal((await fetch(origin+'/api/v1/setup',{method:'POST',headers:{Origin:'https://evil.example'},body:'{}'})).status,403);assert.equal(calls,0);const r=await fetch(origin+'/api/v1/backend-status'),b=await r.text();assert.equal(JSON.parse(b).provider,'SUPABASE');assert.equal(b.includes(env.HRMS_GATEWAY_TOKEN),false);assert.equal((await fetch(origin+'/api/v1/auth/me')).status,401);assert.equal(calls,1);}finally{proxy.close();await new Promise(r=>server.close(r));}});
test('cloud gateway reports an unavailable backend rather than returning local or demo data',async()=>{const proxy=createSupabaseProxy({env,mailer:{status:()=>({configured:false})},fetcher:async()=>{throw Error('private upstream detail');}}),server=http.createServer(proxy.handle);await new Promise(r=>server.listen(0,'127.0.0.1',r));try{const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1/setup');assert.equal(r.status,503);const body=await r.text();assert.equal(body.includes('private upstream'),false);assert.equal(body.includes('demo'),false);}finally{proxy.close();await new Promise(r=>server.close(r));}});
test('native Auth uses private headers only for administrative requests and encrypts session envelopes',async()=>{const {createNativeAuth}=await import('../supabase/functions/hrms-api/native-auth.mjs');const requests=[];const auth=createNativeAuth({url:'https://example.supabase.co',secretKey:'private-service-test',publishableKey:'sb_publishable_test',gatewayToken:env.HRMS_GATEWAY_TOKEN,fetcher:async(url,options)=>{requests.push({url,...options});return {ok:true,json:async()=>url.includes('/admin/users')?{id:'test-user'}:{access_token:'test-access',refresh_token:'test-refresh',expires_in:3600}};}});assert.equal(await auth.password({email:'qa@example.test',password:'test-only'}),'test-user');assert.equal(requests[0].headers.Authorization,'Bearer private-service-test');const token=await auth.login('qa@example.test','test-only');assert.equal(requests[1].headers.Authorization,undefined);assert.ok(token.expires_at>Math.floor(Date.now()/1000));await auth.verify('test-access');assert.equal(requests[2].headers.Authorization,'Bearer test-access');const cipher=auth.seal({test:'private'});assert.equal(cipher.includes('private'),false);assert.deepEqual(auth.unseal(cipher),{test:'private'});});

test('private configuration loader supports an external file outside the website root',()=>{const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process'),folder=fs.mkdtempSync(path.join(os.tmpdir(),'drms-env-test-')),file=path.join(folder,'private.env');try{fs.writeFileSync(file,'HRMS_BACKEND=supabase\n');const result=spawnSync(process.execPath,['-e',"delete process.env.HRMS_BACKEND;require('./supabase-proxy').loadSupabaseEnvironment();console.log(process.env.HRMS_BACKEND)"],{cwd:path.join(__dirname,'..'),env:{...process.env,HRMS_BACKEND:'',HRMS_SUPABASE_ENV_FILE:file},encoding:'utf8'});assert.equal(result.status,0,result.stderr);assert.equal(result.stdout.trim(),'supabase');}finally{fs.unlinkSync(file);fs.rmdirSync(folder);}});

test('hosted office checks use the verified proxy peer and reject missing or conflicting addresses',async t=>{
 const received=[];
 const proxy=createSupabaseProxy({
  env:{...env,HRMS_HOSTINGER:'1',HRMS_TRUSTED_CDN_PEERS:'127.0.0.1'},
  mailer:{status:()=>({configured:false})},
  fetcher:async(url,{body})=>{
   received.push(JSON.parse(body));
   return {ok:true,json:async()=>({status:200,body:'{}'})};
  }
 });
 const server=http.createServer(proxy.handle);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>{server.close();proxy.close();});
 const call=(path,headers={},options={})=>fetch('http://127.0.0.1:'+server.address().port+'/api/v1/'+path,{headers,...options});
 const headers={'x-real-ip':'192.0.2.45','x-forwarded-for':'203.0.113.7, 192.0.2.45'};
 await call('local/bootstrap',headers);
 assert.equal(received.at(-1).ip,'192.0.2.45');
 await call('attendance/clock-in',{'x-forwarded-for':'203.0.113.7, 2001:db8::5'},{method:'POST'});
 assert.equal(received.at(-1).ip,'2001:db8::5');
 for(const bad of [{},{...headers,'x-real-ip':'192.0.2.46'},{'x-real-ip':'invalid'},{'x-real-ip':'127.0.0.1'}]){
  await call('local/bootstrap',bad);
  assert.equal(received.at(-1).ip,'');
 }
 await call('auth/me',headers);
 assert.equal(received.at(-1).ip,'127.0.0.1');
 assert.equal((await call('attendance/office',{},{method:'PUT',body:'{"requireIp":true}'})).status,409);
 assert.equal((await call('attendance/office',{},{method:'PUT',body:'{"requireGps":true}'})).status,200);
});
test('Hostinger does not infer trust from localhost or forwarded headers',async t=>{
 const proxy=createSupabaseProxy({env:{...env,HRMS_HOSTINGER:'1'},mailer:{status:()=>({configured:false})}});
 const server=http.createServer(proxy.handle);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>{server.close();proxy.close();});
 const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1/backend-status',{headers:{'x-real-ip':'192.0.2.1','x-forwarded-for':'192.0.2.1'}});
 assert.equal((await res.json()).officeIpAvailable,false);
});
