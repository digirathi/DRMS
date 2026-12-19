import {Buffer} from 'node:buffer';
import crypto from 'node:crypto';
import {holidayChanges} from './holiday-import.mjs';
import D from './domain.mjs';
import P from './attendance-policy.mjs';
export function createExtensions({db,now,check,tx,audit,person,nativeAuth}){
 const get=(s,...v)=>db.prepare(s).get(...v),all=(s,...v)=>db.prepare(s).all(...v),run=(s,...v)=>db.prepare(s).run(...v),today=()=>P.companyDate(now());
 const sa=a=>check(a.role==='SUPER_ADMIN','Only Super Admin can change this company setting.',403);
 const manage=async(a,id)=>check(D.canAdminister(a.role,a.id,await person(id)),'Only Super Admin can manage administrator records. You cannot change your own protected record.',403);
 const canTicket=async(a,t)=>t.requester_id===a.id||D.canAdminister(a.role,a.id,await person(t.requester_id));
 const required=(value,label,min=2,max=100)=>{const s=String(value||'').trim();check(s.length>=min&&s.length<=max,`Enter ${label} with ${min}–${max} characters.`);return s;};
 async function bootstrap(a){const staff=await all('SELECT id,name,designation,department,phone,avatar_path,role FROM employees WHERE active=1 ORDER BY name'),company=await get('SELECT * FROM company_settings WHERE id=1');const directory=await Promise.all(staff.map(async p=>({id:p.id,name:p.name,designation:p.designation,department:p.department,phone:p.phone,avatar:await nativeAuth.signedImage('employee-avatars',p.avatar_path)})));company.logo=await nativeAuth.signedImage('company-branding',company.logo_path);const tickets=[];for(const t of await all('SELECT * FROM tickets ORDER BY updated_at DESC'))if(await canTicket(a,t))tickets.push(t);const bankRequests=[];for(const b of await all('SELECT id,employee_id,masked,status,reason,decision_note,version,created_at FROM bank_requests ORDER BY created_at DESC'))if(b.employee_id===a.id||(b.status==='PENDING'?D.canReview(a.role,a.id,await person(b.employee_id)):D.canAdminister(a.role,a.id,await person(b.employee_id))))bankRequests.push(b);return {directory,company,weekendVersion:(await get("SELECT id FROM policies WHERE kind='weekend' ORDER BY id DESC LIMIT 1"))?.id||0,holidays:await all('SELECT * FROM holidays ORDER BY date'),assets:await all(a.role==='EMPLOYEE'?'SELECT * FROM assets WHERE employee_id=? ORDER BY name':'SELECT * FROM assets ORDER BY name',...(a.role==='EMPLOYEE'?[a.id]:[])),tickets,bankRequests,bank:await get('SELECT masked,version,updated_at FROM bank_accounts WHERE employee_id=?',a.id)||null,structures:a.role==='SUPER_ADMIN'?await all('SELECT * FROM salary_structures ORDER BY name'):await all('SELECT s.* FROM salary_structures s JOIN employees e ON e.structure_id=s.id WHERE e.id=?',a.id),ownStructure:await get('SELECT s.* FROM salary_structures s JOIN employees e ON e.structure_id=s.id WHERE e.id=?',a.id)||null};}
 async function handle({route,method,url,a,body,reply}){
  if(route==='/api/v1/settings/company'&&method==='PUT'){sa(a);const v=await body(),name=required(v.name,'company name'),phone=String(v.phone||'').trim().slice(0,25),address=String(v.address||'').trim().slice(0,500),reason=D.reason(v.reason);await tx(async()=>{const old=await get('SELECT * FROM company_settings WHERE id=1');check(old.version===Number(v.version),'Company settings changed. Refresh before saving.',409);await run('UPDATE company_settings SET name=?,phone=?,address=?,version=version+1 WHERE id=1',name,phone,address);await audit(a.id,'COMPANY_SETTINGS_CHANGED','company',{name,reason});});reply(200,{success:true,message:'Company settings saved.'});return true;}
  if(route==='/api/v1/settings/weekends'&&method==='PUT'){
    sa(a);
    const v=await body(),effective=D.isoDate(v.effective),reason=D.reason(v.reason);
    check(effective&&effective.endsWith('-01')&&effective>=(today().slice(0,7)+'-01'),'Choose the first day of the current or a future month.');
    check(['ALL','ODD','EVEN','NONE'].includes(v.pattern),'Choose a valid Saturday schedule.');
    const rule={effective,pattern:v.pattern,fifth:['ODD','EVEN'].includes(v.pattern)&&v.fifth===true};
    await tx(async()=>{
      const old=await get("SELECT * FROM policies WHERE kind='weekend' ORDER BY id DESC LIMIT 1");
      check(Number(old?.id||0)===Number(v.version),'Weekend settings changed. Refresh before saving.',409);
      const schedules=old?JSON.parse(old.payload):[{effective:'2000-01-01',pattern:'ALL',fifth:false}];
      const timeline=D.weekendTimeline([...schedules,rule]);
      await run("INSERT INTO policies(kind,effective,payload) VALUES('weekend',?,?)",effective,JSON.stringify(timeline));
      await audit(a.id,'WEEKEND_SCHEDULE_CHANGED','company',{...rule,reason});
    });
    reply(200,{success:true});return true;
  }
  if(route==='/api/v1/settings/holidays/import' && method==='POST'){
    sa(a);
    const v=await body(), reason=D.reason(v.reason);
    const count=await tx(async()=>{
      const changes=holidayChanges(v.rows,await all('SELECT * FROM holidays'),today(),check,D.isoDate);
      for(const {date,name,old} of changes){
        const id=old?.id || crypto.randomUUID();
        if(old) await run('UPDATE holidays SET name=?,version=version+1 WHERE id=?',name,id);
        else await run('INSERT INTO holidays(id,date,name) VALUES(?,?,?)',id,date,name);
        await audit(a.id,old?'HOLIDAY_UPDATED':'HOLIDAY_CREATED',id,{date,name,previousName:old?.name,reason,source:'Excel'});
      }
      return changes.length;
    });
    reply(200,{success:true,count});
    return true;
  }
  const holiday=route.match(/^\/api\/v1\/settings\/holidays(?:\/([^/]+))?$/);
  if(holiday&&(!holiday[1]&&method==='POST'||holiday[1]&&['PUT','DELETE'].includes(method))){
    check(['HR_ADMIN','SUPER_ADMIN'].includes(a.role),'Only administrators can manage holidays.',403);
    const v=await body(),reason=D.reason(v.reason),id=holiday[1]||crypto.randomUUID();
    await tx(async()=>{
      const old=await get('SELECT * FROM holidays WHERE id=?',id);
      if(holiday[1]){
        check(old,'Holiday not found.',404);
        check(old.version===Number(v.version),'Holiday changed. Refresh before saving.',409);
      }
      if(method==='DELETE'){
        await run('DELETE FROM holidays WHERE id=?',id);
        await audit(a.id,'HOLIDAY_REMOVED',id,{date:old.date,name:old.name,reason});
      }else{
        const day=D.isoDate(v.date),name=required(v.name,'holiday name');
        check(day&&(method==='PUT'||day>=today()),'Choose a valid holiday date. New holidays must be today or later.');
        check(!(await get('SELECT id FROM holidays WHERE date=? AND id<>?',day,id)),'A holiday is already saved on that date.',409);
        if(old)await run('UPDATE holidays SET name=?,date=?,version=version+1 WHERE id=?',name,day,id);
        else await run('INSERT INTO holidays(id,date,name) VALUES(?,?,?)',id,day,name);
        await audit(a.id,old?'HOLIDAY_UPDATED':'HOLIDAY_CREATED',id,{date:day,name,reason,previousDate:old?.date});
      }
    });
    reply(method==='POST'?201:200,{success:true});
    return true;
  }
  if(route==='/api/v1/profile/image'&&method==='POST'){const v=await body(),company=v.kind==='company';if(company)sa(a);const mime=String(v.mime||''),encoded=String(v.base64||'');check(['image/jpeg','image/png','image/webp'].includes(mime)&&encoded.length>0&&encoded.length<=273068,'Use a JPG, PNG or WebP image up to 200 KB.');const bytes=Buffer.from(encoded,'base64');check(bytes.length>0&&bytes.length<=200*1024,'Image must be up to 200 KB.');const valid=mime==='image/jpeg'?bytes[0]===255&&bytes[1]===216:mime==='image/png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP';check(valid,'The image content does not match its file type.');const bucket=company?'company-branding':'employee-avatars',path=(company?'company':a.id)+'/'+crypto.randomUUID()+'.'+mime.split('/')[1];await nativeAuth.uploadImage(bucket,path,bytes,mime);await tx(async()=>{if(company)await run('UPDATE company_settings SET logo_path=?,version=version+1 WHERE id=1',path);else await run('UPDATE employees SET avatar_path=?,version=version+1 WHERE id=?',path,a.id);await audit(a.id,company?'COMPANY_IMAGE_CHANGED':'PROFILE_IMAGE_CHANGED',company?'company':a.id,{});});reply(200,{success:true});return true;}
    if(route==='/api/v1/settings/profile'&&method==='PUT'){
      sa(a);
      const v=await body(),name=String(v.name||'').trim().replace(/\s+/g,' '),phone=String(v.phone||'').trim();
      check(name.length>=2&&name.length<=100,'Enter a name between 2 and 100 characters.');
      check(!phone||/^[+0-9() .-]{5,25}$/.test(phone),'Check the phone number.');
      await tx(async()=>{
        const owner=await get('SELECT version FROM employees WHERE id=?',a.id);
        check(owner.version===Number(v.version),'Profile changed. Refresh before saving.',409);
        await run('UPDATE employees SET name=?,phone=?,version=version+1 WHERE id=?',name,phone,a.id);
        await audit(a.id,'PROFILE_UPDATED',a.id,{});
      });
      reply(200,{success:true});return true;
    }
    if(route==='/api/v1/settings/independent-reviewer'&&method==='PUT'){
      sa(a);
      const v=await body(),reviewerId=v.reviewerId||null,reason=D.reason(v.reason);
      check(reviewerId===null||typeof reviewerId==='string','Choose a valid HR reviewer.');
      await tx(async()=>{
        const owner=await person(a.id);
        check(owner?.active&&owner.role==='SUPER_ADMIN','Only Super Admin can configure independent review.',403);
        check(owner.version===Number(v.version),'Your account changed. Refresh before saving.',409);
        if(reviewerId){
          const reviewer=await person(reviewerId),account=await get('SELECT must_change_password FROM accounts WHERE employee_id=?',reviewerId);
          check(reviewerId!==owner.id&&reviewer?.active&&reviewer.role==='HR_ADMIN'&&account&&!account.must_change_password,'Choose an active HR Admin who has completed first sign-in.',409);
        }
        await run('UPDATE employees SET independent_reviewer_id=?,version=version+1 WHERE id=?',reviewerId,owner.id);
        await audit(a.id,'INDEPENDENT_REVIEWER_CHANGED',owner.id,{previousReviewerId:owner.independent_reviewer_id,reviewerId,reason});
      });
      reply(200,{success:true});
      return true;
    }
    const access = route.match(/^\/api\/v1\/employees\/([^/]+)\/access$/);
    if (access && method === 'PUT') {
      sa(a);
      const v = await body(), reason = D.reason(v.reason), id = access[1];
      check(['OFFBOARD','REACTIVATE'].includes(v.action),'Choose an account action.');
      check(a.id!==id,'Use another Super Admin to change your account access.',403);
      await tx(async()=>{
        const actor = await person(a.id), target = await person(id);
        check(actor?.active&&actor.role==='SUPER_ADMIN','Only an active Super Admin can change account access.',403);
        check(target,'Employee account not found.',404);
        check(target.version===Number(v.version),'Employee details changed. Refresh before saving.',409);
        const reactivate=v.action==='REACTIVATE';
        check(Boolean(target.active)!==reactivate,'This account is already in the selected state.',409);
        const active=reactivate?1:0;
        await run('UPDATE employees SET active=?,version=version+1 WHERE id=?',active,id);
        if(!active)await run('UPDATE employees SET independent_reviewer_id=NULL,version=version+1 WHERE independent_reviewer_id=?',id);
        await run('UPDATE accounts SET credential_version=credential_version+1 WHERE employee_id=?',id);
        await run('DELETE FROM sessions WHERE employee_id=?',id);
        await run('UPDATE invitations SET used=1 WHERE employee_id=? AND used=0',id);
        await run('UPDATE password_resets SET used=1 WHERE employee_id=? AND used=0',id);
        await audit(a.id,'EMPLOYEE_'+v.action,id,{reason,role:target.role,active:Boolean(active)});
      });
      reply(200,{success:true});
      return true;
    }
  const edit=route.match(/^\/api\/v1\/employees\/([^/]+)$/);
  if(edit&&method==='PUT'){
    const id=edit[1],v=await body(),reason=D.reason(v.reason);
    await tx(async()=>{
      const actor=await person(a.id),old=await person(id);
      check(actor?.active&&D.canAdminister(actor.role,actor.id,old),'You cannot edit this employee profile.',403);
      check(old.version===Number(v.version),'Employee details changed. Refresh before saving.',409);
      const profile=D.employeeProfile(v,old);
      const lead=v.role===undefined?old.team_lead:v.role==='TEAM_LEAD'?1:0;
      if(profile.role==='TEAM_LEAD')profile.role='EMPLOYEE';
      check(old.role==='SUPER_ADMIN'?profile.role===old.role:['HR_ADMIN','EMPLOYEE'].includes(profile.role),'Use account access to change Super Admin privileges.');
      const emailChanged=profile.email!==old.email;
      check(actor.role==='SUPER_ADMIN'||profile.role===old.role&&!emailChanged,'Only Super Admin can change access roles or official email.',403);
      if(emailChanged){
        check(!(await get('SELECT id FROM employees WHERE id<>? AND (email=? OR auth_login_email=?)',id,profile.email,profile.email)),'This official email is already associated with another employee.',409);
        await run('UPDATE password_resets SET used=1 WHERE employee_id=? AND used=0',id);
        await run('UPDATE invitations SET used=1 WHERE employee_id=? AND used=0',id);
        await run('UPDATE accounts SET temp_expires=0 WHERE employee_id=? AND must_change_password=1',id);
        await run("DELETE FROM onboarding_mail WHERE employee_id=? AND EXISTS (SELECT 1 FROM accounts WHERE employee_id=? AND must_change_password=1)",id,id);
      }
      if(emailChanged||profile.role!==old.role){
        await run('UPDATE accounts SET credential_version=credential_version+1 WHERE employee_id=?',id);
        await run('DELETE FROM sessions WHERE employee_id=?',id);
      }
      await run('UPDATE employees SET name=?,designation=?,department=?,phone=?,monthly_gross=?,role=?,team_lead=?,shift=?,email=?,auth_login_email=?,probation_until=?,notice_start=?,notice_end=?,version=version+1 WHERE id=?',
        profile.name,profile.designation,profile.department,profile.phone,profile.gross,profile.role,lead,profile.shift,profile.email,
        old.auth_login_email||(emailChanged&&old.auth_user_id?old.email:null),profile.probationUntil,profile.noticeStart,profile.noticeEnd,id);
      if(old.role==='HR_ADMIN'&&profile.role!=='HR_ADMIN')await run('UPDATE employees SET independent_reviewer_id=NULL,version=version+1 WHERE independent_reviewer_id=?',id);
      await audit(a.id,'EMPLOYEE_UPDATED',id,{name:profile.name,department:profile.department,role:lead?'TEAM_LEAD':profile.role,shift:profile.shift,emailChanged,reason});
    });
    reply(200,{success:true});
    return true;
  }
  if(route==='/api/v1/payroll/structures'&&method==='POST'){sa(a);const v=await body(),s=D.structure(v),reason=D.reason(v.reason),id=v.id||crypto.randomUUID();await tx(async()=>{const old=await get('SELECT * FROM salary_structures WHERE id=?',id);check((old?.version||0)===Number(v.version||0),'Salary structure changed. Refresh before saving.',409);await run('INSERT INTO salary_structures(id,name,basic_pct,hra_pct,special_pct,description) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,basic_pct=excluded.basic_pct,hra_pct=excluded.hra_pct,special_pct=excluded.special_pct,description=excluded.description,version=salary_structures.version+1',id,s.name,s.basicPct,s.hraPct,s.specialPct,s.description);await audit(a.id,'SALARY_STRUCTURE_SAVED',id,{...s,reason});});reply(201,{success:true,id});return true;}
  if(route==='/api/v1/payroll/structure-assignment'&&method==='POST'){sa(a);const v=await body(),reason=D.reason(v.reason);await tx(async()=>{const target=await person(v.employeeId);check(target?.active,'Choose an active employee.');check(target.version===Number(v.version),'Employee compensation changed. Refresh first.',409);check(await get('SELECT id FROM salary_structures WHERE id=?',v.structureId),'Choose a saved salary structure.');await run('UPDATE employees SET structure_id=?,version=version+1 WHERE id=?',v.structureId,v.employeeId);await audit(a.id,'SALARY_STRUCTURE_ASSIGNED',v.employeeId,{structureId:v.structureId,reason});});reply(200,{success:true});return true;}
  if(route==='/api/v1/payroll/bank'&&method==='GET'){const bank=await get('SELECT * FROM bank_accounts WHERE employee_id=?',a.id);reply(200,bank?{...nativeAuth.unseal(bank.encrypted_details),masked:bank.masked}:null);return true;}
  if(route==='/api/v1/payroll/bank-request'&&method==='POST'){const v=await body(),holder=required(v.holder,'account holder'),bankName=required(v.bankName,'bank name'),number=String(v.accountNumber||'').replaceAll(' ',''),ifsc=String(v.ifsc||'').trim().toUpperCase(),reason=D.reason(v.reason);check(/^\d{9,18}$/.test(number)&&v.confirmAccountNumber?.replaceAll(' ','')===number,'Enter matching account numbers with 9–18 digits.');check(/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc),'Enter a valid IFSC code.');await tx(async()=>{check(!await get("SELECT id FROM bank_requests WHERE employee_id=? AND status='PENDING'",a.id),'A bank account change is already pending review.',409);const id=crypto.randomUUID(),masked='•••• '+number.slice(-4);await run('INSERT INTO bank_requests(id,employee_id,encrypted_details,masked,reason,created_at) VALUES(?,?,?,?,?,?)',id,a.id,nativeAuth.seal({holder,bankName,accountNumber:number,ifsc}),masked,reason,new Date(now()).toISOString());await audit(a.id,'BANK_CHANGE_REQUESTED',id,{employeeId:a.id});});reply(201,{success:true});return true;}
  const bankView=route.match(/^\/api\/v1\/payroll\/bank-requests\/([^/]+)$/);if(bankView&&method==='GET'){const r=await get('SELECT * FROM bank_requests WHERE id=?',bankView[1]);check(r,'Bank change not found.',404);if(r.employee_id!==a.id){const target=await person(r.employee_id);check(r.status==='PENDING'?D.canReview(a.role,a.id,target):D.canAdminister(a.role,a.id,target),'You cannot access this bank change.',403);}reply(200,{id:r.id,employee_id:r.employee_id,status:r.status,version:r.version,reason:r.reason,...nativeAuth.unseal(r.encrypted_details)});return true;}
  const bankDecision=route.match(/^\/api\/v1\/payroll\/bank-requests\/([^/]+)\/decision$/);if(bankDecision&&method==='POST'){const v=await body(),reason=D.reason(v.reason);check(['APPROVED','REJECTED'].includes(v.decision),'Choose approve or reject.');await tx(async()=>{const r=await get('SELECT * FROM bank_requests WHERE id=?',bankDecision[1]);check(r,'Bank change not found.',404);const reviewer=await person(a.id);check(reviewer?.active&&D.canReview(reviewer.role,a.id,await person(r.employee_id)),'An independent eligible administrator must review this bank change.',403);check(r.status==='PENDING'&&r.version===Number(v.version),'This bank change was already reviewed.',409);if(v.decision==='APPROVED')await run('INSERT INTO bank_accounts(employee_id,encrypted_details,masked,updated_at) VALUES(?,?,?,?) ON CONFLICT(employee_id) DO UPDATE SET encrypted_details=excluded.encrypted_details,masked=excluded.masked,updated_at=excluded.updated_at,version=bank_accounts.version+1',r.employee_id,r.encrypted_details,r.masked,new Date(now()).toISOString());await run('UPDATE bank_requests SET status=?,decision_note=?,version=version+1 WHERE id=?',v.decision,reason,r.id);await audit(a.id,'BANK_CHANGE_'+v.decision,r.id,{employeeId:r.employee_id,reason});});reply(200,{success:true});return true;}
  if(route==='/api/v1/assets'&&method==='POST'){check(a.role!=='EMPLOYEE','Only administrators can register company assets.',403);const v=await body(),name=required(v.name,'asset name',3),serial=required(v.serial,'serial number',3),purchased=D.isoDate(v.purchased),reason=D.reason(v.reason);check(purchased&&purchased<=today(),'Choose a valid purchase date.');check(['Laptop','Monitor','Phone','Accessory','Other'].includes(v.category),'Choose an asset category.');await tx(async()=>{const id=crypto.randomUUID();await run('INSERT INTO assets(id,name,serial,category,purchased,history) VALUES(?,?,?,?,?,?)',id,name,serial,v.category,purchased,JSON.stringify([{action:'Registered',by:a.name,at:new Date(now()).toISOString(),note:reason}]));await audit(a.id,'ASSET_REGISTERED',id,{serial,reason});});reply(201,{success:true});return true;}
  const assetAction=route.match(/^\/api\/v1\/assets\/([^/]+)\/action$/);if(assetAction&&method==='POST'){check(a.role!=='EMPLOYEE','Only administrators can manage assets.',403);const v=await body();await tx(async()=>{const r=await get('SELECT * FROM assets WHERE id=?',assetAction[1]);check(r,'Asset not found.',404);check(r.version===Number(v.version),'This asset changed. Refresh before saving.',409);if(r.employee_id)await manage(a,r.employee_id);if(v.action==='assign'){check((await person(v.employeeId))?.active,'Choose an active employee.');await manage(a,v.employeeId);}const item={...r,employeeId:r.employee_id},result=D.assetTransition(item,v.action,v),history=JSON.parse(r.history);history.unshift({action:v.action,by:a.name,at:new Date(now()).toISOString(),note:result.note});await run('UPDATE assets SET status=?,employee_id=?,history=?,version=version+1 WHERE id=?',item.status,item.employeeId||null,JSON.stringify(history),r.id);await audit(a.id,'ASSET_'+v.action.toUpperCase(),r.id,{employeeId:item.employeeId||null,reason:result.note});});reply(200,{success:true});return true;}
  if(route==='/api/v1/tickets'&&method==='POST'){const v=await body(),title=required(v.title,'ticket title',4,120),description=required(v.description,'description',10,2000);check(['IT','Payroll','HR','Facilities','Other'].includes(v.category)&&['Low','Normal','High','Urgent'].includes(v.priority),'Choose a valid category and priority.');await tx(async()=>{const id=crypto.randomUUID(),at=new Date(now()).toISOString();await run('INSERT INTO tickets(id,requester_id,title,description,category,priority,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',id,a.id,title,description,v.category,v.priority,at,at);await audit(a.id,'TICKET_CREATED',id,{category:v.category});});reply(201,{success:true});return true;}
  const ticket=route.match(/^\/api\/v1\/tickets\/([^/]+)$/);if(ticket&&method==='GET'){const r=await get('SELECT * FROM tickets WHERE id=?',ticket[1]);check(r,'Ticket not found.',404);check(await canTicket(a,r),'You cannot access this ticket.',403);const reviewer=D.canAdminister(a.role,a.id,await person(r.requester_id)),comments=await all('SELECT * FROM ticket_comments WHERE ticket_id=? ORDER BY created_at',r.id);reply(200,{...r,comments:comments.filter(c=>!c.internal||reviewer)});return true;}
  const ticketAction=route.match(/^\/api\/v1\/tickets\/([^/]+)\/(update|comment)$/);if(ticketAction&&method==='POST'){const v=await body();await tx(async()=>{const r=await get('SELECT * FROM tickets WHERE id=?',ticketAction[1]);check(r,'Ticket not found.',404);check(await canTicket(a,r),'You cannot access this ticket.',403);const reviewer=D.canAdminister(a.role,a.id,await person(r.requester_id));if(ticketAction[2]==='comment'){const text=required(v.comment,'comment',2,2000);check(!v.internal||reviewer,'Internal comments require a permitted administrator.',403);check(r.status!=='Closed','Reopen the ticket before commenting.',409);await run('INSERT INTO ticket_comments VALUES(?,?,?,?,?,?)',crypto.randomUUID(),r.id,a.id,text,v.internal?1:0,new Date(now()).toISOString());}else{check(reviewer,'Only an eligible administrator can change this ticket.',403);check(r.version===Number(v.version),'This ticket changed. Refresh before saving.',409);let assignee=v.assigneeId||r.assignee_id;if(assignee){const p=await person(assignee);check(p?.active&&p.role!=='EMPLOYEE','Assign an active HR Admin or Super Admin.');}const changed={...r,assigneeId:assignee};if(v.status!==r.status)D.ticketTransition(changed,v.status,v.reason);else D.reason(v.reason);await run('UPDATE tickets SET status=?,assignee_id=?,resolution=?,version=version+1,updated_at=? WHERE id=?',changed.status,assignee||null,changed.resolution,new Date(now()).toISOString(),r.id);}await audit(a.id,'TICKET_UPDATED',r.id,{action:ticketAction[2]});});reply(200,{success:true});return true;}
  if(route==='/api/v1/payroll/payout-export'&&method==='POST'){
    sa(a);
    const v=await body(),year=Number(v.year),month=Number(v.month);
    check(Number.isInteger(year)&&year>=2020&&year<=2100&&Number.isInteger(month)&&month>=1&&month<=12,'Choose a valid payroll cycle.');
    const result=await tx(async()=>{
      const actor=await person(a.id);
      check(actor?.active&&actor.role==='SUPER_ADMIN','Only Super Admin can export payroll payout details.',403);
      const rows=await all("SELECT s.id,s.employee_id,s.snapshot,b.encrypted_details,b.version AS bank_version FROM salary_slips s LEFT JOIN bank_accounts b ON b.employee_id=s.employee_id WHERE s.year=? AND s.month=? AND s.status='FINALIZED' ORDER BY s.employee_id",year,month);
      const payable=rows.map(row=>({...row,snapshot:JSON.parse(row.snapshot)})).filter(row=>row.snapshot.net>0);
      const ready=payable.filter(row=>row.encrypted_details),missing=payable.filter(row=>!row.encrypted_details).map(row=>({id:row.employee_id,name:row.snapshot.employeeName}));
      const total=Math.round(ready.reduce((sum,row)=>sum+row.snapshot.net,0)*100)/100;
      const fingerprint=crypto.createHash('sha256').update(JSON.stringify(payable.map(row=>[row.id,row.bank_version]))).digest('hex');
      if(v.preview===true)return {fingerprint,count:ready.length,total,missing};
      check(v.fingerprint===fingerprint,'Payroll or approved bank accounts changed. Preview the export again.',409);
      check(ready.length>0,'There are no payable finalized slips with an approved bank account.');
      await audit(a.id,'PAYROLL_PAYOUT_EXPORTED',String(year)+'-'+String(month).padStart(2,'0'),{count:ready.length,total,omitted:missing.length});
      return {rows:ready.map(row=>{
        const bank=nativeAuth.unseal(row.encrypted_details);
        return [row.employee_id,row.snapshot.employeeName,bank.holder,bank.bankName,bank.accountNumber,bank.ifsc,row.snapshot.net.toFixed(2)];
      })};
    });
    reply(200,result);
    return true;
  }
  if(route==='/api/v1/reports'&&method==='GET'){
    check(a.role!=='EMPLOYEE','Only administrators can view company reports.',403);
    const year=Number(url.searchParams.get('year')),month=Number(url.searchParams.get('month'));
    check(Number.isInteger(year)&&year>=2020&&year<=2100&&Number.isInteger(month)&&month>=1&&month<=12,'Choose a valid reporting month.');
    const prefix=String(year)+'-'+String(month).padStart(2,'0'),from=prefix+'-01',to=prefix+'-'+new Date(year,month,0).getDate();
    const staff=await all('SELECT id,name,department,designation,role,active FROM employees ORDER BY name');
    const visible=staff.filter(p=>a.role==='SUPER_ADMIN'||p.id===a.id||D.canAdminister(a.role,a.id,p));
    const ids=new Set(visible.map(p=>p.id));
    const punches=(await all('SELECT employee_id,date,check_in,check_out,mode FROM attendance WHERE date LIKE ?',prefix+'%'))
      .filter(r=>ids.has(r.employee_id)).map(r=>({...r,status:r.check_out?'COMPLETED':'MISSING_CLOCK_OUT'}));
    const absences=(await all('SELECT employee_id,date FROM leave_absence WHERE date LIKE ?',prefix+'%'))
      .filter(r=>ids.has(r.employee_id)).map(r=>({...r,status:'ON_LEAVE',check_in:null,check_out:null,mode:'LEAVE'}));
    const leave=(await all('SELECT id,employee_id,start_date,end_date,day_type,dates,status,policy_snapshot FROM leave_requests WHERE start_date<=? AND end_date>=?',to,from))
      .filter(r=>ids.has(r.employee_id)).map(r=>{
        const dates=JSON.parse(r.dates).filter(day=>day.startsWith(prefix));
        return {id:r.id,employee_id:r.employee_id,leaveType:JSON.parse(r.policy_snapshot).name,start_date:r.start_date,end_date:r.end_date,
          days:dates.length*(r.day_type==='FULL'?1:0.5),status:r.status};
      }).filter(r=>r.days>0);
    const salary=(await all("SELECT employee_id,snapshot FROM salary_slips WHERE year=? AND month=? AND status='FINALIZED'",year,month))
      .filter(r=>ids.has(r.employee_id)).map(r=>({employeeId:r.employee_id,...JSON.parse(r.snapshot)}));
    const attendance=[...punches,...absences].sort((x,y)=>y.date.localeCompare(x.date)||x.employee_id.localeCompare(y.employee_id));
    const historical=new Set([...attendance,...leave].map(r=>r.employee_id).concat(salary.map(r=>r.employeeId)));
    reply(200,{year,month,employees:visible.filter(p=>p.active||historical.has(p.id)),attendance,leave,salary});
    return true;
  }
  return false;
 }
 return {handle,bootstrap};
}
