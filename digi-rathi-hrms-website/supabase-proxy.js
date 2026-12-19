'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {isIP}=require('node:net');

function address(value){
 const ip=String(value||'').trim().replace(/^::ffff:(?=\d+\.)/i,'');
 if(!isIP(ip)||ip.includes('%'))return '';
 return isIP(ip)===6?new URL('http://['+ip+']/').hostname.slice(1,-1):ip;
}

// Only list peers confirmed to enforce CDN-only ingress and overwrite visitor headers.
// A loopback socket or the presence of forwarding headers alone proves neither.
function officeAddress(req,peers){
 const peer=address(req.socket.remoteAddress);
 if(!peer||!peers.has(peer))return '';
 const real=req.headers['x-real-ip'],chain=req.headers['x-forwarded-for'];
 const last=chain===undefined?undefined:chain.split(',').at(-1);
 const client=address(real??last);
 if(!client||peers.has(client)||(last!==undefined&&address(last)!==client))return '';
 return client;
}
function loadSupabaseEnvironment(){const base=process.platform==='win32'?(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local')):path.join(os.homedir(),'.config');const file=process.env.HRMS_SUPABASE_ENV_FILE||path.join(base,'DigiRathi','HRMS','supabase.env');if(fs.existsSync(file))process.loadEnvFile(file);}
function createSupabaseProxy({env=process.env,mailer,fetcher=fetch}={}){
 const url=String(env.SUPABASE_URL||''),key=String(env.SUPABASE_PUBLISHABLE_KEY||''),gateway=String(env.HRMS_GATEWAY_TOKEN||'');
 if(!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url)||!key.startsWith('sb_publishable_')||gateway.length<40)throw Error('Supabase is selected but its private server configuration is incomplete.');
 let stopped=false,timer,pumping=false,pumpRequested=false,lastWorkerError=null;
 const hosted=env.HRMS_HOSTINGER==='1';
 const peers=new Set((env.HRMS_TRUSTED_CDN_PEERS||'').split(',').map(address).filter(Boolean));
 const ipOf=req=>String(req.socket.remoteAddress||'').replace(/^::ffff:/,'');
 function requestContext(req){const host=String(req.headers.host||'');if(!host||/[\s/\\]/.test(host))throw Object.assign(Error('Invalid host.'),{status:400});const publicOrigin=mailer.publicOrigin,allowed=new Set(['localhost','127.0.0.1','[::1]',String(req.socket.localAddress||'').replace(/^::ffff:/,'')]);if(publicOrigin)allowed.add(new URL(publicOrigin).hostname);if(!allowed.has(new URL('http://'+host).hostname))throw Object.assign(Error('Host is not allowed.'),{status:403});const secure=!!req.socket.encrypted;
  if(req.headers.origin&&req.headers.origin!==`http://${host}`&&!(secure&&req.headers.origin===`https://${host}`)&&!(publicOrigin&&new URL(publicOrigin).host===host&&req.headers.origin===publicOrigin))throw Object.assign(Error('Requests must come from this HRMS website.'),{status:403});
  return {headers:{host,origin:req.headers.origin||'',cookie:req.headers.cookie||'','x-csrf-token':req.headers['x-csrf-token']||'','content-type':req.headers['content-type']||'application/json'},ip:ipOf(req),localAddress:String(req.socket.localAddress||'').replace(/^::ffff:/,''),secure};
 }
 async function upstream(envelope){const response=await fetcher(url+'/functions/v1/hrms-api',{method:'POST',headers:{apikey:key,Authorization:'Bearer '+gateway,'Content-Type':'application/json'},body:JSON.stringify({...envelope,mailStatus:mailer.status()}),signal:AbortSignal.timeout(30000)});let result;try{result=await response.json();}catch{throw Error('Supabase returned an invalid response.');}if(!response.ok||!Number.isInteger(result.status)||typeof result.body!=='string')throw Error(result.message||'Supabase is temporarily unavailable. Retry shortly.');return result;}
 const internal=(route,body={})=>upstream({path:route,method:'POST',headers:{host:'127.0.0.1','content-type':'application/json'},ip:'127.0.0.1',localAddress:'127.0.0.1',body:JSON.stringify(body)});
 async function pump(){
  if(stopped||!mailer.status().configured)return;
  if(pumping){pumpRequested=true;return;}
  pumping=true;
  try{
   do{
    pumpRequested=false;
    try{
     const result=await internal('/api/internal/email/claim');
     if(result.status!==200)throw Error('Email queue could not be read.');
     let acknowledged=true;
     const batch=JSON.parse(result.body).messages;
     for(const message of batch){
      if(stopped)break;
      let accepted=true,code=null;
      try{
       if(message.kind==='WELCOME')await mailer.sendWelcome(message.values);
       else if(message.kind==='ACCOUNT_RECOVERY')await mailer.sendRecovery(message.values);
       else await mailer.sendNotification(message.values);
      }catch(err){accepted=false;code=err.code==='EAUTH'?'SMTP_AUTH_FAILED':'SMTP_DELIVERY_FAILED';}
      const completion=await internal('/api/internal/email/complete',{id:message.id,lease:message.lease,accepted,code});
      acknowledged=acknowledged&&completion.status===200;
     }
     if(acknowledged&&batch.length===5)pumpRequested=true;
     lastWorkerError=acknowledged?null:'DELIVERY_WORKER_UNAVAILABLE';
    }catch{lastWorkerError='DELIVERY_WORKER_UNAVAILABLE';}
   }while(pumpRequested&&!stopped);
  }finally{pumping=false;}
 }
 async function handle(req,res){
  const reply=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
  try{
   const context=requestContext(req),route=new URL(req.url,'http://local').pathname;
   const visitor=hosted?officeAddress(req,peers):context.ip;
   if(route==='/api/v1/local/bootstrap'||route==='/api/v1/attendance/clock-in')context.ip=visitor;
   if(route.startsWith('/api/internal/'))return reply(404,{success:false,message:'Route not found.'});
   if(req.url==='/api/v1/backend-status'&&req.method==='GET')return reply(200,{provider:'SUPABASE',projectRef:new URL(url).hostname.split('.')[0],emailConfigured:mailer.status().configured,workerError:lastWorkerError,officeIpAvailable:!!visitor});
   let body='',size=0;req.setEncoding?.('utf8');
   for await(const chunk of req){
    body+=chunk;size+=Buffer.byteLength(chunk);
    if(size>(route==='/api/v1/settings/holidays/import'?262144:route==='/api/v1/employees/onboard'?11400000:route.startsWith('/api/v1/profile/image')?1500000:32768))return reply(413,{success:false,message:'Request too large.'});
   }
   if(hosted&&!visitor&&route==='/api/v1/attendance/office'&&req.method==='PUT'){
    let settings;
    try{settings=JSON.parse(body);}catch{return reply(400,{message:'Invalid office settings.'});}
    if(settings?.requireIp===true)return reply(409,{message:'Office IP verification is unavailable until the hosting proxy is verified. Use GPS only for now.'});
   }
   const result=await upstream({...context,path:req.url,method:req.method,body});
   const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'};
   if(result.headers?.['Set-Cookie'])headers['Set-Cookie']=result.headers['Set-Cookie'];
   res.writeHead(result.status,headers);
   res.end(result.body);
   if(req.method==='POST'&&(
    result.status===201&&route==='/api/v1/employees/onboard'||
    result.status===200&&/^\/api\/v1\/employees\/[^/]+\/welcome-email$/.test(route)
   ))void pump();
  }catch(err){reply(err.status||503,{success:false,message:err.status?err.message:'Supabase is temporarily unavailable. Check your connection and retry.'});}
 }
 return {handle,startJobs(){if(timer)return;void pump();timer=setInterval(()=>void pump(),60000);timer.unref();},close(){stopped=true;if(timer)clearInterval(timer);},pump,health:()=>upstream({path:'/api/internal/health',method:'GET',headers:{host:'127.0.0.1'},ip:'127.0.0.1',localAddress:'127.0.0.1'})};
}
module.exports={createSupabaseProxy,loadSupabaseEnvironment};
