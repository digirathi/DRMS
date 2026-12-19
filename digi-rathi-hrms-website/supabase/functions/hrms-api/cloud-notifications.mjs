import {clockAlerts,kind as clockKind} from './clock-alerts.mjs';
import crypto from 'node:crypto';
import P from './attendance-policy.mjs';
import D from './domain.mjs';
import {seal,unseal} from './secrets.mjs';
export function createNotifications({db,mailer,now,gatewayToken,check,tx,audit,decode}){
 const get=(s,...v)=>db.prepare(s).get(...v),all=(s,...v)=>db.prepare(s).all(...v),run=(s,...v)=>db.prepare(s).run(...v);
 const settings=async()=>JSON.parse((await get('SELECT payload FROM notification_settings WHERE id=1')).payload);
 async function queue(eventKey,kind,recipients,payload){for(const r of recipients)if(r?.id&&r.email&&r.active!==0)await run('INSERT INTO email_outbox(id,event_key,recipient_id,recipient_email,kind,payload,next_attempt,created_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(event_key,recipient_id) DO NOTHING',crypto.randomUUID(),eventKey,r.id,r.email,kind,JSON.stringify(payload),now(),now());}
 const alerts=clockAlerts({db,now,queue,decode});
 async function welcome(employee,values){await queue('welcome:'+employee.id+':'+values.attempt,'WELCOME',[employee],{encrypted:seal(values,gatewayToken),attempt:values.attempt,expiresAt:values.expiresAt});}
 async function recovery(employee,values){await queue('recovery:'+values.tokenHash,'ACCOUNT_RECOVERY',[employee],{encrypted:seal(values,gatewayToken),tokenHash:values.tokenHash,expiresAt:values.expiresAt});}
 async function stale(row,employee,p){
  if(row.kind===clockKind)return alerts.stale(row,p);
  if(row.kind==='WELCOME'){const state=await get('SELECT * FROM onboarding_mail WHERE employee_id=?',row.recipient_id),a=await get('SELECT must_change_password FROM accounts WHERE employee_id=?',row.recipient_id);return p.expiresAt<=now()||!a?.must_change_password||state?.attempt_id!==p.attempt;}
  if(row.kind==='ACCOUNT_RECOVERY')return p.expiresAt<=now()||!(await get('SELECT token_hash FROM password_resets WHERE token_hash=? AND used=0',p.tokenHash));
  if(row.kind==='ATTENDANCE_REMINDER'){const s=await settings();return !s.enabled||s.audience==='ADMINS'&&employee.role==='EMPLOYEE'||p.period!==P.companyDate(now()).slice(0,7)||!!await get("SELECT id FROM salary_slips WHERE employee_id=? AND year=? AND month=? AND status='FINALIZED'",employee.id,p.year,p.month);}
  if(row.kind==='LEAVE_REVIEW'||row.kind==='LEAVE_DECISION'){
    const r=await get('SELECT * FROM leave_requests WHERE id=?',p.requestId);
    const subject=r&&await get('SELECT * FROM employees WHERE id=?',r.employee_id);
    const reviewer=employee;
    if(!r||!reviewer||!D.canReview(reviewer.role,reviewer.id,subject))return true;
    // A fast decision can reach the queue before the submission email goes out.
    if(row.kind==='LEAVE_REVIEW'&&r.status!==p.requestStatus){
      if(!p.requestVersion)return true;
      p.alreadyHandled=true;
    }
  }return false;
 }
 async function claim(){if(!mailer.status().configured)return [];return tx(async()=>{const rows=await all("SELECT * FROM email_outbox WHERE (status='PENDING' OR status='SENDING' AND locked_until<?) AND next_attempt<=? ORDER BY created_at,id LIMIT 5",now(),now()),messages=[];for(const row of rows){const p=JSON.parse(row.payload);const employee=await get('SELECT * FROM employees WHERE id=?',row.recipient_id);if(!employee?.active||employee.email!==row.recipient_email||await stale(row,employee,p)){await run("UPDATE email_outbox SET status='CANCELLED',locked_until=NULL,lease_token=NULL WHERE id=?",row.id);continue;}const lease=crypto.randomUUID();await run("UPDATE email_outbox SET status='SENDING',attempts=attempts+1,locked_until=?,lease_token=? WHERE id=?",now()+180000,lease,row.id);messages.push({id:row.id,lease,kind:row.kind,values:['WELCOME','ACCOUNT_RECOVERY'].includes(row.kind)?unseal(p.encrypted,gatewayToken):{...p,name:employee.name,email:employee.email,kind:row.kind,messageId:'hrms-'+row.id}});}return messages;});}
 async function complete(v){check(typeof v.id==='string'&&typeof v.lease==='string','Invalid delivery acknowledgement.');await tx(async()=>{const row=await get('SELECT * FROM email_outbox WHERE id=?',v.id);check(row?.status==='SENDING'&&row.lease_token===v.lease,'This email delivery lease changed.',409);const sent=v.accepted===true,code=sent?null:v.code==='SMTP_AUTH_FAILED'?'SMTP_AUTH_FAILED':'SMTP_DELIVERY_FAILED',status=sent?'SENT':row.attempts>=6?'FAILED':'PENDING';await run('UPDATE email_outbox SET status=?,sent_at=?,error_code=?,locked_until=NULL,lease_token=NULL,next_attempt=? WHERE id=?',status,sent?now():null,code,now()+Math.min(21600000,300000*2**Math.max(0,row.attempts-1)),row.id);if(row.kind==='WELCOME'){const p=JSON.parse(row.payload);await run('UPDATE onboarding_mail SET status=?,sent_at=?,error_code=? WHERE employee_id=? AND attempt_id=?',sent?'SENT':status,sent?now():null,code,row.recipient_id,p.attempt);}await audit(null,'EMAIL_'+status,row.id,{kind:row.kind,errorCode:code});});}
 async function list(actor){const rows=actor.role==='SUPER_ADMIN'?await all('SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT 100'):await all('SELECT * FROM email_outbox WHERE recipient_id=? ORDER BY created_at DESC LIMIT 50',actor.id);return rows.map(r=>({id:r.id,kind:r.kind,email:r.recipient_email,status:r.status,attempts:r.attempts,createdAt:new Date(r.created_at).toISOString(),sentAt:r.sent_at?new Date(r.sent_at).toISOString():null,errorCode:r.error_code}));}
 async function retry(id){const row=await get('SELECT * FROM email_outbox WHERE id=?',id);check(row?.status==='FAILED','Only a failed email can be retried.');if(row.kind==='WELCOME'){const p=JSON.parse(row.payload);check(p.expiresAt>now(),'The temporary password expired. Resend the welcome email instead.');}await run("UPDATE email_outbox SET status='PENDING',attempts=0,next_attempt=?,error_code=NULL WHERE id=?",now(),id);}
 async function save(v){check(typeof v.enabled==='boolean'&&['ALL','ADMINS'].includes(v.audience)&&Number.isInteger(v.hour)&&v.hour>=0&&v.hour<=23&&Number.isInteger(v.minute)&&v.minute>=0&&v.minute<=59,'Choose a valid reminder time and audience.');const cfg={enabled:v.enabled,audience:v.audience,hour:v.hour,minute:v.minute,day:30,timezone:'Asia/Kolkata',february:'LAST_DAY'};await run('UPDATE notification_settings SET payload=? WHERE id=1',JSON.stringify(cfg));return cfg;}
 return {queue,alerts,welcome,recovery,settings,claim,complete,list,retry,save};
}

