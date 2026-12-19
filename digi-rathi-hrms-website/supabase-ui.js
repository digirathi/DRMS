/* Real Supabase modules. Demo actions remain isolated from real records. */
(()=>{'use strict';const U=HRWorkspaceUI,D=HRDomain,E=EmployeeDomain,e=escapeHtml;
 const signedIn=()=>appState.backendUser&&!appState.isMockBypass&&LocalHRMS.data,live=()=>signedIn()&&LocalHRMS.data.provider==='SUPABASE',extra=()=>LocalHRMS.data.extra,me=()=>currentUser(),sa=()=>appState.role==='Super Admin',admin=()=>appState.role!=='Employee',p=id=>employees.find(x=>x.id===id),name=id=>p(id)?.name||id;
 const b=(label,action,id='',primary=false,icon='')=>`<button type="button" class="${primary?'primary':'secondary'}-button" data-sb-action="${action}" data-id="${e(id)}">${icon?U.icon(icon):''}${e(label)}</button>`,table=(headers,rows)=>U.table(headers,rows.map(U.row)),cash=v=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(v||0),note=v=>`<p class="hn-note">${e(v)}</p>`,empty=v=>`<div class="module-empty">${U.icon('inbox')}<h3>${e(v)}</h3></div>`;
 const call=(path,body,method='POST')=>apiRequest(path,{method,body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
 async function saved(message){await LocalHRMS.reload();U.finish(message);renderAll();}
 let directorySearch='',assetSearch='',ticketStatus='ALL',report=null;
 const avatar=x=>x.avatar?`<img class="sb-avatar" src="${e(x.avatar)}" alt="${e(x.name)}">`:`<span class="sb-avatar" aria-hidden="true">${e(x.name.split(' ').map(s=>s[0]).slice(0,2).join(''))}</span>`;
 function directory(){const list=extra().directory.filter(x=>[x.name,x.designation,x.department,x.phone].join(' ').toLowerCase().includes(directorySearch.toLowerCase()));document.getElementById('directory').innerHTML=`<div class="hn-stack"><header class="lb-title"><div><span class="ew-eyebrow">People</span><h2>Employee directory</h2><p>Find a colleague and their work contact details.</p></div>${b('Refresh','refresh','','','refresh-cw')}</header><label class="sb-search">Search colleagues<input id="sbDirectorySearch" type="search" value="${e(directorySearch)}" placeholder="Name, designation, department or phone"></label><div class="sb-directory">${list.map(x=>`<article class="ap-card sb-person">${avatar(x)}<div><h3>${e(x.name)}</h3><p>${e(x.designation)}</p><small>${e(x.department)}</small></div><div class="sb-contact">${x.phone?`<a class="secondary-button" href="tel:${e(x.phone.replace(/[^+\d]/g,''))}">${U.icon('phone')}${e(x.phone)}</a>`:note('Calling number not added')}</div></article>`).join('')||empty('No colleagues match your search.')}</div></div>`;}
 function assets(){const rows=extra().assets.filter(a=>[a.name,a.serial,name(a.employee_id)].join(' ').toLowerCase().includes(assetSearch.toLowerCase()));document.getElementById('assets').innerHTML=`<div class="hn-stack"><header class="lb-title"><div><span class="ew-eyebrow">Equipment</span><h2>${admin()?'Asset inventory':'My assigned assets'}</h2><p>Track ownership, returns and maintenance from saved records.</p></div>${admin()?b('Register asset','asset-new','',true,'plus'):''}</header><label class="sb-search">Search assets<input id="sbAssetSearch" type="search" value="${e(assetSearch)}" placeholder="Asset, serial or employee"></label><section class="ap-card">${rows.length?table(['Asset / serial','Status','Assigned to','Action'],rows.map(a=>[e(a.name)+'<small>'+e(a.serial)+' · '+e(a.category)+'</small>',U.badge(a.status),a.employee_id?e(name(a.employee_id)):'Unassigned',admin()?b('Manage asset','asset',a.id,false,'sliders-horizontal'):e('Contact HR for a return or repair')])):empty('No assets to display.')}</section></div>`;}
 function assetNew(){U.dialog('Register company asset','Register equipment before assigning it to an employee.',`<div class="module-form">${U.field('Asset name','name','','text','required minlength="3" maxlength="100"')}${U.field('Serial number','serial','','text','required minlength="3" maxlength="100"')}${U.select('Category','category',['Laptop','Monitor','Phone','Accessory','Other'])}${U.dateField('Purchase date','purchased',E.companyDate())}${U.area('Audit reason','reason','','required minlength="5" maxlength="500"')}</div>`,async v=>{await call('/api/v1/assets',v);await saved('Company asset registered.');},'Save asset');}
 function asset(id){const a=extra().assets.find(x=>x.id===id);const choices=a.status==='Available'?[['assign','Assign to employee'],['maintain','Send for maintenance'],['retire','Retire asset']]:a.status==='Assigned'?[['return','Record employee return']]:a.status==='Maintenance'?[['restore','Restore to available'],['retire','Retire asset']]:[];if(!choices.length){U.dialog('Retired asset',a.name,U.details([['Serial',a.serial],['Status',a.status]]));return;}U.dialog('Manage asset',a.name+' · '+a.serial,U.details([['Status',a.status],['Assigned to',a.employee_id?name(a.employee_id):'Unassigned']])+`<div class="module-form">${U.select('Action','action',choices)}${U.employee('Employee (for assignment)','employeeId','',employees.filter(x=>D.canAdminister(appState.role,me().id,x)))}${U.select('Return condition','condition',['Good','Damaged'])}${U.area('Audit reason / notes','note','','required minlength="5" maxlength="500"')}</div>`+note('Assignment applies only to an available asset. A damaged return enters maintenance.'),async(v,form)=>{form.elements.employeeId.required=v.action==='assign';await call('/api/v1/assets/'+id+'/action',{...v,version:a.version});await saved('Asset ownership and status saved.');},'Save asset action');const field=document.querySelector('#moduleDialog [name=employeeId]');field.required=false;}
 function tickets(){const list=extra().tickets.filter(t=>ticketStatus==='ALL'||t.status===ticketStatus);document.getElementById('tickets').innerHTML=`<div class="hn-stack"><header class="lb-title"><div><span class="ew-eyebrow">Support</span><h2>Help Desk</h2><p>Raise requests, follow progress and keep conversations in one place.</p></div>${b('New support ticket','ticket-new','',true,'plus')}</header><div class="hn-filters">${U.select('Status','sbTicketStatus',[['ALL','All statuses'],...['Open','In progress','Resolved','Closed']],ticketStatus)}</div><section class="ap-card">${list.length?table(['Ticket','Employee','Priority / status','Action'],list.map(t=>[e(t.title)+'<small>'+e(t.category)+' · '+D.date(E.companyDate(t.created_at))+'</small>',e(name(t.requester_id)),e(t.priority)+'<small>'+U.badge(t.status)+'</small>',b('Open ticket','ticket',t.id,false,'message-square')])):empty('No support tickets match this view.')}</section></div>`;}
 function ticketNew(){U.dialog('Create support ticket','This request is saved under your employee account.',`<div class="module-form">${U.field('Title','title','','text','required minlength="4" maxlength="120"')}${U.select('Category','category',['IT','Payroll','HR','Facilities','Other'])}${U.select('Priority','priority',['Low','Normal','High','Urgent'],'Normal')}${U.area('Description','description','','required minlength="10" maxlength="2000"')}</div>`,async v=>{await call('/api/v1/tickets',v);await saved('Support ticket created.');},'Create ticket');}
 async function ticket(id){const r=await apiRequest('/api/v1/tickets/'+id),reviewer=D.canAdminister(appState.role,me().id,p(r.requester_id));const comments=r.comments.map(c=>`<li><strong>${e(name(c.actor))}${c.internal?' · Internal note':''}</strong><small>${D.date(E.companyDate(c.created_at))} · ${E.companyTime(c.created_at)}</small><p>${e(c.body)}</p></li>`).join('');U.dialog(r.title,name(r.requester_id)+' · '+r.status,U.details([['Description',r.description],['Category',r.category],['Priority',r.priority],['Assigned to',r.assignee_id?name(r.assignee_id):'Unassigned'],['Resolution',r.resolution||'—']])+`<div class="module-actions">${r.status!=='Closed'?b('Add comment','ticket-comment',id,false,'message-square-plus'):''}${reviewer?b('Update ticket','ticket-update',id,true,'square-pen'):''}</div><h3>Conversation</h3><ol class="module-timeline">${comments||'<li>No comments yet.</li>'}</ol>`);}
 function ticketComment(id){const r=extra().tickets.find(t=>t.id===id),reviewer=D.canAdminister(appState.role,me().id,p(r.requester_id));U.dialog('Add ticket comment',r.title,U.area('Comment','comment','','required minlength="2" maxlength="2000"')+(reviewer?'<label class="hn-check"><input name="internal" type="checkbox">Internal support note</label>':''),async v=>{await call('/api/v1/tickets/'+id+'/comment',{comment:v.comment,internal:v.internal==='on'});await saved('Ticket comment saved.');},'Save comment');}
 function ticketUpdate(id){const r=extra().tickets.find(t=>t.id===id),next={Open:['Open','In progress'],'In progress':['In progress','Resolved'],Resolved:['Resolved','Closed','Open'],Closed:['Closed','Open']};U.dialog('Update support ticket',r.title,`<div class="module-form">${U.select('Status','status',next[r.status],r.status)}${U.employee('Support owner','assigneeId',r.assignee_id||'',employees.filter(p=>p.role!=='Employee'))}${U.area('Reason / resolution','reason','','required minlength="5" maxlength="500"')}</div>`,async v=>{await call('/api/v1/tickets/'+id+'/update',{...v,version:r.version});await saved('Ticket progress saved.');},'Save ticket update');}
 const companyData=()=>live()?extra().company:LocalHRMS.data.identity.company;
 function identityCards(){
  const owner=p(me().id),c=companyData();
  return `<div class="sa-identity">
    <section class="ap-card">
      <h3>Super Admin profile</h3>
      <div class="sa-summary">${avatar(owner)}
        <div><strong>${e(owner.name)}</strong><p>${e(owner.email)}</p><p>${e(owner.phone||'No phone number')}</p></div>
      </div>
      <div class="module-actions">${b('Edit profile','profile','',true,'user-pen')}${b(owner.avatar?'Change photo':'Add photo','profile-image','',false,'image-plus')}</div>
    </section>
    <section class="ap-card">
      <h3>Company details</h3>
      <div class="sa-summary">
        ${c.logo?'<img class="sa-logo" alt="" src="'+e(c.logo)+'">':'<span class="sa-logo">'+U.icon('building-2')+'</span>'}
        <div><strong>${e(c.name||'Add your company')}</strong><p>${e(c.phone||'No company phone')}</p><p>${e(c.address||'No office address')}</p></div>
      </div>
      <div class="module-actions">${b(c.name?'Edit company':'Add company','company','',true,'building-2')}${b(c.logo?'Change logo':'Add logo','company-image','',false,'image-plus')}</div>
    </section>
  </div>`;
 }
 function profile(){
  const owner=p(me().id);
  U.dialog('Edit Super Admin profile','Your full name appears on the dashboard and in employee records.',
    `<div class="module-form">${U.field('Full name','name',owner.name,'text','required minlength="2" maxlength="100" autocomplete="name"')}
    ${U.field('Phone number','phone',owner.phone||'','tel','maxlength="25" autocomplete="tel"')}</div>`,
    async v=>{
      await call('/api/v1/settings/profile',{...v,version:owner.version},'PUT');
      await saved('Profile saved.');
    },'Save profile');
 }
 function settings(){const root=document.getElementById('settings');root.querySelector('#sbSettings')?.remove();const own=extra().directory.find(x=>x.id===me().id);root.insertAdjacentHTML('beforeend',`<div class="hn-stack" id="sbSettings">${sa()?'':`<section class="ap-card"><div class="lb-title"><div><h3>Profile photo</h3><p>Your photo appears in the employee directory.</p></div>${b('Upload profile image','profile-image','','','image-plus')}</div>${own?avatar(own):''}${note('JPG, PNG or WebP · up to 200 KB. Images are stored in a private Supabase bucket.')}</section>`}${weekendCard()}${holidayCard()}<section class="ap-card"><h3>Backend connection</h3><p class="sb-connected">${U.icon('shield-check')}Supabase connected · Mumbai</p>${note('Attendance, leave, payroll and account records are saved in the protected cloud database. Demo data is separate.')}</section></div>`);}
 function company(){const c=companyData();U.dialog('Edit company identity','Company details are managed by Super Admin.',`<div class="module-form">${U.field('Company name','name',c.name,'text','required minlength="2" maxlength="100"')}${U.field('Calling number','phone',c.phone,'tel','maxlength="25"')}${U.area('Office address','address',c.address,'maxlength="500"')}${U.area('Audit reason','reason','','required minlength="5" maxlength="500"')}</div>`,async v=>{await call('/api/v1/settings/company',{...v,version:c.version},'PUT');await saved('Company identity saved.');});}
 function image(company=false){U.dialog(company?'Upload company image':'Upload profile image','Choose a JPG, PNG or WebP image up to 200 KB.','<label>Image file<input type="file" name="image" accept="image/jpeg,image/png,image/webp" required></label>',async(v,form)=>{const f=form.elements.image.files[0];D.requireValue(f&&f.size<=200*1024&&['image/jpeg','image/png','image/webp'].includes(f.type),'Choose a supported image up to 200 KB.');const encoded=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('The image could not be read.'));reader.readAsDataURL(f);});await call('/api/v1/profile/image',{kind:company?'company':'profile',mime:f.type,base64:encoded});await saved('Image saved.');},'Upload image');}
 const saturdayRules=[['ALL','Every Saturday off'],['ODD','1st and 3rd Saturdays off'],['EVEN','2nd and 4th Saturdays off'],['NONE','Saturdays working']];
 const ruleFor=month=>LocalHRMS.data.weekendSchedules.filter(s=>s.effective<=month+'-01').at(-1);
 const alternating=pattern=>['ODD','EVEN'].includes(pattern);
 function weekendCard(){
  const current=ruleFor(E.companyDate().slice(0,7));
  return `<section class="ap-card">
    <header class="lb-title"><div><h3>Weekly days off</h3><p>Sundays are always off. Each rule applies until the next one starts.</p></div>
      ${sa()?b('Configure weekends','weekends','','','calendar-days'):''}
    </header>
    ${table(['Effective from','Saturday rule','Fifth Saturday'],LocalHRMS.data.weekendSchedules.map(s=>[
      D.date(s.effective)+(s===current?' <strong>· Current</strong>':''),
      saturdayRules.find(([id])=>id===s.pattern)?.[1]||'—',
      s.pattern==='ALL'||alternating(s.pattern)&&s.fifth?'Off':'Working'
    ]))}
  </section>`;
 }
 function weekends(){
  const month=E.companyDate().slice(0,7),version=live()?extra().weekendVersion:LocalHRMS.data.weekendVersion;
  U.dialog('Configure weekly days off','Choose a month to load its rule. Saving replaces the rule for that month. Sundays stay off.',
    `<div class="module-form">
      ${U.field('Effective month','month',month,'month','required min="'+month+'"')}
      ${U.select('Saturday rule','pattern',saturdayRules,ruleFor(month).pattern)}
      <label class="hn-check wide"><input type="checkbox" name="fifth">Fifth Saturday off</label>
      ${U.area('Audit reason','reason','','required minlength="5" maxlength="500"')}
    </div>`,async v=>{
      await call('/api/v1/settings/weekends',{effective:v.month+'-01',pattern:v.pattern,fifth:v.fifth==='on',reason:v.reason,version},'PUT');
      await saved('Weekend schedule saved.');
    },'Save weekend schedule');
  const fields=document.querySelector('#moduleDialog form').elements;
  function syncFifth(){
    fields.fifth.disabled=!alternating(fields.pattern.value);
    if(fields.fifth.disabled)fields.fifth.checked=fields.pattern.value==='ALL';
  }
  function loadRule(){
    const rule=ruleFor(fields.month.value);
    if(!rule)return;
    fields.pattern.value=rule.pattern;
    fields.fifth.checked=rule.fifth;
    syncFifth();
  }
  fields.month.addEventListener('change',loadRule);
  fields.pattern.addEventListener('change',syncFifth);
  loadRule();
 }
 const companyHolidays=()=>LocalHRMS.data.extra?.holidays||LocalHRMS.data.holidays||[];
 function holidayCard(){
  const list=companyHolidays();
  return `<section class="ap-card"><div class="lb-title"><div><h3>Company holidays</h3><p>Holiday dates are used by leave and attendance calculations.</p></div>
    ${admin()?b('Add holiday','holiday','','','calendar-plus'):''}</div>
    ${list.length?table(['Date','Holiday',...(admin()?['Actions']:[])],list.map(h=>[D.date(h.date),e(h.name),
      ...(admin()?['<div class="module-actions">'+b('Edit','holiday-edit',h.id,false,'square-pen')+b('Remove','holiday-remove',h.id,false,'trash-2')+'</div>']:[])])):note('No company holidays have been added.')}</section>`;
 }
 function localSettings(){
  const root=document.getElementById('settings');
  root.querySelector('#sbCalendar')?.remove();
  root.insertAdjacentHTML('beforeend','<div id="sbCalendar" class="hn-stack">'+weekendCard()+holidayCard()+'</div>');
 }
 function holiday(id,remove=false){
  const old=id?companyHolidays().find(h=>h.id===id):null;
  if(id&&!old)return showToast('Refresh the company calendar and try again.','danger');
  const title=remove?'Remove company holiday':old?'Edit company holiday':'Add company holiday';
  const form=remove?U.details([['Holiday',old.name],['Date',D.date(old.date)]])
    :U.field('Holiday name','name',old?.name||'','text','required minlength="2" maxlength="100"')+U.dateField('Holiday date','date',old?.date||E.companyDate());
  U.dialog(title,'Existing leave decisions retain their saved dates.',form+U.area('Audit reason','reason','','required minlength="5" maxlength="500"'),async v=>{
    await call('/api/v1/settings/holidays'+(old?'/'+encodeURIComponent(id):''),{...v,version:old?.version},remove?'DELETE':old?'PUT':'POST');
    await saved(remove?'Holiday removed.':'Company holiday saved.');
    if(appState.activeView==='holidays') window.renderHolidayCalendar(D.isoDate(v.date));
  },remove?'Remove holiday':'Save holiday');
 }
 function payroll(){const root=document.getElementById('payroll');root.querySelector('#sbPayrollExtra')?.remove();const d=extra(),s=d.ownStructure,gross=p(me().id)?.monthlyGross||0;root.insertAdjacentHTML('beforeend',`<div class="hn-stack" id="sbPayrollExtra"><section class="ap-card"><header class="lb-title"><div><h3>My salary structure</h3><p>Current assigned structure and monthly gross salary.</p></div></header>${s?U.details([['Structure',s.name],['Monthly gross',cash(gross)],['Basic',cash(gross*s.basic_pct/100)],['HRA',cash(gross*s.hra_pct/100)],['Special allowance',cash(gross-gross*s.basic_pct/100-gross*s.hra_pct/100)]]):note('No salary structure is assigned. Contact Super Admin.')}</section><section id="sbBankRequests" class="ap-card"><header class="lb-title"><div><h3>My bank account</h3><p>${d.bank?'Approved account '+e(d.bank.masked):'No approved salary bank account yet.'}</p></div><div class="module-actions">${d.bank?b('View my bank details','bank-view','','','eye'):''}${b('Request bank update','bank-new','','','landmark')}</div></header>${note('Account changes require independent administrator review. Account numbers are encrypted in the database.')}${d.bankRequests.length?table(['Employee','Account','Status','Action'],d.bankRequests.map(r=>[e(name(r.employee_id)),e(r.masked),U.badge(r.status),r.status==='PENDING'&&D.canReview(appState.role,me().id,p(r.employee_id))?b('Review bank change','bank-review',r.id,false,'clipboard-check'):e(r.decision_note||'—')])):''}</section>${sa()?`<section class="ap-card"><div class="lb-title"><div><h3>Salary structures</h3><p>Component percentages must total 100%. Finalized salary slips remain locked.</p></div><div class="module-actions">${b('Create structure','structure-new','',true,'plus')}${d.structures.length?b('Assign structure','structure-assign','','','user-check'):''}</div></div>${d.structures.length?table(['Structure','Basic / HRA / Special','Action'],d.structures.map(s=>[e(s.name),s.basic_pct+'% / '+s.hra_pct+'% / '+s.special_pct+'%',b('Edit structure','structure',s.id,false,'square-pen')])):note('Create a structure, then assign it to an employee.')}</section>`:''}</div>`);}
 function structure(id){const s=extra().structures.find(s=>s.id===id);U.dialog(s?'Edit salary structure':'Create salary structure','The three salary components must add up to 100%.',`<div class="module-form">${U.field('Structure name','name',s?.name||'','text','required minlength="3" maxlength="100"')}${U.field('Basic %','basicPct',s?.basic_pct??'','number','required min="0" max="100" step="0.01"')}${U.field('HRA %','hraPct',s?.hra_pct??'','number','required min="0" max="100" step="0.01"')}${U.field('Special allowance %','specialPct',s?.special_pct??'','number','required min="0" max="100" step="0.01"')}${U.area('Description','description',s?.description||'','maxlength="500"')}${U.area('Audit reason','reason','','required minlength="5" maxlength="500"')}</div>`,async v=>{await call('/api/v1/payroll/structures',{...v,id:s?.id,version:s?.version||0});await saved('Salary structure saved.');},'Save structure');}
 function structureAssign(){U.dialog('Assign salary structure','Assign a saved structure to an employee’s current monthly salary.',`<div class="module-form">${U.employee('Employee','employeeId')}${U.select('Salary structure','structureId',extra().structures.map(s=>[s.id,s.name]))}${U.area('Audit reason','reason','','required minlength="5" maxlength="500"')}</div>`,async v=>{await call('/api/v1/payroll/structure-assignment',{...v,version:p(v.employeeId).version});await saved('Salary structure assigned.');},'Assign structure');}
 function bankNew(){U.dialog('Request salary bank account update','Your current account remains in use until this request is approved.',`<div class="module-form">${U.field('Account holder','holder',me().name,'text','required minlength="2" maxlength="100"')}${U.field('Bank name','bankName','','text','required minlength="2" maxlength="100"')}${U.field('Account number','accountNumber','','text','required inputmode="numeric" pattern="[0-9]{9,18}" autocomplete="off"')}${U.field('Confirm account number','confirmAccountNumber','','text','required inputmode="numeric" pattern="[0-9]{9,18}" autocomplete="off"')}${U.field('IFSC','ifsc','','text','required pattern="[A-Za-z]{4}0[A-Za-z0-9]{6}" maxlength="11"')}${U.area('Reason','reason','','required minlength="5" maxlength="500"')}</div>`,async v=>{await call('/api/v1/payroll/bank-request',v);await saved('Bank account change sent for review.');},'Submit bank change');}
 async function bankView(){const r=await apiRequest('/api/v1/payroll/bank');U.dialog('My approved bank account','Keep your account details private.',r?U.details([['Account holder',r.holder],['Bank',r.bankName],['Account number',r.accountNumber],['IFSC',r.ifsc]]):note('No approved bank account.'));}
 async function bankReview(id){const r=await apiRequest('/api/v1/payroll/bank-requests/'+id);U.dialog('Review bank account change',name(r.employee_id),U.details([['Account holder',r.holder],['Bank',r.bankName],['Account number',r.accountNumber],['IFSC',r.ifsc],['Request reason',r.reason]])+U.select('Decision','decision',[['APPROVED','Approve account update'],['REJECTED','Reject update']])+U.area('Review reason','reason','','required minlength="5" maxlength="500"'),async v=>{await call('/api/v1/payroll/bank-requests/'+id+'/decision',{...v,version:r.version});await saved('Bank account change reviewed.');},'Save decision');}
 function reportRows(kind){
  const label=s=>String(s).replaceAll('_',' ').toLowerCase();
  if(kind==='attendance')return [['Employee','Date','Status','Clock-in','Clock-out'],report.attendance.map(r=>[reportName(r.employee_id),D.date(r.date),label(r.status),E.companyTime(r.check_in),E.companyTime(r.check_out)])];
  if(kind==='leave')return [['Employee','Leave type','From','To','Days in month','Status'],report.leave.map(r=>[reportName(r.employee_id),r.leaveType,D.date(r.start_date),D.date(r.end_date),r.days,label(r.status)])];
  return [['Employee','Earnings','Deductions','Net pay'],report.salary.map(r=>[r.employeeName,r.totalEarnings,r.totalDeductions,r.net])];
 }
 const reportName=id=>report.employees.find(p=>p.id===id)?.name||name(id);
 function reports(){
  const now=E.companyDate();
  const sections=report?[['attendance','Attendance report'],['leave','Leave report'],['salary','Finalized payroll']].map(([type,title])=>{
    const [head,rows]=reportRows(type);
    return `<section class="ap-card"><div class="lb-title"><h3>${title}</h3>${rows.length?b('Export CSV','report-export',type,false,'download'):''}</div>
      ${rows.length?table(head,rows.map(row=>row.map((value,i)=>e(type==='salary'&&i?cash(value):value)))):note('No records in this cycle.')}</section>`;
  }).join(''):'';
  document.getElementById('reports').innerHTML=`<div class="hn-stack"><header class="lb-title"><div><span class="ew-eyebrow">Insights</span><h2>Reports</h2><p>Generate reports from saved attendance, leave and finalized payroll.</p></div></header>
    <section class="ap-card"><form id="sbReportForm" class="hn-filters">${U.select('Month','month',Array.from({length:12},(_,i)=>[String(i+1),new Date(2026,i,1).toLocaleDateString('en-GB',{month:'long'})]),String(report?.month||Number(now.slice(5,7))))}
    ${U.field('Year','year',report?.year||now.slice(0,4),'number','required min="2020" max="2100"')}<button class="primary-button" type="submit">${U.icon('chart-no-axes-combined')}Generate report</button></form></section>
    ${report?U.metrics([['Employees',report.employees.length],['Attendance records',report.attendance.length],['Leave requests',report.leave.length],['Finalized salary slips',report.salary.length]])+sections:note('Choose a month and generate the report.')}</div>`;
 }
 function exportReport(kind){
  if(!report)return;
  const [head,rows]=reportRows(kind);
  U.csvDownload(kind+'-'+report.year+'-'+String(report.month).padStart(2,'0')+'.csv',[head,...rows]);
 }
 const actions={profile,refresh:async()=>{await LocalHRMS.reload();renderAll();showToast('Cloud records refreshed.');},'asset-new':assetNew,asset,'ticket-new':ticketNew,ticket,'ticket-comment':ticketComment,'ticket-update':ticketUpdate,company,'profile-image':()=>image(false),'company-image':()=>image(true),weekends,holiday,'holiday-edit':id=>holiday(id),'holiday-remove':id=>holiday(id,true),'structure-new':()=>structure(),structure,'structure-assign':structureAssign,'bank-new':bankNew,'bank-view':bankView,'bank-review':bankReview,'report-export':exportReport};
 document.addEventListener('click',async ev=>{const target=ev.target.closest('[data-sb-action]');if(!target||(!live()&&!(signedIn()&&(sa()&&['profile','profile-image','company','company-image','weekends'].includes(target.dataset.sbAction)||['report-export','holiday','holiday-edit','holiday-remove'].includes(target.dataset.sbAction)))))return;target.disabled=true;try{await actions[target.dataset.sbAction]?.(target.dataset.id);}catch(err){showToast(err.message,'danger');}finally{target.disabled=false;}});
 document.addEventListener('input',ev=>{if(!live())return;if(ev.target.id==='sbDirectorySearch'||ev.target.id==='sbAssetSearch'){const input=ev.target;if(input.id==='sbDirectorySearch'){directorySearch=input.value;directory();}else{assetSearch=input.value;assets();}document.getElementById(input.id).replaceWith(input);input.focus();refreshIcons();}});
 document.addEventListener('change',ev=>{if(live()&&ev.target.name==='sbTicketStatus'){ticketStatus=ev.target.value;tickets();refreshIcons();}});
 document.addEventListener('submit',async ev=>{if(ev.target.id!=='sbReportForm'||!signedIn())return;ev.preventDefault();const v=Object.fromEntries(new FormData(ev.target));try{report=await apiRequest('/api/v1/reports?year='+Number(v.year)+'&month='+Number(v.month));reports();refreshIcons();}catch(err){showToast(err.message,'danger');}});
 for(const [key,fn] of Object.entries({renderDirectory:directory,renderAssets:assets,renderTickets:tickets,renderReports:reports})){const old=window[key];window[key]=(...v)=>live()?fn():old?.(...v);}
 function render(){if(!signedIn())return;const map=live()?{directory,assets,tickets,reports,settings,payroll}:{reports,settings:localSettings};map[appState.activeView]?.();
  if(sa()&&appState.activeView==='settings'){
    const root=document.getElementById('settings');
    root.querySelector('.sa-identity')?.remove();
    root.insertAdjacentHTML('afterbegin',identityCards());
  }
  refreshIcons();}
 const oldAll=window.renderAll,oldView=window.setView;window.renderAll=function(...v){oldAll.apply(this,v);render();};window.setView=function(...v){oldView.apply(this,v);render();};
})();
