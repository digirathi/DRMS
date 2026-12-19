'use strict';
const crypto=require('node:crypto'),P=require('./attendance-policy'),D=require('./domain');
const {clockAlerts,kind:clockKind}=require('./supabase/functions/hrms-api/clock-alerts.mjs');
const defaults={enabled:true,day:30,hour:10,minute:0,audience:'ALL',timezone:'Asia/Kolkata',february:'LAST_DAY'};
function createNotifications({db,mailer,now=()=>Date.now(),shiftAlerts=false}){
  db.exec(`CREATE TABLE IF NOT EXISTS email_outbox(id TEXT PRIMARY KEY,event_key TEXT NOT NULL,recipient_id TEXT NOT NULL,recipient_email TEXT NOT NULL,kind TEXT NOT NULL,payload TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'PENDING',attempts INTEGER NOT NULL DEFAULT 0,next_attempt INTEGER NOT NULL,locked_until INTEGER,sent_at INTEGER,error_code TEXT,created_at INTEGER NOT NULL,UNIQUE(event_key,recipient_id));CREATE INDEX IF NOT EXISTS outbox_due ON email_outbox(status,next_attempt);CREATE TABLE IF NOT EXISTS notification_settings(id INTEGER PRIMARY KEY CHECK(id=1),payload TEXT NOT NULL);`);
  const get=(sql,...v)=>db.prepare(sql).get(...v),all=(sql,...v)=>db.prepare(sql).all(...v),run=(sql,...v)=>db.prepare(sql).run(...v);
  if(!all('PRAGMA table_info(email_outbox)').some(c=>c.name==='app_seen_at'))db.exec('ALTER TABLE email_outbox ADD COLUMN app_seen_at INTEGER');
  const alerts=clockAlerts({db,now,queue,decode:JSON.parse});
  run('INSERT OR IGNORE INTO notification_settings(id,payload) VALUES(1,?)',JSON.stringify(defaults));
  const settings=()=>({...defaults,...JSON.parse(get('SELECT payload FROM notification_settings WHERE id=1')?.payload||'{}')});
  function queue(eventKey,kind,recipients,payload){for(const r of recipients)if(r?.id&&r.email&&r.active!==0)run('INSERT OR IGNORE INTO email_outbox(id,event_key,recipient_id,recipient_email,kind,payload,next_attempt,created_at) VALUES(?,?,?,?,?,?,?,?)',crypto.randomUUID(),eventKey,r.id,r.email,kind,JSON.stringify(payload),now(),now());}
  function schedule(){const config=settings();if(!config.enabled)return;const day=P.companyDate(now()),year=Number(day.slice(0,4)),month=Number(day.slice(5,7)),last=new Date(year,month,0).getDate(),due=`${day.slice(0,7)}-${String(Math.min(30,last)).padStart(2,'0')}T${String(config.hour).padStart(2,'0')}:${String(config.minute).padStart(2,'0')}:00+05:30`;if(now()<Date.parse(due))return;
    const recipients=all("SELECT e.* FROM employees e JOIN accounts a ON a.employee_id=e.id WHERE e.active=1 AND a.must_change_password=0").filter(r=>(config.audience==='ALL'||r.role!=='EMPLOYEE')&&!get("SELECT id FROM salary_slips WHERE employee_id=? AND year=? AND month=? AND status='FINALIZED'",r.id,year,month));
    queue('attendance-reminder:'+day.slice(0,7),'ATTENDANCE_REMINDER',recipients,{year,month,path:'/?view=attendance',period:day.slice(0,7)});
  }
  let pumping=false,stopped=false,timer;
  function stale(row,p){if(row.kind==='ATTENDANCE_REMINDER'){const s=settings(),employee=get('SELECT role FROM employees WHERE id=?',row.recipient_id);return !s.enabled||s.audience==='ADMINS'&&employee?.role==='EMPLOYEE'||p.period!==P.companyDate(now()).slice(0,7)||!!get("SELECT id FROM salary_slips WHERE employee_id=? AND year=? AND month=? AND status='FINALIZED'",row.recipient_id,p.year,p.month);}if(row.kind==='LEAVE_REVIEW'||row.kind==='LEAVE_DECISION'){
    const r=get('SELECT * FROM leave_requests WHERE id=?',p.requestId);
    const subject=r&&get('SELECT * FROM employees WHERE id=?',r.employee_id);
    const reviewer=get('SELECT * FROM employees WHERE id=?',row.recipient_id);
    if(!r||!reviewer||!D.canReview(reviewer.role,reviewer.id,subject))return true;
    // A fast decision can reach the queue before the submission email goes out.
    if(row.kind==='LEAVE_REVIEW'&&r.status!==p.requestStatus){
      if(!p.requestVersion)return true;
      p.alreadyHandled=true;
    }
  }return false;}
  async function pump(){if(pumping||stopped)return;pumping=true;try{schedule();if(shiftAlerts)await alerts.schedule();if(!mailer.status().configured)return;for(let n=0;n<200&&!stopped;n++){
      const candidate=get("SELECT * FROM email_outbox WHERE (status='PENDING' OR status='SENDING' AND locked_until<?) AND next_attempt<=? ORDER BY created_at,id LIMIT 1",now(),now());if(!candidate)break;
      const claimed=run("UPDATE email_outbox SET status='SENDING',locked_until=?,attempts=attempts+1 WHERE id=? AND (status='PENDING' OR status='SENDING' AND locked_until<?)",now()+180000,candidate.id,now());if(!claimed.changes)continue;
      const payload=JSON.parse(candidate.payload),employee=get('SELECT * FROM employees WHERE id=?',candidate.recipient_id);if(!employee?.active||employee.email!==candidate.recipient_email||(candidate.kind===clockKind?await alerts.stale(candidate,payload):stale(candidate,payload))){run("UPDATE email_outbox SET status='CANCELLED',locked_until=NULL WHERE id=?",candidate.id);continue;}
      try{await mailer.sendNotification({kind:candidate.kind,email:candidate.recipient_email,name:employee.name,...payload,messageId:'hrms-'+candidate.id});if(stopped)break;run("UPDATE email_outbox SET status='SENT',sent_at=?,locked_until=NULL,error_code=NULL WHERE id=?",now(),candidate.id);}catch(err){if(stopped)break;const attempt=candidate.attempts+1,code=err.code==='EAUTH'?'SMTP_AUTH_FAILED':'SMTP_DELIVERY_FAILED';run('UPDATE email_outbox SET status=?,next_attempt=?,locked_until=NULL,error_code=? WHERE id=?',attempt>=6?'FAILED':'PENDING',now()+Math.min(21600000,300000*2**(attempt-1)),code,candidate.id);}
    }}finally{pumping=false;}}
  function start(){if(timer)return;stopped=false;void pump().catch(()=>{});timer=setInterval(()=>{void pump().catch(()=>{});},60000);timer.unref();}
  function close(){stopped=true;if(timer)clearInterval(timer);timer=null;}
  function list(actor){const rows=actor.role==='SUPER_ADMIN'?all('SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT 100'):all('SELECT * FROM email_outbox WHERE recipient_id=? ORDER BY created_at DESC LIMIT 50',actor.id);return rows.map(r=>({id:r.id,kind:r.kind,email:r.recipient_email,status:r.status,attempts:r.attempts,createdAt:new Date(r.created_at).toISOString(),sentAt:r.sent_at?new Date(r.sent_at).toISOString():null,errorCode:r.error_code}));}
  function retry(id){const row=get('SELECT * FROM email_outbox WHERE id=?',id);if(!row||row.status!=='FAILED')throw Error('Only a failed email can be retried.');run("UPDATE email_outbox SET status='PENDING',attempts=0,next_attempt=?,error_code=NULL WHERE id=? AND status='FAILED'",now(),id);}
  function save(v){if(typeof v.enabled!=='boolean'||!['ALL','ADMINS'].includes(v.audience)||!Number.isInteger(v.hour)||v.hour<0||v.hour>23||!Number.isInteger(v.minute)||v.minute<0||v.minute>59)throw Error('Choose a valid reminder audience and India time.');const config={...defaults,enabled:v.enabled,audience:v.audience,hour:v.hour,minute:v.minute};run('INSERT INTO notification_settings VALUES(1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload',JSON.stringify(config));return config;}
  return {queue,alerts,pump,start,close,list,retry,settings,save};
}
module.exports={createNotifications,defaults};
