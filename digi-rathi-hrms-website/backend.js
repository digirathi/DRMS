'use strict';
const {holidayChanges}=require('./supabase/functions/hrms-api/holiday-import.mjs');
const {teamPlanning,calendarFields}=require('./supabase/functions/hrms-api/team-planning.mjs');
/* Local, same-origin attendance service. No sample employees are imported. */
const {DatabaseSync}=require('node:sqlite');
const crypto=require('node:crypto'),net=require('node:net'),fs=require('node:fs'),path=require('node:path');
const P=require('./attendance-policy'),D=require('./domain'),{createMailer}=require('./mailer'),{createNotifications}=require('./notifications'),{createHR}=require('./hr-transactions');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const token=()=>crypto.randomBytes(32).toString('base64url');
const error=(status,message)=>{throw Object.assign(new Error(message),{status});};
const check=(ok,message,status=400)=>{if(!ok)error(status,message);};
function loginId(value){const id=String(value||'').trim().toLowerCase();check(/^[a-z][a-z0-9._-]{2,63}$/.test(id),'Use a login ID with 3–64 characters: letters, numbers, dots, underscores or hyphens. Start with a letter.');return id;}
function createBackend({filename=path.join(__dirname,'data','hrms.sqlite'),now=()=>Date.now(),mailer=createMailer()}={}){
  const date=()=>P.companyDate(now()),monthStart=()=>date().slice(0,7)+'-01';
  if(filename!==':memory:')fs.mkdirSync(path.dirname(filename),{recursive:true});
  const db=new DatabaseSync(filename);db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS employees(id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT UNIQUE NOT NULL,role TEXT NOT NULL CHECK(role IN ('SUPER_ADMIN','HR_ADMIN','EMPLOYEE')),department TEXT NOT NULL,designation TEXT NOT NULL,shift TEXT NOT NULL,monthly_gross REAL NOT NULL DEFAULT 0 CHECK(monthly_gross>=0),active INTEGER NOT NULL DEFAULT 1,version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS local_company(id INTEGER PRIMARY KEY,name TEXT DEFAULT '',phone TEXT DEFAULT '',address TEXT DEFAULT '',version INTEGER DEFAULT 1);
    INSERT OR IGNORE INTO local_company(id) VALUES(1);
    CREATE TABLE IF NOT EXISTS local_images(owner TEXT PRIMARY KEY, image TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS accounts(employee_id TEXT PRIMARY KEY REFERENCES employees(id),salt TEXT NOT NULL,password_hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,employee_id TEXT NOT NULL REFERENCES employees(id),csrf TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS invitations(token_hash TEXT PRIMARY KEY,employee_id TEXT NOT NULL REFERENCES employees(id),expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS policies(id INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT NOT NULL,effective TEXT NOT NULL,payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS attendance(id TEXT PRIMARY KEY,employee_id TEXT NOT NULL REFERENCES employees(id),date TEXT NOT NULL,check_in TEXT NOT NULL,check_out TEXT,mode TEXT NOT NULL,verification TEXT NOT NULL,shift TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,UNIQUE(employee_id,date));
    CREATE TABLE IF NOT EXISTS corrections(id TEXT PRIMARY KEY,employee_id TEXT NOT NULL REFERENCES employees(id),date TEXT NOT NULL,record_version INTEGER,original TEXT NOT NULL,proposed TEXT NOT NULL,reason TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'PENDING_REVIEW',decision_note TEXT,version INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS onboarding_mail(employee_id TEXT PRIMARY KEY REFERENCES employees(id),status TEXT NOT NULL,attempt_id TEXT NOT NULL,attempted_at INTEGER NOT NULL,sent_at INTEGER,error_code TEXT);
    CREATE TABLE IF NOT EXISTS holidays(id TEXT PRIMARY KEY,date TEXT NOT NULL UNIQUE,name TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT,actor TEXT,action TEXT NOT NULL,target TEXT NOT NULL,detail TEXT NOT NULL,at TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'Audit records are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'Audit records are immutable'); END;`);
  const get=(sql,...v)=>db.prepare(sql).get(...v),all=(sql,...v)=>db.prepare(sql).all(...v),run=(sql,...v)=>db.prepare(sql).run(...v);
  db.exec('CREATE TABLE IF NOT EXISTS employee_onboarding(employee_id TEXT PRIMARY KEY REFERENCES employees(id),record TEXT NOT NULL)');
  if(!db.prepare("PRAGMA table_info(attendance)").all().some(c=>c.name==='breaks'))db.exec("ALTER TABLE attendance ADD COLUMN breaks TEXT NOT NULL DEFAULT '[]'");
  if(!all('PRAGMA table_info(employee_onboarding)').some(c=>c.name==='calendar_fields'))db.exec('ALTER TABLE employee_onboarding ADD COLUMN calendar_fields TEXT');
  if(!all('PRAGMA table_info(employees)').some(c=>c.name==='team_lead'))db.exec('ALTER TABLE employees ADD COLUMN team_lead INTEGER NOT NULL DEFAULT 0');
  if(!all('PRAGMA table_info(employees)').some(c=>c.name==='probation_reviewed_until'))db.exec('ALTER TABLE employees ADD COLUMN probation_reviewed_until TEXT');
  const employeeColumns=all('PRAGMA table_info(employees)').map(r=>r.name);
  for(const [name,definition] of [['phone',"TEXT NOT NULL DEFAULT ''"],['auth_login_email','TEXT'],['probation_until','TEXT'],['notice_start','TEXT'],['notice_end','TEXT'],['independent_reviewer_id','TEXT']])if(!employeeColumns.includes(name))db.exec('ALTER TABLE employees ADD COLUMN '+name+' '+definition);
  const columns=all('PRAGMA table_info(accounts)').map(r=>r.name);
  for(const [name,definition] of [['must_change_password','INTEGER NOT NULL DEFAULT 0'],['temp_expires','INTEGER'],['credential_version','INTEGER NOT NULL DEFAULT 0'],['login_id','TEXT']])if(!columns.includes(name))db.exec('ALTER TABLE accounts ADD COLUMN '+name+' '+definition);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS accounts_login_id_unique ON accounts(lower(login_id)) WHERE login_id IS NOT NULL');
  function setLoginId(id,value){const alias=loginId(value);check(!get('SELECT employee_id FROM accounts WHERE lower(login_id)=? AND employee_id<>?',alias,id)&&!get('SELECT id FROM employees WHERE lower(id)=? AND id<>?',alias,id),'This login ID is unavailable.',409);run('UPDATE accounts SET login_id=? WHERE employee_id=?',alias,id);return alias;}
  const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}};
  const audit=(actor,action,target,detail)=>run('INSERT INTO audit(actor,action,target,detail,at) VALUES(?,?,?,?,?)',actor||null,action,target,JSON.stringify(detail),new Date(now()).toISOString());
  const policyAt=(day=date())=>{const row=get("SELECT * FROM policies WHERE kind='late' AND effective<=? ORDER BY effective DESC,id DESC LIMIT 1",day);return row?{...JSON.parse(row.payload),version:row.id,effective:row.effective}:{...P.defaults,version:0,effective:monthStart()};};
  const office=()=>{const r=get("SELECT * FROM policies WHERE kind='office' ORDER BY id DESC LIMIT 1");return r?{...JSON.parse(r.payload),version:r.id}:{requireGps:false,requireIp:false,lat:0,lng:0,radiusMeters:150,maxAccuracyMeters:100,ips:[],version:0};};
  const weekend=()=>{const r=get("SELECT * FROM policies WHERE kind='weekend' ORDER BY id DESC LIMIT 1");return r?D.weekendTimeline(JSON.parse(r.payload)):[{effective:'2000-01-01',pattern:'ALL',fifth:false}];};
  const employee=r=>({id:r.id,backendId:r.id,name:r.name,fullName:r.name,employeeId:r.id,employeeCode:r.id,email:r.email,dept:r.department,department:r.department,designation:r.designation,phone:r.phone,probationUntil:r.probation_until,probationReviewedUntil:r.probation_reviewed_until,noticeStart:r.notice_start,noticeEnd:r.notice_end,role:D.accessRole(r.role==='EMPLOYEE'&&r.team_lead?'TEAM_LEAD':r.role),shift:r.shift,status:r.active?'Active':'Inactive',monthlyGross:r.monthly_gross,version:r.version,attendance:'Not Started',accountState:get('SELECT must_change_password FROM accounts WHERE employee_id=?',r.id)?.must_change_password?'PASSWORD_SETUP':get('SELECT employee_id FROM accounts WHERE employee_id=?',r.id)?'ACTIVE':'INVITED',mailDelivery:get('SELECT status,attempted_at,sent_at,error_code FROM onboarding_mail WHERE employee_id=?',r.id)||null});
  const safeEmployee=(r,actor)=>{const p=employee(r);if(r.independent_reviewer_id===actor.id||r.id===actor.id)p.independentReviewerId=r.independent_reviewer_id||null;if(actor.role==='EMPLOYEE'&&actor.id!==r.id)delete p.monthlyGross;return p;};
  const permissions=r=>['ATTENDANCE_READ_SELF','ATTENDANCE_CLOCK','LEAVE_APPLY',...(r==='EMPLOYEE'?[]:['EMPLOYEE_READ','ATTENDANCE_READ_ALL','PAYROLL_READ','REPORT_EXPORT']),...(r==='SUPER_ADMIN'?['SETTINGS_UPDATE','EMPLOYEE_CREATE']:r==='HR_ADMIN'?['EMPLOYEE_CREATE']:[])];
  const me=r=>{const pending=!!get('SELECT must_change_password FROM accounts WHERE employee_id=?',r.id)?.must_change_password;return {userId:r.id,employeeId:r.id,employeeCode:r.id,displayName:r.name,email:r.email,roles:[r.role],permissions:pending?[]:permissions(r.role),mustChangePassword:pending,loginId:get('SELECT login_id FROM accounts WHERE employee_id=?',r.id)?.login_id||null};};
  const record=r=>r?{id:r.id,employeeId:r.employee_id,date:r.date,checkInAt:r.check_in,breaks:JSON.parse(r.breaks||'[]'),checkOutAt:r.check_out,clockIn:new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(Date.parse(r.check_in)),clockOut:r.check_out?new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(Date.parse(r.check_out)):'',mode:r.mode,workMode:r.mode,verification:r.verification,shift:r.shift,status:r.check_out?'COMPLETED':'CLOCKED_IN',version:r.version}:null;
  const notifications=createNotifications({db,mailer,now,shiftAlerts:true});
  const holidays=()=>all('SELECT * FROM holidays ORDER BY date');
  const hr=createHR({db,now,check,tx,audit,notifications,policyAt,weekend,record,holidays});
  const attempts=new Map();
  function limit(key){const t=now(),v=attempts.get(key)||{start:t,count:0};if(t-v.start>600000){v.start=t;v.count=0;}v.count++;attempts.set(key,v);if(attempts.size>5000)for(const [k,x] of attempts)if(t-x.start>600000)attempts.delete(k);check(v.count<=15,'Too many attempts. Retry in 10 minutes.',429);}
  function setPassword(id,password,{temporary=false}={}){
    check(typeof password==='string'&&password.length>=12&&password.length<=128,'Use a password with 12–128 characters.');const salt=crypto.randomBytes(16).toString('hex');
    run('INSERT INTO accounts(employee_id,salt,password_hash,must_change_password,temp_expires,credential_version) VALUES(?,?,?,?,?,1) ON CONFLICT(employee_id) DO UPDATE SET salt=excluded.salt,password_hash=excluded.password_hash,must_change_password=excluded.must_change_password,temp_expires=excluded.temp_expires,credential_version=accounts.credential_version+1',id,salt,crypto.scryptSync(password,salt,64).toString('hex'),temporary?1:0,temporary?now()+24*3600000:null);
  }
  async function issueWelcome(actor,target){
    const temporaryPassword='DR!'+token().slice(0,22),attempt=crypto.randomUUID(),configured=mailer.status().configured,expiresAt=now()+24*3600000;
    tx(()=>{check(get('SELECT active FROM employees WHERE id=?',target.id)?.active,'This employee is offboarded.',409);const existing=get('SELECT * FROM accounts WHERE employee_id=?',target.id),previous=get('SELECT * FROM onboarding_mail WHERE employee_id=?',target.id);check(!existing||existing.must_change_password,'This account is already active. Welcome emails cannot reset an active password.',409);check(!previous||now()-previous.attempted_at>=60000||previous.status==='NOT_CONFIGURED'&&configured,'Wait one minute before resending this welcome email.',429);setPassword(target.id,temporaryPassword,{temporary:true});run('DELETE FROM sessions WHERE employee_id=?',target.id);run('UPDATE invitations SET used=1 WHERE employee_id=?',target.id);run('INSERT INTO onboarding_mail(employee_id,status,attempt_id,attempted_at,sent_at,error_code) VALUES(?,?,?,?,NULL,NULL) ON CONFLICT(employee_id) DO UPDATE SET status=excluded.status,attempt_id=excluded.attempt_id,attempted_at=excluded.attempted_at,sent_at=NULL,error_code=NULL',target.id,configured?'SENDING':'NOT_CONFIGURED',attempt,now());audit(actor.id,'WELCOME_CREDENTIAL_ISSUED',target.id,{expiresAt:new Date(expiresAt).toISOString()});});
    if(!configured)return {status:'NOT_CONFIGURED',message:'Account created, but email is not configured. Configure Gmail and resend the welcome email.'};
    let status='SENT',errorCode=null;try{await mailer.sendWelcome({name:target.name,email:target.email,employeeId:target.id,role:D.accessRole(target.team_lead&&target.role==='EMPLOYEE'?'TEAM_LEAD':target.role),temporaryPassword,expiresAt});}catch(err){status='FAILED';errorCode=err.code==='EAUTH'?'SMTP_AUTH_FAILED':err.code==='RECIPIENT_REJECTED'?'RECIPIENT_REJECTED':'SMTP_DELIVERY_FAILED';}
    tx(()=>{run('UPDATE onboarding_mail SET status=?,sent_at=?,error_code=? WHERE employee_id=? AND attempt_id=?',status,status==='SENT'?now():null,errorCode,target.id,attempt);audit(actor.id,'WELCOME_EMAIL_'+status,target.id,{errorCode});});
    return {status,message:status==='SENT'?'Gmail accepted the welcome email. The temporary password expires after 24 hours.':'Account created, but the welcome email failed. Check Gmail configuration and resend.',errorCode};
  }
  function session(req){const raw=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('dr_session='))?.slice(11);if(!raw)return null;const s=get('SELECT * FROM sessions WHERE token_hash=? AND expires>?',hash(raw),now());if(!s)return null;const actor=get('SELECT * FROM employees WHERE id=? AND active=1',s.employee_id);return actor?{...s,actor}:null;}
  function signedIn(req){const s=session(req);check(s,'Please login again.',401);return s;}
  const admin=actor=>check(actor.role!=='EMPLOYEE','You do not have permission to access this action.',403);
  const superAdmin=actor=>check(actor.role==='SUPER_ADMIN','Only Super Admin can change company attendance policies.',403);
  const mayManage=(actor,target)=>check(target&&D.canAdminister(actor.role,actor.id,{id:target.id,role:target.role}),'Only Super Admin can manage administrator records. You cannot review your own correction.',403);
  function startSession(res,actor,req){const t=token(),pending=me(actor).mustChangePassword,seconds=pending?900:28800;run('DELETE FROM sessions WHERE expires<=?',now());run('INSERT INTO sessions VALUES(?,?,?,?)',hash(t),actor.id,token(),now()+seconds*1000);const publicUrl=mailer.publicOrigin?new URL(mailer.publicOrigin):null,secure=req?.socket.encrypted||publicUrl?.protocol==='https:'&&req?.headers.host===publicUrl.host;res.setHeader('Set-Cookie',`dr_session=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${seconds}${secure?'; Secure':''}`);return me(actor);}
  function values(v){const name=String(v.name||'').trim(),email=String(v.email||'').trim().toLowerCase(),shift=String(v.shift||'09:00 AM - 06:00 PM').trim(),role=v.role||'EMPLOYEE',gross=Number(v.monthlyGross||0);check(name.length>=2&&name.length<=100,'Enter a name with 2–100 characters.');check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&email.length<=254,'Enter a valid email.');check(['HR_ADMIN','TEAM_LEAD','EMPLOYEE'].includes(role),'Choose HR, Team Lead or Employee access.');const times=shift.match(/\d{1,2}:\d{2}(?:\s*[AP]M)?/gi);check(times?.length===2&&times.every(x=>P.time(x)!==null)&&P.time(times[0])!==P.time(times[1]),'Enter a valid shift, for example 09:00 AM - 06:00 PM.');check(Number.isFinite(gross)&&gross>=0&&gross<=10000000,'Enter a valid monthly gross salary.');return {name,email,shift,role,gross,department:String(v.department||'General').trim().slice(0,100),designation:String(v.designation||'Employee').trim().slice(0,100)};}
  async function body(req){check((req.headers['content-type']||'').split(';')[0]==='application/json','Send JSON data.',415);let text='',size=0;req.setEncoding('utf8');for await(const chunk of req){size+=Buffer.byteLength(chunk);text+=chunk;check(size<=(req.url==='/api/v1/settings/holidays/import'?262144:req.url==='/api/v1/employees/onboard'?11400000:req.url==='/api/v1/profile/image'?1500000:32768),'Request too large.',413);}try{return JSON.parse(text||'{}');}catch{error(400,'Invalid JSON.');}}
  async function handle(req,res){
    const url=new URL(req.url,'http://local'),route=url.pathname,method=req.method,ip=String(req.socket.remoteAddress||'').replace(/^::ffff:/,'');
    const reply=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
    try{
      const host=req.headers.host;check(host&&!/[\s/\\]/.test(host),'Invalid host.',400);const hostname=new URL('http://'+host).hostname;check(['localhost','127.0.0.1','[::1]',String(req.socket.localAddress||'').replace(/^::ffff:/,''),mailer.publicOrigin?new URL(mailer.publicOrigin).hostname:null].includes(hostname),'Host is not allowed.',403);
      check(!req.headers.origin||req.headers.origin===`http://${host}`||req.socket.encrypted&&req.headers.origin===`https://${host}`||mailer.publicOrigin&&host===new URL(mailer.publicOrigin).host&&req.headers.origin===mailer.publicOrigin,'Requests must come from this HRMS website.',403);
      if(route==='/api/v1/setup'&&method==='GET')return reply(200,{required:!get('SELECT employee_id FROM accounts LIMIT 1'),localOnly:['127.0.0.1','::1'].includes(ip)});
      if(route==='/api/v1/setup'&&method==='POST'){
        limit('setup:'+ip);check(['127.0.0.1','::1'].includes(ip),'Initial setup must be completed on this computer.',403);const v=await body(req),x=values({...v,role:'EMPLOYEE'});if(v.loginId)loginId(v.loginId);const actor=tx(()=>{check(!get('SELECT employee_id FROM accounts LIMIT 1'),'Initial setup is already complete.',409);const id='EMP-'+crypto.randomUUID();run('INSERT INTO employees(id,name,email,role,department,designation,shift) VALUES(?,?,?,?,?,?,?)',id,x.name,x.email,'SUPER_ADMIN',x.department,'Super Admin',x.shift);setPassword(id,v.password,{temporary:v.temporary===true});if(v.loginId)setLoginId(id,v.loginId);audit(id,'SETUP',id,{});return get('SELECT * FROM employees WHERE id=?',id);});return reply(201,startSession(res,actor,req));
      }
      if(route==='/api/v1/auth/login'&&method==='POST'){
        limit('login:'+ip);const v=await body(req),r=get('SELECT e.*,a.salt,a.password_hash,a.must_change_password,a.temp_expires FROM employees e JOIN accounts a ON e.id=a.employee_id WHERE (e.email=? OR a.login_id=? OR (a.login_id IS NULL AND lower(e.id)=?)) AND e.active=1',String(v.email||'').toLowerCase().trim(),String(v.email||'').toLowerCase().trim(),String(v.email||'').toLowerCase().trim());const computed=crypto.scryptSync(String(v.password||'').slice(0,129),r?.salt||'invalid-account-salt',64);check(r&&typeof v.password==='string'&&v.password.length<=128&&crypto.timingSafeEqual(computed,Buffer.from(r.password_hash,'hex')),'Email or password is incorrect.',401);check(!r.must_change_password||r.temp_expires>now(),'Your temporary password expired. Ask HR to resend the welcome email.',401);return reply(200,startSession(res,r,req));
      }
      if(route==='/api/v1/accounts/activate'&&method==='POST'){
        limit('activate:'+ip);const v=await body(req),actor=tx(()=>{const invitation=get('SELECT * FROM invitations WHERE token_hash=? AND used=0 AND expires>?',hash(String(v.token||'')),now());check(invitation,'This invitation expired or has already been used.',400);check(get('SELECT active FROM employees WHERE id=?',invitation.employee_id)?.active,'This employee account is inactive.',403);setPassword(invitation.employee_id,v.password);run('UPDATE invitations SET used=1 WHERE token_hash=?',invitation.token_hash);audit(invitation.employee_id,'ACCOUNT_ACTIVATED',invitation.employee_id,{});return get('SELECT * FROM employees WHERE id=?',invitation.employee_id);});return reply(201,startSession(res,actor,req));
      }
      const s=signedIn(req),a=s.actor;
      if(route.startsWith('/api/admin/leave/')&&a.role==='EMPLOYEE')return reply(403,{success:false,message:'You do not have permission to access leave management.'});
      if(!['GET','HEAD'].includes(method))check(req.headers['x-csrf-token']===s.csrf,'Your session changed. Refresh and retry.',403);
      if(route==='/api/v1/auth/me'&&method==='GET')return reply(200,me(a));
      if(route==='/api/v1/auth/csrf'&&method==='GET')return reply(200,{headerName:'X-CSRF-Token',token:s.csrf});
      if(route==='/api/v1/auth/logout'&&method==='POST'){run('DELETE FROM sessions WHERE token_hash=?',s.token_hash);res.setHeader('Set-Cookie','dr_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return reply(200,{success:true});}
      if(route==='/api/v1/auth/change-password'&&method==='POST'){
        const v=await body(req),account=get('SELECT * FROM accounts WHERE employee_id=?',a.id);check(account?.must_change_password,'Your password has already been set.',409);check(account.temp_expires>now(),'Your temporary password expired. Ask HR to resend the welcome email.',401);check(typeof v.password==='string'&&v.password.length>=12&&v.password.length<=128,'Use a password with 12–128 characters.');check(v.password===v.confirm,'Passwords do not match.');check(!crypto.timingSafeEqual(crypto.scryptSync(v.password,account.salt,64),Buffer.from(account.password_hash,'hex')),'Choose a new password different from the temporary password.');tx(()=>{const latest=get('SELECT credential_version FROM accounts WHERE employee_id=?',a.id);check(latest.credential_version===account.credential_version,'Your credentials changed. Sign in again.',409);if(v.loginId)setLoginId(a.id,v.loginId);setPassword(a.id,v.password);run('DELETE FROM sessions WHERE employee_id=?',a.id);audit(a.id,'FIRST_LOGIN_PASSWORD_SET',a.id,{});});return reply(200,startSession(res,a,req));
      }
      const account=get('SELECT must_change_password,temp_expires FROM accounts WHERE employee_id=?',a.id);check(!account?.must_change_password,'Set a new password before accessing the dashboard.',403);

      if(route==='/api/v1/auth/credentials'&&method==='PUT'){
        limit('credentials:'+a.id);const v=await body(req),previous=get('SELECT * FROM accounts WHERE employee_id=?',a.id);
        check(typeof v.currentPassword==='string'&&v.currentPassword.length<=128&&crypto.timingSafeEqual(crypto.scryptSync(v.currentPassword,previous.salt,64),Buffer.from(previous.password_hash,'hex')),'Your current password is incorrect.',401);
        const alias=v.loginId?loginId(v.loginId):previous.login_id,newPassword=String(v.newPassword||'');check(alias!==previous.login_id||newPassword,'Change your login ID or enter a new password.');
        if(newPassword){check(newPassword.length>=12&&newPassword.length<=128,'Use a password with 12–128 characters.');check(newPassword===v.confirm,'Passwords do not match.');check(newPassword!==v.currentPassword,'Choose a password different from your current password.');}
        tx(()=>{const latest=get('SELECT credential_version FROM accounts WHERE employee_id=?',a.id);check(latest.credential_version===previous.credential_version,'Your credentials changed. Sign in again.',409);if(alias)setLoginId(a.id,alias);if(newPassword)setPassword(a.id,newPassword);else run('UPDATE accounts SET credential_version=credential_version+1 WHERE employee_id=?',a.id);run('DELETE FROM sessions WHERE employee_id=?',a.id);audit(a.id,'ACCOUNT_CREDENTIALS_CHANGED',a.id,{loginIdChanged:alias!==previous.login_id,passwordChanged:!!newPassword});});return reply(200,startSession(res,a,req));
      }
      if(await hr.handle({route,method,url,a,body:()=>body(req),reply}))return;
      if(route==='/api/v1/settings/email-status'&&method==='GET'){admin(a);return reply(200,mailer.status());}
      if(route==='/api/v1/local/bootstrap'&&method==='GET'){
        const staff=all('SELECT * FROM employees ORDER BY name').filter(r=>a.role!=='EMPLOYEE'||r.id===a.id),records=all(a.role==='EMPLOYEE'?'SELECT * FROM attendance WHERE employee_id=? ORDER BY date DESC':'SELECT * FROM attendance ORDER BY date DESC',...(a.role==='EMPLOYEE'?[a.id]:[]));
        const latest=get("SELECT * FROM policies WHERE kind='late' ORDER BY id DESC LIMIT 1");return reply(200,{hr:hr.bootstrap(a),
          planning:await teamPlanning(a,date(),all,JSON.parse),
          identity:a.role==='SUPER_ADMIN'?{
          company:{...get('SELECT * FROM local_company WHERE id=1'),logo:get("SELECT image FROM local_images WHERE owner='company'")?.image},
          avatar:get('SELECT image FROM local_images WHERE owner=?','profile:'+a.id)?.image
        }:undefined,holidays:holidays(),emailStatus:a.role==='EMPLOYEE'?{configured:mailer.status().configured}:mailer.status(),employees:staff.map(r=>safeEmployee(r,a)),policy:policyAt(),policyRevision:latest?.id||0,editablePolicy:latest?{...JSON.parse(latest.payload),effective:latest.effective,version:latest.id}:policyAt(),office:office(),weekendSchedules:weekend(),weekendVersion:get("SELECT id FROM policies WHERE kind='weekend' ORDER BY id DESC LIMIT 1")?.id||0,records:[...records.map(record),...hr.bootstrap(a).absences.map(r=>({id:'leave-'+r.request_id+'-'+r.date,employeeId:r.employee_id,date:r.date,status:'ON_LEAVE',clockIn:'',clockOut:'',mode:'LEAVE',verification:'APPROVED_LEAVE'}))],observedIp:ip,corrections:all(a.role==='EMPLOYEE'?'SELECT * FROM corrections WHERE employee_id=? ORDER BY created_at DESC':'SELECT * FROM corrections ORDER BY created_at DESC',...(a.role==='EMPLOYEE'?[a.id]:[])).map(r=>({...r,original:JSON.parse(r.original),proposed:JSON.parse(r.proposed)}))});
      }
    if(route==='/api/v1/settings/profile'&&method==='PUT'){
      superAdmin(a);
      const v=await body(req),name=String(v.name||'').trim().replace(/\s+/g,' '),phone=String(v.phone||'').trim();
      check(name.length>=2&&name.length<=100,'Enter a name between 2 and 100 characters.');
      check(!phone||/^[+0-9() .-]{5,25}$/.test(phone),'Check the phone number.');
      tx(()=>{
        const owner=get('SELECT version FROM employees WHERE id=?',a.id);
        check(owner.version===Number(v.version),'Profile changed. Refresh before saving.',409);
        run('UPDATE employees SET name=?,phone=?,version=version+1 WHERE id=?',name,phone,a.id);
        audit(a.id,'PROFILE_UPDATED',a.id,{});
      });
      reply(200,{success:true});return true;
    }
    if(route==='/api/v1/settings/company'&&method==='PUT'){
      superAdmin(a);
      const v=await body(req),name=String(v.name||'').trim(),phone=String(v.phone||'').trim(),address=String(v.address||'').trim(),reason=D.reason(v.reason);
      check(name.length>=2&&name.length<=100&&phone.length<=25&&address.length<=500,'Check the company details.');
      tx(()=>{
        check(get('SELECT version FROM local_company WHERE id=1').version===Number(v.version),'Company settings changed. Refresh before saving.',409);
        run('UPDATE local_company SET name=?,phone=?,address=?,version=version+1 WHERE id=1',name,phone,address);
        audit(a.id,'COMPANY_SETTINGS_CHANGED','company',{name,reason});
      });
      return reply(200,{success:true});
    }
    if(route==='/api/v1/profile/image'&&method==='POST'){
      superAdmin(a);
      const {kind,mime,base64}=await body(req),company=kind==='company';
      check((company||kind==='profile')&&typeof base64==='string','Choose a profile or company image.');
      const bytes=Buffer.from(base64,'base64');
      check(bytes.length<=200*1024,'Image must be up to 200 KB.');
      const valid=mime==='image/jpeg'&&bytes[0]===255&&bytes[1]===216 ||
        mime==='image/png'&&bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a' ||
        mime==='image/webp'&&bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP';
      check(valid,'Choose a valid JPG, PNG or WebP image.');
      tx(()=>{
        run('INSERT OR REPLACE INTO local_images(owner,image) VALUES(?,?)',company?'company':'profile:'+a.id,'data:'+mime+';base64,'+bytes.toString('base64'));
        audit(a.id,company?'COMPANY_IMAGE_CHANGED':'PROFILE_IMAGE_CHANGED',company?'company':a.id,{});
      });
      return reply(200,{success:true});
    }
    if(route==='/api/v1/settings/independent-reviewer'&&method==='PUT'){
      superAdmin(a);
      const v=await body(req),reviewerId=v.reviewerId||null,reason=D.reason(v.reason);
      check(reviewerId===null||typeof reviewerId==='string','Choose a valid HR reviewer.');
      tx(()=>{
        const owner=get('SELECT * FROM employees WHERE id=?',a.id);
        check(owner?.active&&owner.role==='SUPER_ADMIN','Only Super Admin can configure independent review.',403);
        check(owner.version===Number(v.version),'Your account changed. Refresh before saving.',409);
        if(reviewerId){
          const reviewer=get('SELECT * FROM employees WHERE id=?',reviewerId),account=get('SELECT must_change_password FROM accounts WHERE employee_id=?',reviewerId);
          check(reviewerId!==owner.id&&reviewer?.active&&reviewer.role==='HR_ADMIN'&&account&&!account.must_change_password,'Choose an active HR Admin who has completed first sign-in.',409);
        }
        run('UPDATE employees SET independent_reviewer_id=?,version=version+1 WHERE id=?',reviewerId,owner.id);
        audit(a.id,'INDEPENDENT_REVIEWER_CHANGED',owner.id,{previousReviewerId:owner.independent_reviewer_id,reviewerId,reason});
      });
      return reply(200,{success:true});
    }
    const access = route.match(/^\/api\/v1\/employees\/([^/]+)\/access$/);
    if (access && method === 'PUT') {
      superAdmin(a);
      const v = await body(req), reason = D.reason(v.reason), id = access[1];
      check(['OFFBOARD','REACTIVATE'].includes(v.action),'Choose an account action.');
      check(a.id!==id,'Use another Super Admin to change your account access.',403);
      tx(()=>{
        const actor = get('SELECT * FROM employees WHERE id=?',a.id), target = get('SELECT * FROM employees WHERE id=?',id);
        check(actor?.active&&actor.role==='SUPER_ADMIN','Only an active Super Admin can change account access.',403);
        check(target,'Employee account not found.',404);
        check(target.version===Number(v.version),'Employee details changed. Refresh before saving.',409);
        const reactivate=v.action==='REACTIVATE';
        check(Boolean(target.active)!==reactivate,'This account is already in the selected state.',409);
        const active=reactivate?1:0;
        run('UPDATE employees SET active=?,version=version+1 WHERE id=?',active,id);
        if(!active)run('UPDATE employees SET independent_reviewer_id=NULL,version=version+1 WHERE independent_reviewer_id=?',id);
        run('DELETE FROM sessions WHERE employee_id=?',id);
        run('UPDATE invitations SET used=1 WHERE employee_id=? AND used=0',id);
        audit(a.id,'EMPLOYEE_'+v.action,id,{reason,role:target.role,active:Boolean(active)});
      });
      return reply(200,{success:true});
    }
  const edit=route.match(/^\/api\/v1\/employees\/([^/]+)$/);
  if(edit&&method==='PUT'){
    const id=edit[1],v=await body(req),reason=D.reason(v.reason);
    tx(()=>{
      const actor=get('SELECT * FROM employees WHERE id=?',a.id),old=get('SELECT * FROM employees WHERE id=?',id);
      check(actor?.active&&D.canAdminister(actor.role,actor.id,old),'You cannot edit this employee profile.',403);
      check(old.version===Number(v.version),'Employee details changed. Refresh before saving.',409);
      const profile=D.employeeProfile(v,old);
      const lead=v.role===undefined?old.team_lead:v.role==='TEAM_LEAD'?1:0;
      if(profile.role==='TEAM_LEAD')profile.role='EMPLOYEE';
      check(old.role==='SUPER_ADMIN'?profile.role===old.role:['HR_ADMIN','EMPLOYEE'].includes(profile.role),'Use account access to change Super Admin privileges.');
      const emailChanged=profile.email!==old.email;
      check(actor.role==='SUPER_ADMIN'||profile.role===old.role&&!emailChanged,'Only Super Admin can change access roles or official email.',403);
      if(emailChanged){
        check(!(get('SELECT id FROM employees WHERE id<>? AND email=?',id,profile.email)),'This official email is already associated with another employee.',409);
        run('UPDATE invitations SET used=1 WHERE employee_id=? AND used=0',id);
        run('UPDATE accounts SET temp_expires=0 WHERE employee_id=? AND must_change_password=1',id);
        run("DELETE FROM onboarding_mail WHERE employee_id=? AND EXISTS (SELECT 1 FROM accounts WHERE employee_id=? AND must_change_password=1)",id,id);
      }
      if(emailChanged||profile.role!==old.role)run('DELETE FROM sessions WHERE employee_id=?',id);
      run('UPDATE employees SET name=?,designation=?,department=?,phone=?,monthly_gross=?,role=?,team_lead=?,shift=?,email=?,probation_until=?,notice_start=?,notice_end=?,version=version+1 WHERE id=?',
        profile.name,profile.designation,profile.department,profile.phone,profile.gross,profile.role,lead,profile.shift,profile.email,
        profile.probationUntil,profile.noticeStart,profile.noticeEnd,id);
      if(old.role==='HR_ADMIN'&&profile.role!=='HR_ADMIN')run('UPDATE employees SET independent_reviewer_id=NULL,version=version+1 WHERE independent_reviewer_id=?',id);
      audit(a.id,'EMPLOYEE_UPDATED',id,{name:profile.name,department:profile.department,role:lead?'TEAM_LEAD':profile.role,shift:profile.shift,emailChanged,reason});
    });
    return reply(200,{success:true});
  }
      const reviewReminder=route.match(/^\/api\/v1\/employees\/([^/]+)\/probation-review$/);
      if(reviewReminder&&method==='POST'){
        admin(a);
        const v=await body(req),id=reviewReminder[1];
        tx(()=>{
          const target=get('SELECT * FROM employees WHERE id=? AND active=1',id);
          mayManage(a,target);
          check(a.id!==id,'Another administrator must review your probation.',403);
          check(target.probation_until&&target.probation_until===v.until,'The probation date changed. Refresh and try again.',409);
          const saved=run('UPDATE employees SET probation_reviewed_until=? WHERE id=? AND probation_until=? AND (probation_reviewed_until IS NULL OR probation_reviewed_until<>?)',v.until,id,v.until,v.until);
          check(saved.changes===1,'The reminder changed. Refresh your dashboard.',409);
          audit(a.id,'PROBATION_REVIEWED',id,{until:v.until});
        });
        return reply(200,{success:true});
      }
      const onboardingView=route.match(/^\/api\/v1\/employees\/([^/]+)\/onboarding$/);
      if(onboardingView&&method==='GET'){
        admin(a);
        const id=onboardingView[1];
        mayManage(a,get('SELECT id,role FROM employees WHERE id=?',id));
        const row=get('SELECT record FROM employee_onboarding WHERE employee_id=?',id);
        if(row)audit(a.id,'ONBOARDING_VIEWED',id,{});
        return reply(200,{profile:row?JSON.parse(row.record):null});
      }
      if(route==='/api/v1/employees/onboard'&&method==='POST'){
        admin(a);
        const v=await body(req),p=v.profile===undefined?null:D.onboarding(v.profile),x=values(p||v);
        check(D.canAssignAccess(a.role,x.role),'Only Super Admin can assign HR Admin access.',403);
        const id='EMP-'+crypto.randomUUID();
        tx(()=>{
          check(!(get('SELECT id FROM employees WHERE email=? OR auth_login_email=?',x.email,x.email)),'This email already has an employee account.',409);
          if(p?.managerId)check(get('SELECT id FROM employees WHERE id=? AND active=1',p.managerId),'Choose an active reporting manager.');
          run('INSERT INTO employees(id,name,email,role,department,designation,shift,monthly_gross,phone,probation_until,team_lead) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
            id,x.name,x.email,x.role==='TEAM_LEAD'?'EMPLOYEE':x.role,x.department,x.designation,x.shift,x.gross,p?.phone||'',p?.probationUntil||null,x.role==='TEAM_LEAD'?1:0);
          if(p){
            check(!p.assetIds.length,'Inventory assignment requires cloud mode.');
            run('INSERT INTO employee_onboarding(employee_id,record,calendar_fields) VALUES(?,?,?)',id,JSON.stringify(p),JSON.stringify(calendarFields(p)));
          }
          audit(a.id,'EMPLOYEE_CREATED',id,{name:x.name,role:x.role});
        });
        const target=get('SELECT * FROM employees WHERE id=?',id);
        const emailDelivery=v.sendWelcome===false?{status:'DEFERRED',message:'Employee saved without sending sign-in details.'}:await issueWelcome(a,target);
        return reply(201,{employee:employee(target),emailDelivery});
      }
      const welcomeRoute=route.match(/^\/api\/v1\/employees\/([^/]+)\/welcome-email$/);
      if(welcomeRoute&&method==='POST'){admin(a);await body(req);const target=get('SELECT * FROM employees WHERE id=?',welcomeRoute[1]);mayManage(a,target);return reply(200,{emailDelivery:await issueWelcome(a,target)});}
      const inviteRoute=route.match(/^\/api\/v1\/employees\/([^/]+)\/invite$/);
      if(inviteRoute&&method==='POST'){
        admin(a);await body(req);const target=get('SELECT * FROM employees WHERE id=?',inviteRoute[1]);mayManage(a,target);check(target.active,'This employee is offboarded.',409);check(!get('SELECT employee_id FROM accounts WHERE employee_id=?',target.id),'This employee already activated their account.',409);const invitation=token();tx(()=>{run('UPDATE invitations SET used=1 WHERE employee_id=?',target.id);run('INSERT INTO invitations VALUES(?,?,?,0)',hash(invitation),target.id,now()+48*3600000);audit(a.id,'ACTIVATION_LINK_REISSUED',target.id,{});});return reply(201,{invitationToken:invitation});
      }
      if(route==='/api/v1/attendance/policy'&&method==='PUT'){
        superAdmin(a);const v=await body(req),p=P.policy(v),effective=D.isoDate(v.effective);check(effective&&effective.endsWith('-01')&&effective>=monthStart(),'Choose the first day of the current or a future month.');const note=D.reason(v.reason);tx(()=>{const latest=get("SELECT id FROM policies WHERE kind='late' ORDER BY id DESC LIMIT 1");check(Number(v.expectedVersion)===(latest?.id||0),'The policy changed. Reload before saving.',409);run("INSERT INTO policies(kind,effective,payload) VALUES('late',?,?)",effective,JSON.stringify(p));audit(a.id,'ATTENDANCE_POLICY_CHANGED','company',{...p,effective,reason:note});});return reply(200,{...p,effective,version:get("SELECT id FROM policies WHERE kind='late' ORDER BY id DESC LIMIT 1").id});
      }
      if(route==='/api/v1/attendance/office'&&method==='PUT'){
        superAdmin(a);const v=await body(req),o=P.office(v),note=D.reason(v.reason);check(o.requireGps||o.requireIp,'Enable GPS or office IP verification.');check(o.ips.every(x=>net.isIP(x)),'Enter valid IPv4 or IPv6 addresses, separated by commas.');tx(()=>{check(Number(v.expectedVersion)===office().version,'The office settings changed. Reload before saving.',409);run("INSERT INTO policies(kind,effective,payload) VALUES('office',?,?)",date(),JSON.stringify(o));audit(a.id,'OFFICE_VERIFICATION_CHANGED','company',{...o,reason:note});});return reply(200,office());
      }
      if(route==='/api/v1/attendance/clock-in-alert'&&method==='POST'){
        await body(req);
        return reply(200,{alert:a.role==='SUPER_ADMIN'?null:await notifications.alerts.schedule(a.id)});
      }
      if(route==='/api/v1/attendance/today'&&method==='GET')return reply(200,record(get('SELECT * FROM attendance WHERE employee_id=? AND check_out IS NULL ORDER BY date DESC LIMIT 1',a.id))||record(get('SELECT * FROM attendance WHERE employee_id=? AND date=?',a.id,date()))||{checkInAt:null,checkOutAt:null,status:hr.fullLeave(a.id,date())?'ON_LEAVE':'NOT_STARTED'});
      if(route==='/api/v1/attendance/clock-in'&&method==='POST'){
        const v=await body(req);check(['OFFICE','WFH'].includes(v.mode),'Choose WFO or WFH.');const verification=v.mode==='WFH'?'NOT_REQUIRED':P.verifyOffice(office(),v.position,ip,now());const result=tx(()=>{check(!hr.fullLeave(a.id,date()),'You are on approved full-day leave. Request cancellation before clocking in.',409);check(!get('SELECT id FROM attendance WHERE employee_id=? AND (date=? OR check_out IS NULL)',a.id,date()),'A shift is already recorded or still open. Request a correction if needed.',409);const id=crypto.randomUUID();run('INSERT INTO attendance(id,employee_id,date,check_in,mode,verification,shift) VALUES(?,?,?,?,?,?,?)',id,a.id,date(),new Date(now()).toISOString(),v.mode,verification,a.shift);audit(a.id,'CLOCK_IN',id,{mode:v.mode,verification});return record(get('SELECT * FROM attendance WHERE id=?',id));});return reply(201,result);
      }
      if(route==='/api/v1/attendance/break'&&method==='POST'){
        const v=await body(req);
        const result=tx(()=>{
          const r=get('SELECT * FROM attendance WHERE employee_id=? AND check_out IS NULL',a.id);
          check(r&&r.id===v.shiftId,'Refresh attendance to select your active shift.',409);
          const at=now(),breaks=JSON.parse(r.breaks),last=breaks.at(-1);
          check(at>=Date.parse(r.check_in)&&at-Date.parse(r.check_in)<=86400000,'This shift requires an attendance correction.',409);
          const active=last&&!last.end;
          check(v.count===breaks.length&&v.action===(active?'OUT':'IN'),'Break status changed. Refresh attendance.',409);
          const stamp=new Date(at).toISOString();
          if(active)last.end=stamp;
          else breaks.push({start:stamp,end:null});
          const changed=run('UPDATE attendance SET breaks=? WHERE id=? AND check_out IS NULL AND breaks=?',JSON.stringify(breaks),r.id,r.breaks);
          check(changed.changes===1,'Refresh attendance before recording a break.',409);
          audit(a.id,'BREAK_'+v.action,r.id,{number:breaks.length});
          return record(get('SELECT * FROM attendance WHERE id=?',r.id));
        });
        return reply(200,result);
      }
      if(route==='/api/v1/attendance/clock-out'&&method==='POST'){
        await body(req);const result=tx(()=>{const r=get('SELECT * FROM attendance WHERE employee_id=? AND check_out IS NULL',a.id);check(r,'There is no active shift to clock out.',409);check(now()-Date.parse(r.check_in)<=86400000,'This shift is older than 24 hours. Request an attendance correction.',409);const end=new Date(now()).toISOString(),breaks=JSON.parse(r.breaks),last=breaks.at(-1);
          if(last&&!last.end)last.end=end;
          const saved=run('UPDATE attendance SET check_out=?,breaks=?,version=version+1 WHERE id=? AND check_out IS NULL AND breaks=?',end,JSON.stringify(breaks),r.id,r.breaks);
          check(saved.changes===1,'Attendance changed. Refresh and try again.',409);audit(a.id,'CLOCK_OUT',r.id,{});return record(get('SELECT * FROM attendance WHERE id=?',r.id));});return reply(200,result);
      }
      if(route==='/api/v1/attendance/corrections'&&method==='POST'){
        const v=await body(req),p=D.correction(v,{now:now(),shift:a.shift}),reason=D.reason(v.reason),id=crypto.randomUUID();tx(()=>{check(!get("SELECT id FROM corrections WHERE employee_id=? AND date=? AND status='PENDING_REVIEW'",a.id,p.date),'A correction is already awaiting review for this day.',409);const r=get('SELECT * FROM attendance WHERE employee_id=? AND date=?',a.id,p.date),original=record(r)||{};run('INSERT INTO corrections(id,employee_id,date,record_version,original,proposed,reason,created_at) VALUES(?,?,?,?,?,?,?,?)',id,a.id,p.date,r?.version||0,JSON.stringify(original),JSON.stringify(p),reason,new Date(now()).toISOString());audit(a.id,'CORRECTION_REQUESTED',id,{date:p.date,reason});});return reply(201,{id,status:'PENDING_REVIEW'});
      }
      const decision=route.match(/^\/api\/v1\/attendance\/corrections\/([^/]+)\/decision$/);
      if(decision&&method==='POST'){
        admin(a);const v=await body(req),note=D.reason(v.note);check(['APPROVED','REJECTED'].includes(v.decision),'Approve or reject this request.');tx(()=>{const c=get('SELECT * FROM corrections WHERE id=?',decision[1]);check(c,'Correction not found.',404);const reviewer=get('SELECT * FROM employees WHERE id=?',a.id);check(reviewer?.active&&D.canReview(reviewer.role,a.id,get('SELECT * FROM employees WHERE id=?',c.employee_id)),'An independent eligible administrator must review this correction.',403);check(c.status==='PENDING_REVIEW'&&c.version===Number(v.version),'This request has already changed. Reload before deciding.',409);const r=get('SELECT * FROM attendance WHERE employee_id=? AND date=?',c.employee_id,c.date);if(v.decision==='APPROVED'){
          check(!hr.fullLeave(c.employee_id,c.date),'This date has approved full-day leave. Resolve the leave before correcting attendance.',409);
          check((r?.version||0)===c.record_version,'Attendance changed after this request. Ask the employee to resubmit.',409);const p=D.correction(JSON.parse(c.proposed),{now:now()}),person=get('SELECT * FROM employees WHERE id=?',c.employee_id),inside=p.checkInAt,outside=p.checkOutAt;check(!get('SELECT id FROM attendance WHERE employee_id=? AND check_out IS NULL AND date<>?',c.employee_id,c.date),'Resolve the other open shift first.',409);
          check(!get('SELECT id FROM attendance WHERE employee_id=? AND date<>? AND check_in<? AND check_out>?',c.employee_id,c.date,outside,inside),'The corrected shift overlaps another attendance record.',409);
          if(r)run("UPDATE attendance SET check_in=?,check_out=?,mode=?,verification='MANUALLY_CORRECTED',version=version+1 WHERE id=?",inside,outside,p.workMode,r.id);else run('INSERT INTO attendance(id,employee_id,date,check_in,check_out,mode,verification,shift) VALUES(?,?,?,?,?,?,?,?)',crypto.randomUUID(),c.employee_id,c.date,inside,outside,p.workMode,'MANUALLY_CORRECTED',person.shift);
        }run('UPDATE corrections SET status=?,decision_note=?,version=version+1 WHERE id=?',v.decision,note,c.id);audit(a.id,'CORRECTION_'+v.decision,c.id,{note});});return reply(200,{success:true});
      }
  if(route==='/api/v1/settings/weekends'&&method==='PUT'){
    superAdmin(a);
    const v=await body(req),effective=D.isoDate(v.effective),reason=D.reason(v.reason);
    check(effective&&effective.endsWith('-01')&&effective>=monthStart(),'Choose the first day of the current or a future month.');
    check(['ALL','ODD','EVEN','NONE'].includes(v.pattern),'Choose a valid Saturday schedule.');
    const rule={effective,pattern:v.pattern,fifth:['ODD','EVEN'].includes(v.pattern)&&v.fifth===true};
    tx(()=>{
      const old=get("SELECT * FROM policies WHERE kind='weekend' ORDER BY id DESC LIMIT 1");
      check(Number(old?.id||0)===Number(v.version),'Weekend settings changed. Refresh before saving.',409);
      const schedules=old?JSON.parse(old.payload):[{effective:'2000-01-01',pattern:'ALL',fifth:false}];
      const timeline=D.weekendTimeline([...schedules,rule]);
      run("INSERT INTO policies(kind,effective,payload) VALUES('weekend',?,?)",effective,JSON.stringify(timeline));
      audit(a.id,'WEEKEND_SCHEDULE_CHANGED','company',{...rule,reason});
    });
    return reply(200,{success:true});
  }
  if(route==='/api/v1/settings/holidays/import' && method==='POST'){
    check(a.role==='SUPER_ADMIN','Only Super Admin can import holidays.',403);
    const v=await body(req), reason=D.reason(v.reason);
    const count=tx(()=>{
      const changes=holidayChanges(v.rows,holidays(),date(),check,D.isoDate);
      for(const {date:day,name,old} of changes){
        const id=old?.id || crypto.randomUUID();
        if(old) run('UPDATE holidays SET name=?,version=version+1 WHERE id=?',name,id);
        else run('INSERT INTO holidays(id,date,name) VALUES(?,?,?)',id,day,name);
        audit(a.id,old?'HOLIDAY_UPDATED':'HOLIDAY_CREATED',id,{date:day,name,previousName:old?.name,reason,source:'Excel'});
      }
      return changes.length;
    });
    return reply(200,{success:true,count});
  }
  const holiday=route.match(/^\/api\/v1\/settings\/holidays(?:\/([^/]+))?$/);
  if(holiday&&(!holiday[1]&&method==='POST'||holiday[1]&&['PUT','DELETE'].includes(method))){
    check(['HR_ADMIN','SUPER_ADMIN'].includes(a.role),'Only administrators can manage holidays.',403);
    const v=await body(req),reason=D.reason(v.reason),id=holiday[1]||crypto.randomUUID();
    tx(()=>{
      const old=get('SELECT * FROM holidays WHERE id=?',id);
      if(holiday[1]){
        check(old,'Holiday not found.',404);
        check(old.version===Number(v.version),'Holiday changed. Refresh before saving.',409);
      }
      if(method==='DELETE'){
        run('DELETE FROM holidays WHERE id=?',id);
        audit(a.id,'HOLIDAY_REMOVED',id,{date:old.date,name:old.name,reason});
      }else{
        const day=D.isoDate(v.date),name=String(v.name||'').trim();
        check(name.length>=2&&name.length<=100,'Enter a holiday name with 2–100 characters.');
        check(day&&(method==='PUT'||day>=date()),'Choose a valid holiday date. New holidays must be today or later.');
        check(!(get('SELECT id FROM holidays WHERE date=? AND id<>?',day,id)),'A holiday is already saved on that date.',409);
        if(old)run('UPDATE holidays SET name=?,date=?,version=version+1 WHERE id=?',name,day,id);
        else run('INSERT INTO holidays(id,date,name) VALUES(?,?,?)',id,day,name);
        audit(a.id,old?'HOLIDAY_UPDATED':'HOLIDAY_CREATED',id,{date:day,name,reason,previousDate:old?.date});
      }
    });
    return reply(method==='POST'?201:200,{success:true});
  }
  if(route==='/api/v1/reports'&&method==='GET'){
    check(a.role!=='EMPLOYEE','Only administrators can view company reports.',403);
    const year=Number(url.searchParams.get('year')),month=Number(url.searchParams.get('month'));
    check(Number.isInteger(year)&&year>=2020&&year<=2100&&Number.isInteger(month)&&month>=1&&month<=12,'Choose a valid reporting month.');
    const prefix=String(year)+'-'+String(month).padStart(2,'0'),from=prefix+'-01',to=prefix+'-'+new Date(year,month,0).getDate();
    const staff=all('SELECT id,name,department,designation,role,active FROM employees ORDER BY name');
    const visible=staff.filter(p=>a.role==='SUPER_ADMIN'||p.id===a.id||D.canAdminister(a.role,a.id,p));
    const ids=new Set(visible.map(p=>p.id));
    const punches=(all('SELECT employee_id,date,check_in,check_out,mode FROM attendance WHERE date LIKE ?',prefix+'%'))
      .filter(r=>ids.has(r.employee_id)).map(r=>({...r,status:r.check_out?'COMPLETED':'MISSING_CLOCK_OUT'}));
    const absences=(all('SELECT employee_id,date FROM leave_absence WHERE date LIKE ?',prefix+'%'))
      .filter(r=>ids.has(r.employee_id)).map(r=>({...r,status:'ON_LEAVE',check_in:null,check_out:null,mode:'LEAVE'}));
    const leave=(all('SELECT id,employee_id,start_date,end_date,day_type,dates,status,policy_snapshot FROM leave_requests WHERE start_date<=? AND end_date>=?',to,from))
      .filter(r=>ids.has(r.employee_id)).map(r=>{
        const dates=JSON.parse(r.dates).filter(day=>day.startsWith(prefix));
        return {id:r.id,employee_id:r.employee_id,leaveType:JSON.parse(r.policy_snapshot).name,start_date:r.start_date,end_date:r.end_date,
          days:dates.length*(r.day_type==='FULL'?1:0.5),status:r.status};
      }).filter(r=>r.days>0);
    const salary=(all("SELECT employee_id,snapshot FROM salary_slips WHERE year=? AND month=? AND status='FINALIZED'",year,month))
      .filter(r=>ids.has(r.employee_id)).map(r=>({employeeId:r.employee_id,...JSON.parse(r.snapshot)}));
    const attendance=[...punches,...absences].sort((x,y)=>y.date.localeCompare(x.date)||x.employee_id.localeCompare(y.employee_id));
    const historical=new Set([...attendance,...leave].map(r=>r.employee_id).concat(salary.map(r=>r.employeeId)));
    return reply(200,{year,month,employees:visible.filter(p=>p.active||historical.has(p.id)),attendance,leave,salary});
  }
      if(route==='/api/v1/payroll/attendance-preview'&&method==='GET'){
        admin(a);const month=Number(url.searchParams.get('month')),year=Number(url.searchParams.get('year'));check(Number.isInteger(month)&&month>=1&&month<=12&&Number.isInteger(year)&&year>=2020&&year<=2100,'Choose a valid payroll month and year.');const p=policyAt(`${year}-${String(month).padStart(2,'0')}-01`),records=all('SELECT * FROM attendance').map(record);for(const c of all("SELECT employee_id,date FROM corrections WHERE status='PENDING_REVIEW'"))records.filter(r=>r.employeeId===c.employee_id&&r.date===c.date).forEach(r=>r.correctionStatus='PENDING_REVIEW');const schedules=weekend(),leaves=hr.bootstrap(a).requests.filter(r=>['APPROVED','CANCELLATION_REQUESTED'].includes(r.status));return reply(200,{month,year,policy:p,status:'DRAFT_PREVIEW',items:all('SELECT * FROM employees WHERE active=1').map(x=>{const r=P.monthly({employeeId:x.id,records,month,year,shift:x.shift,policy:p,excludedDates:leaves.filter(r=>r.employee_id===x.id).flatMap(r=>r.dates),isOff:day=>D.weekOff(day,schedules)||holidays().some(h=>h.date===day),now:now()}),days=new Date(year,month,0).getDate();return {employeeId:x.id,name:x.name,monthlyGross:x.monthly_gross,...r,lateDeduction:Math.round(x.monthly_gross*r.deductionDays/days)};})});
      }
      error(503,'This module is not connected to the local backend yet. No changes were saved.');
    }catch(err){reply(err.status||400,{success:false,message:err.status||!/SQLITE|constraint|database/i.test(err.message)?err.message:'The record could not be saved. Check for duplicate information.'});}
  }
  return {handle,startJobs:()=>notifications.start(),close:()=>{notifications.close();db.close();}};
}
module.exports={createBackend};
