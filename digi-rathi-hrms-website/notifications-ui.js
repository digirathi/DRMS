/* Saved leave, published salary slips and transactional email delivery. */
(() => {
 'use strict';
 const U=HRWorkspaceUI,D=HRDomain,E=EmployeeDomain,e=escapeHtml;
 const live=()=>!!appState.backendUser&&!appState.isMockBypass,sa=()=>appState.role==='Super Admin',admin=()=>appState.role!=='Employee',me=()=>currentUser(),data=()=>LocalHRMS.data?.hr,person=id=>employees.find(p=>p.id===id),name=id=>person(id)?.name||id;
 let search='',status='ALL',balanceYear=Number(E.companyDate().slice(0,4)),selectedSlip=null,selectedId=new URLSearchParams(location.search).get('slip'),loadingSlip=false;
 const cash=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2}).format(n||0),period=s=>new Date(s.year,s.month-1,1).toLocaleDateString('en-GB',{month:'long',year:'numeric'}),stamp=v=>v?D.date(E.companyDate(v))+' · '+E.companyTime(v):'—';
 const btn=(label,action,id='',primary=false,icon='')=>`<button type="button" class="${primary?'primary':'secondary'}-button" data-hr-action="${action}" data-id="${e(id)}">${icon?U.icon(icon):''}${e(label)}</button>`;
 const table=(headers,rows)=>U.table(headers,rows.map(U.row));
 const note=text=>`<p class="hn-note">${e(text)}</p>`,check=(label,key,value=false)=>`<label class="hn-check"><input type="checkbox" name="${key}" ${value?'checked':''}>${e(label)}</label>`;
 const call=(path,v,method='POST')=>apiRequest(path,{method,body:JSON.stringify(v)});
 async function saved(message){await LocalHRMS.reload();U.finish(message);renderAll();}
 function delivery(){const config=LocalHRMS.data?.emailStatus;return `<div class="hn-delivery">${U.icon('mail')}<div><strong>Email notifications</strong><p>${config?.configured?'Notifications are queued after each saved action. Check delivery status in Settings.':'Notifications are saved in the email queue. Gmail must be configured before they can be sent.'}</p></div>${btn('View delivery','settings','','', 'arrow-up-right')}</div>`;}
 let leaveTab='requests',month='',page=0,leaveUser='';
 const needsReview=r=>['PENDING_APPROVAL','CANCELLATION_REQUESTED'].includes(r.status)&&D.canReview(appState.role,me().id,person(r.employee_id));
 const onLeave=r=>['APPROVED','CANCELLATION_REQUESTED'].includes(r.status);
 function resetRequests(filter='ALL'){
   search='';status=filter;month='';page=0;leaveTab='requests';
 }
 function syncUser(){
   const key=JSON.stringify([me().id,appState.role]);
   if(leaveUser!==key){leaveUser=key;resetRequests();balanceYear=Number(E.companyDate().slice(0,4));}
 }
 function requestFilters(){
   const today=E.companyDate(),end=new Date(today+'T00:00:00Z');
   end.setUTCDate(end.getUTCDate()+7);
   const until=end.toISOString().slice(0,10);
   return {
     ALL:()=>true,REVIEW:needsReview,
     TODAY:r=>onLeave(r)&&r.dates.includes(today),
     WEEK:r=>onLeave(r)&&r.dates.some(day=>day>today&&day<=until),
     MINE:r=>r.employee_id===me().id
   };
 }
 function requestResults(){
   const matches=requestFilters()[status]|| (r=>r.status===status);
   const query=search.trim().toLowerCase();
   const list=data().requests.filter(r=>matches(r)&&(!month||r.dates.some(day=>day.startsWith(month)))&&
     [name(r.employee_id),r.employee_id,r.id,r.policy.name,r.reason].join(' ').toLowerCase().includes(query));
   if(admin()&&status==='ALL')list.sort((a,b)=>Number(needsReview(b))-Number(needsReview(a)));
   const size=admin()&&leaveTab!=='personal'?12:Math.max(1,list.length);
   page=Math.max(0,Math.min(page,Math.ceil(list.length/size)-1));
   const start=page*size;
   const rows=list.slice(start,start+size).map(r=>{
     const own=r.employee_id===me().id;
     const canCancel=['PENDING_APPROVAL','APPROVED'].includes(r.status)&&(own||D.canAdminister(appState.role,me().id,person(r.employee_id)));
     const actions=btn('View','view-leave',r.id,false,'eye')+
       (needsReview(r)?btn('Review','review',r.id,true,'clipboard-check'):'')+
       (!sa()&&canCancel?btn(r.status==='APPROVED'&&own?'Request cancellation':'Cancel leave','cancel',r.id,false,'x'):'');
     return [e(name(r.employee_id))+'<small>'+e(r.policy.name)+'</small>',
       D.date(r.start_date)+(r.start_date===r.end_date?'':' – '+D.date(r.end_date))+
       `<small>${e(r.days)} ${Number(r.days)===1?'day':'days'} · ${e(r.day_type.replaceAll('_',' ').toLowerCase())}</small>`,
       U.badge(r.status),`<div class="module-actions">${actions}</div>`];
   });
   const count=list.length;
   return `<div class="lv-count" role="status">${count?`${start+1}–${start+rows.length} of `:''}${count} request${count===1?'':'s'}</div>`+
    (count?table(['Employee / leave','Dates / days','Status','Actions'],rows):U.empty(data().requests.length?'No matching requests. Try changing the filters.':'No leave requests yet.'))+
    (count>size?`<div class="lv-pages">${page?btn('Previous','leave-page',page-1):''}${start+size<count?btn('Next','leave-page',page+1):''}</div>`:'');
 }
 function requestPanel(){
   const options=[['ALL','All statuses'],...(admin()?[['REVIEW','Needs my review']]:[]),
     ...(admin()?[['TODAY','On leave today'],['WEEK','Next 7 days'],['MINE','My requests']]:[]),
     ['PENDING_APPROVAL','Pending approval'],['APPROVED','Approved'],['REJECTED','Rejected'],
     ['CANCELLATION_REQUESTED','Cancellation requested'],['CANCELLED','Cancelled']];
   return `<section class="ap-card"><header class="lb-title"><div><h3>${admin()?'Leave requests':'My requests'}</h3>
     <p>${admin()?(status==='TODAY'||status==='WEEK'?'Includes approved leave awaiting cancellation. Dates follow India time.':'Requests you can review appear first in All statuses. Open View for details and cancellation options.'):admin()?'Another eligible administrator must review your own requests.':'Approved leave stays in effect until cancellation is approved.'}</p></div></header>
     <div class="hn-filters"><label>Search requests<input id="hnLeaveSearch" type="search" value="${e(search)}" placeholder="Name, ID or policy"></label>
     ${U.select('Show','hnLeaveStatus',options,status)}
     ${admin()?`<label>Leave month<input type="month" name="hnMonth" value="${e(month)}"></label>${btn('Reset','leave-reset','','','rotate-ccw')}`:''}</div>
     <div id="lvResults">${requestResults()}</div></section>`;
 }
 function leave(){
   if(!live()||!data())return;
   syncUser();
   const d=data(),root=document.getElementById('leave');
   const personal=()=>`<section class="ap-card"><div class="lb-title"><div><h3>My annual balances · ${E.companyDate().slice(0,4)}</h3><p>Available excludes used days and pending reservations.</p></div></div><div class="hn-balances">${d.leaveTypes.filter(t=>t.active&&t.isPaid).map(t=>{const b=d.balances.find(b=>b.employee_id===me().id&&b.type_id===t.id&&String(b.year)===E.companyDate().slice(0,4));return `<article><span>${e(t.name)}</span><strong>${b?b.available:'—'} <small>days available</small></strong><p>${b?`${b.used} used · ${b.reserved} reserved · ${b.opening} annual quota`:'Policy not assigned. Contact Super Admin.'}</p></article>`;}).join('')||note('No active paid policies.')}</div></section>`;
   const policies=()=>`<section class="ap-card"><div class="lb-title"><div><h3>Annual leave policies</h3><p>Annual lump-sum quotas are granted through explicit assignment.</p></div>${btn('Add leave policy','policy','',true,'plus')}</div>${table(['Policy','Annual quota','Status','Action'],d.leaveTypes.map(t=>[e(t.name)+'<small>'+e(t.code)+' · '+(t.isPaid?'Paid':'Unpaid')+'</small>',t.leavesAllowedPerYear+' days',t.active?'Active':'Archived',btn('Configure','policy',t.id,false,'sliders-horizontal')]))}</section>`;
   const heading=`<header class="lb-title"><div><h2>${admin()?'Leave management':'My leave'}</h2>
     ${admin()?`<p>${D.date(E.companyDate())} · India time</p>`:''}</div><div class="module-actions">
     ${btn('Refresh','refresh','','','refresh-cw')}${admin()?btn('Audit history','leave-audit','','','history')+btn('Record absence','manual','','','calendar-plus')+btn('Assign leave','assign','',true,'users'):''}
     ${btn('Apply for leave','apply','',!admin(),'plus')}</div></header>`;
   if(!admin()){root.innerHTML=`<div class="hn-stack">${heading}${delivery()}${personal()}${requestPanel()}</div>`;return;}
   const filters=requestFilters();
   const cards=[['REVIEW','Needs my review','clipboard-check'],['TODAY','On leave today','calendar-days'],['WEEK','Next 7 days','calendar-range'],['ALL','All requests','layers']];
   const tabs=[['requests','Requests'],['balances','Employee balances'],['policies','Policies'],['personal','My leave']];
   const content={requests:requestPanel,balances:adminBalances,policies,personal:()=>personal()+`<section class="ap-card"><h3>My requests</h3><div id="lvResults">${requestResults()}</div></section>`};
   root.innerHTML=`<div class="hn-stack lv-page">${heading}
     <div class="lv-cards">${cards.map(([key,label,icon])=>{
       const rows=d.requests.filter(filters[key]),people=key==='TODAY'||key==='WEEK';
       const count=people?new Set(rows.map(r=>r.employee_id)).size:rows.length;
       return `<button type="button" data-hr-action="leave-filter" data-id="${key}" aria-pressed="${leaveTab==='requests'&&status===key&&!month}">
         <span>${U.icon(icon)}</span><span>${label}<strong>${count} <small>${people?'employee':'request'}${count===1?'':'s'}</small></strong></span></button>`;
     }).join('')}</div>
     <nav class="lv-tabs" aria-label="Leave management">${tabs.map(([id,label])=>`<button type="button" data-hr-action="leave-tab" data-id="${id}" aria-pressed="${leaveTab===id}">${label}</button>`).join('')}</nav>
     ${content[leaveTab]()}${delivery()}</div>`;
 }
 function showLeave(focus){
   leave();refreshIcons();
   document.querySelector(focus)?.focus({preventScroll:true});
 }
 function apply(){const types=data().leaveTypes.filter(t=>t.active).sort((a,b)=>Number(a.isPaid)-Number(b.isPaid));U.dialog('Apply for leave','You and eligible HR and Super Admin reviewers receive email updates on submission and decision.',`<div class="module-form">${U.select('Leave policy','typeId',types.map(t=>[t.id,t.name+(t.isPaid?' · Paid':' · Unpaid')]))}${U.select('Duration','dayType',[['FULL','Full day(s)'],['FIRST_HALF','First half'],['SECOND_HALF','Second half']])}${U.dateField('From','startDate',E.companyDate())}${U.dateField('To','endDate',E.companyDate())}${U.area('Reason (visible only in HRMS)','reason','','required minlength="5" maxlength="500"')}</div>${note('Paid leave is reserved while pending. Dates, overlap, policy limits and balances are checked again on the server. Reasons are not included in emails.')}`,async v=>saved((await call('/api/v1/leave/requests',v)).message),'Submit leave request');}
 function viewLeave(id){const r=data().requests.find(r=>r.id===id);if(!r)return;const canCancel=['PENDING_APPROVAL','APPROVED'].includes(r.status)&&(r.employee_id===me().id||D.canAdminister(appState.role,me().id,person(r.employee_id)));U.dialog('Leave request',name(r.employee_id),U.details([['Policy',r.policy.name],['Dates',D.date(r.start_date)+' – '+D.date(r.end_date)],['Days',r.days],['Status',r.status.replaceAll('_',' ')],['Reason',r.reason],[r.status==='CANCELLATION_REQUESTED'?'Cancellation reason':'Review note',r.decision_note||'—']])+note('Dates and policy rules are saved with the original application.')+(canCancel?btn(r.status==='APPROVED'&&r.employee_id===me().id?'Request cancellation':'Cancel leave','cancel',id,false,'x'):''));}
 function review(id){const r=data().requests.find(r=>r.id===id);U.dialog(r.status==='CANCELLATION_REQUESTED'?'Review leave cancellation':'Review leave request',name(r.employee_id),U.details([['Leave',r.policy.name],['Dates',D.date(r.start_date)+' – '+D.date(r.end_date)],['Duration',r.days+' days · '+r.day_type.replaceAll('_',' ').toLowerCase()],['Reason',r.reason],
     ...(r.status==='CANCELLATION_REQUESTED'?[['Cancellation reason',r.decision_note||'—']]:[])]
   )+U.select('Decision','decision',[['APPROVED','Approve'],['REJECTED','Reject']])+U.area('Review reason','reason','','required minlength="5" maxlength="500"')+note(r.status==='CANCELLATION_REQUESTED'?'Approving cancels the leave and restores any paid days. Rejecting keeps the leave approved.':'Full-day approval is blocked when attendance punches exist.'),async v=>saved((await call('/api/v1/leave/requests/'+id+'/decision',{...v,version:r.version})).message),'Save review & notify everyone involved');}
 function cancel(id){const r=data().requests.find(r=>r.id===id);U.dialog('Cancel leave',name(r.employee_id)+' · '+D.date(r.start_date)+' – '+D.date(r.end_date),U.details([['Days',r.days],['Status',r.status]])+U.area('Cancellation reason','reason','','required minlength="5" maxlength="500"')+note(r.status==='APPROVED'&&r.employee_id===me().id?'Cancellation needs an eligible administrator’s approval before used leave is restored.':'Cancellation releases reserved days or restores approved leave to the balance.'),async v=>saved((await call('/api/v1/leave/requests/'+id+'/cancel',{...v,version:r.version})).message),'Confirm cancellation');}
 function policy(id){const p=data().leaveTypes.find(t=>t.id===id)||{id:'',version:0,name:'',code:'',isPaid:true,leavesAllowedPerYear:0,displayColor:'#5146d9',active:true,weekendsBetweenLeave:'NOT_CONSIDERED',holidaysBetweenLeave:'NOT_CONSIDERED',futureDatedLeavesAllowed:true,backdatedLeavesAllowed:true,backdatedAllowedUpToDays:30};const num=(label,key,value=p[key]??0,min=0,step=0.01)=>U.field(label,key,value,'number',`min="${min}" max="366" step="${step}"`);U.dialog('Configure leave policy','Changing a baseline does not alter employee entitlements until you assign the policy.',`<h3>General settings</h3><div class="module-form">${U.field('Policy name','name',p.name,'text','required minlength="2" maxlength="80"')}${U.field('Code','code',p.code,'text','required pattern="[A-Z0-9]{1,10}"')}${U.field('Display color','displayColor',p.displayColor,'color')}${U.select('Pay treatment','isPaid',[['true','Paid leave'],['false','Unpaid / LWP']],String(p.isPaid))}${num('Annual quota (days)','leavesAllowedPerYear')}${U.select('Weekends between leave','weekendsBetweenLeave',['NOT_CONSIDERED','CONSIDERED'],p.weekendsBetweenLeave)}${U.select('Holidays between leave','holidaysBetweenLeave',['NOT_CONSIDERED','CONSIDERED'],p.holidaysBetweenLeave)}${U.area('Description','description',p.description||'','maxlength="500"')}${check('Allow during probation','allowedUnderProbation',p.allowedUnderProbation??true)}${check('Allow during notice period','allowedUnderNoticePeriod',p.allowedUnderNoticePeriod??true)}${check('Allow encashment','encashmentEnabled',p.encashmentEnabled)}${num('Minimum balance after encashment','encashmentMinBalance')}${num('Maximum encashment per year','encashmentMaxDays')}${check('Allow carry-forward','carryForwardEnabled',p.carryForwardEnabled)}${num('Maximum carry-forward','maximumCarryForward')}${num('Carry-forward expiry days (0 = end of year)','carryForwardExpiryDays',p.carryForwardExpiryDays??0,0,1)}</div>${note('Leave quotas are allocated annually. Carry-forward and encashment are recorded from Employee balances.')}<h3>Advanced settings</h3><div class="module-form">${U.field('Monthly cap (blank = unlimited)','maxLeavesAllowedInMonth',p.maxLeavesAllowedInMonth??'','number','min="0.5" max="366" step="0.5"')}${U.field('Consecutive cap (blank = unlimited)','continuousLeavesAllowed',p.continuousLeavesAllowed??'','number','min="0.5" max="366" step="0.5"')}${num('Future notice (whole days)','futureDatedAllowedAfterDays',p.futureDatedAllowedAfterDays??0,0,1)}${num('Backdated window (whole days)','backdatedAllowedUpToDays',p.backdatedAllowedUpToDays??0,0,1)}${num('Negative balance floor','negativeBalanceLimit',p.negativeBalanceLimit??0,-366)}${U.field('Next-year application cutoff (optional)','applyLeavesForNextYearTill',p.applyLeavesForNextYearTill?D.date(p.applyLeavesForNextYearTill):'','text','placeholder="DD/MM/YYYY"')}</div><div class="hn-options">${check('Active policy','active',p.active)}${check('Allow negative balance','negativeLeavesAllowed',p.negativeLeavesAllowed)}${check('Allow future dates','futureDatedLeavesAllowed',p.futureDatedLeavesAllowed)}${check('Allow backdated dates','backdatedLeavesAllowed',p.backdatedLeavesAllowed)}</div>${U.area('Audit reason','reason','','required minlength="5" maxlength="500"')}`,async v=>{const payload={...p,...v,version:p.version,isPaid:v.isPaid==='true'};for(const k of ['leavesAllowedPerYear','futureDatedAllowedAfterDays','backdatedAllowedUpToDays','negativeBalanceLimit','encashmentMinBalance','encashmentMaxDays','maximumCarryForward','carryForwardExpiryDays'])payload[k]=Number(v[k]);for(const k of ['maxLeavesAllowedInMonth','continuousLeavesAllowed'])payload[k]=v[k]===''?null:Number(v[k]);for(const k of ['active','negativeLeavesAllowed','futureDatedLeavesAllowed','backdatedLeavesAllowed','allowedUnderProbation','allowedUnderNoticePeriod','encashmentEnabled','carryForwardEnabled'])payload[k]=v[k]==='on';payload.applyLeavesForNextYearTill=v.applyLeavesForNextYearTill?D.isoDate(v.applyLeavesForNextYearTill):null;D.requireValue(!v.applyLeavesForNextYearTill||payload.applyLeavesForNextYearTill,'Enter a valid cutoff date.');await call('/api/admin/leave/policies',payload,'PUT');await saved('Leave policy saved. Employee quotas are unchanged until assigned.');},'Save policy');}
 function adminBalances(){
  const d=data(),availableYears=[...new Set([Number(E.companyDate().slice(0,4)),...d.balances.map(b=>b.year)])].sort((a,b)=>b-a);
  const rows=d.balances.filter(b=>b.year===balanceYear).sort((a,b)=>name(a.employee_id).localeCompare(name(b.employee_id)));
  return `<section class="ap-card"><header class="lb-title"><div><h3>Employee balances</h3><p>Annual quotas, paid days used, reservations and remaining balances.</p></div>
    <div class="module-actions">${btn('Assign leave','assign','','','users')}</div></header>
    ${U.select('Balance year','hnBalanceYear',availableYears.map(year=>[String(year),String(year)]),String(balanceYear))}
    ${rows.length?table(['Employee & policy','Opening','Used','Reserved','Adjustments','Carry-forward','Available','Actions'],rows.map((b,i)=>{
      const policy=d.leaveTypes.find(t=>t.id===b.type_id);
      return [e(name(b.employee_id))+'<small>'+e(policy?.name||b.type_id)+'</small>',b.opening,b.used,b.reserved,b.adjustments,
        b.carry_days?e(b.carry_days+' days · expires '+D.date(b.carry_expires)+(b.expiredCarry?' · '+b.expiredCarry+' expired':'')):'—',
        b.available,b.employee_id===me().id?e('Independent reviewer required'):btn('Manage balance','balance-movement',i,false,'sliders-horizontal')];
    })):note('No employee balances are assigned for this year.')}</section>`;
 }
 const activePolicies=()=>data().leaveTypes.filter(t=>t.active);
 function manual(){
  const endpoint='/api/admin/leave/manual';
  U.dialog('Record Employee Absence / Manual Leave','Record approved leave on behalf of an employee.',`<div class="module-form">
    ${U.employee('Employee','employeeId','',employees.filter(p=>p.id!==me().id&&D.canAdminister(appState.role,me().id,p)))}
    ${U.select('Leave policy','typeId',activePolicies().map(t=>[t.id,t.name+(t.isPaid?' · Paid':' · Unpaid')]))}
    ${U.select('Duration','dayType',[['FULL','Full day(s)'],['FIRST_HALF','First half'],['SECOND_HALF','Second half']])}
    ${U.dateField('From','startDate',E.companyDate())}${U.dateField('To','endDate',E.companyDate())}
    ${U.area('Audit reason','reason','','required minlength="5" maxlength="500"')}</div>`,async v=>{
    const p=await call(endpoint,{...v,preview:true});
    U.dialog('Change Summary Preview','Confirm the approved absence and its effect on the employee’s attendance and balance.',U.details([
      ['Employee',p.employeeName],['Dates',D.date(p.start)+' – '+D.date(p.end)],['Leave days',p.days],
      ['Available balance',p.available===null?'Unpaid':p.available+' → '+p.after+' days'],['Reason',v.reason]
    ]),async()=>saved((await call(endpoint,{...v,...p})).message),'Record approved absence');
  },'Preview absence');
 }
 function balanceMovement(index){
  const d=data(),rows=d.balances.filter(b=>b.year===balanceYear).sort((a,b)=>name(a.employee_id).localeCompare(name(b.employee_id)));
  const b=rows[Number(index)],p=d.leaveTypes.find(t=>t.id===b?.type_id);
  if(!b||!p)return showToast('Refresh the employee balances and try again.','danger');
  const endpoint='/api/admin/leave/balance-movement';
  const choices=[['CREDIT','Credit days'],['DEBIT','Debit days']];
  if(p.encashmentEnabled&&b.employee_id!==me().id)choices.push(['ENCASH','Record encashment']);
  if(p.carryForwardEnabled&&b.year===Number(E.companyDate().slice(0,4))&&!b.carry_days)choices.push(['CARRY_FORWARD','Carry days from previous year']);
  U.dialog('Manage leave balance',name(b.employee_id)+' · '+p.name+' · '+b.year,`<div class="module-form">
    ${U.select('Action','action',choices)}${U.field('Days','days','','number','required min="0.01" max="366" step="0.01"')}
    ${U.area('Audit reason','reason','','required minlength="5" maxlength="500"')}</div>`,async v=>{
    const payload={...v,employeeId:b.employee_id,typeId:p.id,year:b.year};
    const result=await call(endpoint,{...payload,preview:true});
    U.dialog('Change Summary Preview','Review the balance movement before saving.',U.details([
      ['Employee',result.employeeName],['Policy',result.policyName],['Action',choices.find(x=>x[0]===v.action)?.[1]],
      ['Change',result.from+' → '+result.to+' days'],['Carry-forward expiry',result.expires?D.date(result.expires):null],['Reason',v.reason]
    ])+(v.action==='ENCASH'?note('The audited entry records leave days for encashment. Record the corresponding amount in payroll.'):''),async()=>saved((await call(endpoint,{...payload,...result})).message),'Confirm balance movement');
  },'Preview balance movement');
 }
 async function leaveAudit(before){
  const result=await apiRequest('/api/admin/leave/audit'+(before?'?before='+encodeURIComponent(before):''));
  U.dialog('Leave audit history','These entries record policy changes, submissions, decisions and balance movements.',result.entries.length?
    table(['When','Actor','Action','Record','Details'],result.entries.map(r=>{
      const subject=data().requests.find(x=>x.id===r.target)?.employee_id||r.detail.employeeId||r.target;
      const details=Object.entries(r.detail).filter(([,v])=>v!==null&&typeof v!=='object').map(([k,v])=>k.replace(/([A-Z])/g,' $1')+' '+v).join(' · ');
      return [e(stamp(r.at)),e(name(r.actor)),e(r.action.replaceAll('_',' ').toLowerCase()),e(person(subject)?name(subject):r.detail.policy?.name||subject),e(details),];
    }))+ (result.next?btn('Show older entries','leave-audit',result.next,false,'arrow-down'):''):note('No audit entries yet.'));
 }
 function assign(){
  const types=activePolicies().filter(t=>t.isPaid&&t.leavesAllowedPerYear>0);
  if(!types.length){
    leaveTab='policies';
    showLeave('[data-hr-action="policy"]');
    return showToast('Set an annual quota above zero on an active paid policy first.');
  }
  const current=Number(E.companyDate().slice(0,4));
  const staff=employees.filter(p=>p.status==='Active'&&D.canAdminister(appState.role,me().id,p)).sort((a,b)=>a.name.localeCompare(b.name));
  const departments=[...new Set(staff.map(p=>p.department))].sort();
  U.dialog('Assign leave','January to December · Annual paid leave',`<div class="module-form">
    ${U.select('Paid policy','typeId',types.map(t=>[t.id,t.name+' · '+t.leavesAllowedPerYear+' days/year']))}
    ${U.select('Leave year','year',[current,current+1].map(y=>[String(y),'Jan – Dec '+y]),String(leaveTab==='balances'&&balanceYear===current+1?balanceYear:current))}
    ${U.select('Assign to','scope',[['selected','Selected employees'],['department','Department'],['company','All active employees']])}
    <div data-assignment-department hidden>${U.select('Department','department',departments)}</div>
    <label class="wide" data-assignment-employees>Employees<select name="employeeIds" multiple size="6">${staff.map(p=>`<option value="${e(p.id)}">${e(p.name)} · ${e(p.id)} · ${e(p.department)}</option>`).join('')}</select></label></div>
    ${note('Employees who join after January receive leave for their joining month through December, rounded down to the nearest half-day. A July joiner receives 6 of 12 days.')}
    ${U.area('Audit reason','reason','','required minlength="5" maxlength="500"')}`,async(v,form)=>{
    const employeeIds=v.scope==='company'?staff.map(p=>p.id):v.scope==='department'?staff.filter(p=>p.department===v.department).map(p=>p.id):Array.from(form.elements.employeeIds.selectedOptions,x=>x.value);
    const p=types.find(t=>t.id===v.typeId);
    D.requireValue(p&&employeeIds.length,'Choose a paid policy and employees.');
    await previewAssignment(p,{typeId:p.id,employeeIds,year:Number(v.year),policyVersion:p.version,reason:v.reason});
  },'Preview assignment');
 }
 async function previewAssignment(policy,payload){
  const endpoint='/api/admin/leave/assign';
  const {rows}=await apiRequest(endpoint+'/preview',{method:'POST',body:JSON.stringify(payload),signal:AbortSignal.timeout(60000)});
  const missing=rows.filter(r=>r.missing);
  if(missing.length){
    U.dialog('Enter missing joining dates','These dates apply only to this assignment. Saved onboarding dates are used for everyone else.',
      '<div class="module-form">'+missing.map(({id},i)=>U.field(name(id)+' · '+id,'joined'+i,'','date','required max="'+payload.year+'-12-31"')).join('')+'</div>',
      async values=>previewAssignment(policy,{...payload,joiningDates:Object.fromEntries(missing.map(({id},i)=>[id,values['joined'+i]]))}),'Preview assignment');
    return;
  }
  const expectedVersions=Object.fromEntries(rows.map(r=>[r.id,r.version]));
  U.dialog('Review leave assignment',policy.name+' · Jan – Dec '+payload.year+' · '+policy.leavesAllowedPerYear+' days/year',
    table(['Employee','Joined','Months','Previous quota','New quota','Available'],rows.map(r=>[
      e(name(r.id)+' · '+r.id),e(D.date(r.joined)),r.months,r.previous,r.quota,r.available
    ]))+note('The new quota replaces the previous quota. Used days, pending reservations, carry-forward and adjustments are retained.')+note('Reason: '+payload.reason),
    async()=>{
      const result=await apiRequest(endpoint,{method:'POST',body:JSON.stringify({...payload,expectedVersions}),signal:AbortSignal.timeout(60000)});
      balanceYear=payload.year;
      leaveTab='balances';
      await saved(result.message);
    },'Confirm assignment');
 }
 function cycleFields(cycle){
  return U.select('Month','month',Array.from({length:12},(_,i)=>[String(i+1),new Date(2026,i,1).toLocaleDateString('en-GB',{month:'long'})]),String(Number(cycle.slice(5,7))))+
    U.field('Year','year',cycle.slice(0,4),'number','required min="2020" max="2100"');
 }
 function bulkCall(payload){return apiRequest('/api/v1/salary-slips/bulk',{method:'POST',body:JSON.stringify(payload),signal:AbortSignal.timeout(30000)});}
 function preparePayroll(){
  const staff=employees.filter(p=>p.status==='Active'&&D.canAdminister(appState.role,me().id,p));
  U.dialog('Prepare payroll run','Create salary drafts for the selected employees.',`<div class="module-form">
    ${cycleFields(E.companyDate())}<label class="wide">Employees<select name="employees" multiple size="8" required>${staff.map(p=>`<option value="${e(p.id)}">${e(p.name)} · ${e(p.department)}</option>`).join('')}</select></label></div>
    ${note('Select up to 100 employees per run. Existing salary statements are retained. Review each new draft before finalizing.') }`,async(v,form)=>{
    const employeeIds=Array.from(form.elements.employees.selectedOptions,x=>x.value);
    const payload={action:'PREPARE',employeeIds,year:Number(v.year),month:Number(v.month)};
    await saved((await bulkCall(payload)).message);
  },'Prepare salary drafts');
 }
 function finalizePayroll(){
  U.dialog('Finalize payroll run','Select a pay period and review its drafts.',`<div class="module-form">${cycleFields(E.companyDate())}</div>`,async v=>{
    const year=Number(v.year),month=Number(v.month);
    const candidates=data().slips.filter(row=>row.status==='DRAFT'&&row.year===year&&row.month===month&&row.employee_id!==me().id);
    const ready=candidates.filter(row=>row.reviewed);
    if(!ready.length){U.dialog('No reviewed salary drafts',period({year,month}),note('Mark attendance and statutory deductions reviewed in each draft and resolve pending items. Your designated HR reviewer can finalize your own slip.'));return;}
    const options=ready.map(row=>`<option value="${e(row.id)}">${e(row.employeeName)} · ${e(cash(row.net))}</option>`).join('');
    U.dialog('Finalize reviewed salary drafts',period({year,month}),`<label>Salary drafts<select name="slips" multiple size="8" required>${options}</select></label>
      ${note('Choose up to 100 reviewed drafts. Finalization locks all selected statements and queues employee emails. If any draft has changed, the entire selection is kept as drafts.') }`,async(_v,form)=>{
      const ids=new Set(Array.from(form.elements.slips.selectedOptions,x=>x.value));
      const slips=ready.filter(row=>ids.has(row.id)).map(row=>({id:row.id,version:row.version}));
      await saved((await bulkCall({action:'FINALIZE',year,month,slips})).message);
    },'Finalize selected salary slips');
  },'Find reviewed drafts');
 }
 function payout(){
  const endpoint='/api/v1/payroll/payout-export';
  U.dialog('Bank payout CSV','Export positive net pay from finalized salary slips using the current approved bank accounts.',`<div class="module-form">${cycleFields(E.companyDate())}</div>`,async v=>{
    const preview=await call(endpoint,{...v,preview:true});
    const info=U.details([['Employees included',preview.count],['Net payout',cash(preview.total)],['Missing approved bank account',preview.missing.map(p=>p.name).join(', ')||'None']])+
      note('This file contains bank account details. Import the account number column as text to preserve leading zeros. Use the downloaded CSV in your payout workflow.');
    U.dialog('Review bank payout export',period({year:Number(v.year),month:Number(v.month)}),info,preview.count?async()=>{
      const result=await call(endpoint,{...v,fingerprint:preview.fingerprint});
      U.csvDownload('bank-payout-'+v.year+'-'+String(v.month).padStart(2,'0')+'.csv',[
        ['Employee ID','Employee','Account holder','Bank','Account number','IFSC','Net pay (INR)'],...result.rows
      ]);
      U.finish('Payroll payout CSV downloaded.');
    }:null,'Download bank payout CSV');
  },'Preview payout export');
 }
 function salary(){if(!live()||!data())return;const d=data(),slips=d.slips;document.getElementById('payroll').innerHTML=`<div class="hn-stack"><header class="lb-title"><div><span class="ew-eyebrow">Payroll</span><h2>${admin()?'Salary slips':'My salary slips'}</h2><p>Finalized statements stay locked. Each employee receives a private sign-in link.</p></div><div class="module-actions">${admin()?btn('Attendance preview','attendance-preview','','','calculator'):''}${admin()?btn('Prepare salary slip','draft','',true,'file-plus-2')+btn('Prepare payroll run','prepare-payroll','','','list-plus')+btn('Finalize payroll run','finalize-payroll','','','list-checks')+(sa()&&LocalHRMS.data.provider==='SUPABASE'?btn('Bank payout CSV','bank-payout','','','download'):''):''}${btn('Refresh','refresh','','','refresh-cw')}</div></header>${delivery()}<section class="ap-card">${slips.length?table(['Employee','Month','Status','Action'],slips.map(s=>[e(name(s.employee_id)),e(period(s)),U.badge(s.status),btn(s.status==='DRAFT'?'Review draft':'View salary slip','slip',s.id,false,'file-text')])):'<div class="module-empty">'+U.icon('file-text')+'<h3>No salary slips have been published yet.</h3><p>Finalized salary slips will appear here after publication.</p></div>'}</section>${selectedSlip?paper(selectedSlip):''}</div>`;if(selectedId&&!selectedSlip&&!loadingSlip){loadingSlip=true;apiRequest('/api/v1/salary-slips/'+encodeURIComponent(selectedId)).then(r=>{selectedSlip=r;salary();refreshIcons();}).catch(err=>{showToast(err.message,'danger');selectedId=null;}).finally(()=>loadingSlip=false);}}
 function canFinalize(r){return r.employee_id!==me().id&&(sa()||D.canReview(appState.role,me().id,person(r.employee_id)));}
 function paper(r){const s=r.snapshot,rows=items=>Array.from({length:Math.max(7,items.length)},(_,i)=>items[i]?`<tr><td>${e(items[i][0])}</td><td>${cash(items[i][1])}</td></tr>`:'<tr aria-hidden="true"><td>&nbsp;</td><td></td></tr>').join('');return `<section class="ap-card"><div class="lb-title"><div><h3>${e(period(r))} · ${e(s.employeeName)}</h3><p>${r.status==='DRAFT'?'Review all values before finalizing. Drafts are visible to authorized reviewers.':'Finalized on '+stamp(r.finalized_at)}</p></div><div class="module-actions">${r.status==='DRAFT'?(D.canAdminister(appState.role,me().id,person(r.employee_id))?btn('Edit & refresh draft','draft',r.id,false,'square-pen'):'')+(canFinalize(r)?btn('Review finalization','finalize',r.id,true,'lock-keyhole'):note('Your designated HR reviewer can finalize this slip.')):btn('Print salary slip','print',r.id,false,'printer')}</div></div><p class="ep-paper-mobile-hint">Swipe the statement horizontally to view all details.</p><div class="ep-paper-scroller"><article class="ep-payslip-paper" id="hnSlipPaper"><header class="ep-paper-head"><h2>${e(s.companyName||'Digi Rathi')}</h2><p>${e(s.companyAddress||'People & Workplace')}</p></header><h3 class="ep-paper-title">Payslip for the month of ${e(period(r))}</h3>${r.status==='DRAFT'?'<p class="ep-paper-preview">DRAFT · Not a finalized salary slip</p>':''}<div class="ep-paper-details">${[['Name',s.employeeName],['Employee ID',s.employeeId],['Designation',s.designation],['Department',s.department],['Payable days',s.payableDays],['Unpaid leave days',s.lwpDays]].map(([k,v])=>`<dl><div><dt>${e(k)}</dt><dd>${e(v)}</dd></div></dl>`).join('')}</div><div class="ep-paper-pay"><div><table><thead><tr><th>Earnings</th><th>Amount</th></tr></thead><tbody>${rows([...(s.components||[['Monthly salary',s.gross]]),['Bonus',s.bonus],['Reimbursement',s.reimbursement]])}</tbody><tfoot><tr><td>Total earnings</td><td>${cash(s.totalEarnings)}</td></tr></tfoot></table></div><div><table><thead><tr><th>Deductions</th><th>Amount</th></tr></thead><tbody>${rows([['Unpaid leave',s.lwpDeduction],['Late attendance',s.lateDeduction],['PF employee',s.pfEmployee],['ESIC employee',s.esic],['Professional tax',s.professionalTax],['TDS',s.tds],['Other deductions',s.otherDeduction]])}</tbody><tfoot><tr><td>Total deductions</td><td>${cash(s.totalDeductions)}</td></tr></tfoot></table></div></div><div class="ep-paper-net"><div><span>PF employer (separate)</span><span>${cash(s.pfEmployer)}</span></div><div><span>Net pay for the month</span><span>${cash(s.net)}</span></div></div><p class="ep-paper-words">${e(E.rupeesInWords(s.net))}</p><p class="ep-paper-footer">System-generated statement. Does not require a signature. No bank transfer is made by this action.</p></article></div>${r.status==='DRAFT'?note(s.formula+'. Statutory amounts are entered and verified by payroll administrators. Resolve '+s.unresolved+' pending attendance / leave item(s) before finalizing.'):''}</section>`;}
 async function draft(id){let r=id?await apiRequest('/api/v1/salary-slips/'+id):null,s=r?.snapshot||{},cycle=E.companyDate();const number=(label,k)=>U.field(label,k,s[k]??0,'number','required min="0" max="10000000" step="0.01"');U.dialog(r?'Edit salary draft':'Prepare salary draft','Enter reviewed earnings and deductions. This saves a draft; it does not publish or send email.',`<div class="module-form">${r?U.details([['Employee',s.employeeName],['Month',period(r)]]):U.select('Employee','employeeId',[['','Choose an employee'],...employees.filter(p=>D.canAdminister(appState.role,me().id,p)).map(p=>[p.id,p.name+(p.status==='Active'?'':' · Offboarded')])])+U.field('Year','year',cycle.slice(0,4),'number','required min="2020" max="2100"')+U.select('Month','month',Array.from({length:12},(_,i)=>[String(i+1),new Date(2026,i,1).toLocaleDateString('en-GB',{month:'long'})]),String(Number(cycle.slice(5,7))))}${U.field('Monthly gross salary (blank = employee salary)','gross',s.gross??'','number','min="0" max="10000000" step="0.01"')}${number('Bonus','bonus')}${number('Reimbursement','reimbursement')}${number('PF employee','pfEmployee')}${number('PF employer (separate)','pfEmployer')}${number('ESIC employee','esic')}${number('Professional tax','professionalTax')}${number('TDS','tds')}${number('Other deductions','otherDeduction')}</div>${note('Leave and late deductions are calculated from saved records using calendar days. Statutory deductions are not automatically calculated. Review the resulting draft before finalization.')}<div class="hn-options">${check('I reviewed attendance and approved leave for this cycle','attendanceReviewed',false)}${check('I verified earnings and applicable statutory deductions','reviewedStatutory',false)}</div>`,async v=>{const payload={...v,employeeId:r?.employee_id||v.employeeId,year:Number(r?.year||v.year),month:Number(r?.month||v.month),version:r?.version||0,attendanceReviewed:v.attendanceReviewed==='on',reviewedStatutory:v.reviewedStatutory==='on'};if(v.gross==='')delete payload.gross;const result=await call('/api/v1/salary-slips/draft',payload);selectedSlip=result;selectedId=result.id;await saved('Salary draft saved. No email sent.');},'Save & review draft');}
 async function finalize(id){const r=await apiRequest('/api/v1/salary-slips/'+id),s=r.snapshot;U.dialog('Finalize salary slip','This permanently locks the saved statement and queues an email to the employee.',U.details([['Employee',s.employeeName],['Month',period(r)],['Earnings',cash(s.totalEarnings)],['Deductions',cash(s.totalDeductions)],['Net pay',cash(s.net)],['Attendance reviewed',s.attendanceReviewed?'Yes':'No — edit draft first'],['Statutory deductions reviewed',s.reviewedStatutory?'Yes':'No — edit draft first'],['Unresolved attendance / leave items',s.unresolved]])+note('No bank payment is made. Finalization is blocked if source records changed after review.'),async()=>{const result=await call('/api/v1/salary-slips/'+id+'/finalize',{version:r.version});selectedSlip=await apiRequest('/api/v1/salary-slips/'+id);await saved(result.message);},'Finalize & queue salary slip email');}
 function notificationSettings(){if(!live()||!data())return;const d=data(),s=d.notificationSettings,emails=d.emails;const root=document.getElementById('settings');root.querySelector('#hnNotifications')?.remove();root.insertAdjacentHTML('beforeend',`<div id="hnNotifications" class="hn-stack"><section class="ap-card"><header class="lb-title"><div><h3>Attendance review reminders</h3><p>Review punches and leave before salary slips are finalized.</p></div>${sa()?btn('Edit reminder','reminder','','','bell-ring'):''}</header><div class="hn-reminder"><span class="hn-reminder-icon">${U.icon('calendar-clock')}</span><div><strong>${s.enabled?'Every month · '+String(s.hour).padStart(2,'0')+':'+String(s.minute).padStart(2,'0')+' India time':'Reminders paused'}</strong><p>30th of the month · February: last day</p><p>${s.audience==='ALL'?'All active Employees, HR Admins and Super Admins':'Active HR Admins and Super Admins'} with completed account setup and an unfinalized salary slip.</p></div></div>${note(LocalHRMS.data.provider==='SUPABASE'?'Supabase schedules reminder records. The hosted email worker and Gmail configuration are required for delivery. One reminder per employee per month; finalized slips are skipped.':'The local backend must be running. If restarted after the scheduled time, it catches up for the current month. One reminder per employee per month; finalized slips are skipped.')}</section><section class="ap-card"><header class="lb-title"><div><h3>${sa()?'Company email delivery':'My email delivery'}</h3><p>Queued after saved leave events and salary finalization. Failed messages retry automatically up to six attempts.</p></div>${btn('Refresh delivery','refresh','','','refresh-cw')}</header>${emails.length?table(['Notification','Recipient','Status / time','Action'],emails.map(r=>[e(r.kind.replaceAll('_',' ').toLowerCase()),e(r.email),U.badge(r.status)+'<small>'+e(stamp(r.sentAt||r.createdAt))+'</small>'+(r.errorCode?'<small>'+e(r.errorCode)+'</small>':''),r.status==='FAILED'&&sa()?btn('Retry email','retry-email',r.id,false,'rotate-cw'):r.status==='PENDING'?e(LocalHRMS.data.emailStatus?.configured?'Waiting for delivery':'Waiting for Gmail configuration'):'—'])):note('No notifications queued yet. Demo actions do not send emails.')}</section></div>`);}
 function reminder(){const s=data().notificationSettings;U.dialog('Monthly attendance reminder','Day 30, with the last day used in February. All times are India time.',`<div class="module-form">${U.field('Send time','time',String(s.hour).padStart(2,'0')+':'+String(s.minute).padStart(2,'0'),'time','required')}${U.select('Recipients','audience',[['ALL','All active employees and administrators'],['ADMINS','HR Admins and Super Admins only']],s.audience)}</div>${check('Enable monthly reminders','enabled',s.enabled)}${note('Changing the send time does not resend a reminder already queued this month.')}`,async v=>{const [hour,minute]=v.time.split(':').map(Number);await call('/api/v1/notifications/settings',{enabled:v.enabled==='on',audience:v.audience,hour,minute},'PUT');await saved('Monthly attendance reminder settings saved.');},'Save reminder');}
 function printSlip(){const paper=document.getElementById('hnSlipPaper');if(!paper)return;const frame=document.createElement('iframe');frame.title='Print salary slip';frame.className='hn-print-frame';document.body.append(frame);frame.contentDocument.open();frame.contentDocument.write('<!doctype html><html><head><title>Salary slip</title><link rel="stylesheet" href="employee-payroll.css"></head><body>'+paper.outerHTML+'</body></html>');frame.contentDocument.close();frame.onload=()=>{frame.contentWindow.focus();frame.contentWindow.print();setTimeout(()=>frame.remove(),60000);};}
 function attendancePreview(){const today=E.companyDate();U.dialog('Attendance deduction preview','Read-only estimate from saved attendance. This does not finalize salary slips.',`<div class="module-form">${U.field('Year','year',today.slice(0,4),'number','required min="2020" max="2100"')}${U.select('Month','month',Array.from({length:12},(_,i)=>[String(i+1),new Date(2026,i,1).toLocaleDateString('en-GB',{month:'long'})]),String(Number(today.slice(5,7))))}</div>`,async v=>{const result=await apiRequest('/api/v1/payroll/attendance-preview?year='+Number(v.year)+'&month='+Number(v.month));U.dialog('Attendance deduction preview',period(result),table(['Employee','Monthly gross','Late days','Late LOP days','Deduction'],result.items.map(r=>[e(r.name),cash(r.monthlyGross),r.lateDays,r.deductionDays,cash(r.lateDeduction)]))+note('Monthly gross ÷ calendar days × late loss-of-pay days. This preview excludes approved leave dates and does not calculate statutory deductions or make payments.'));},'Calculate preview');}
 const actions={
   'leave-tab':id=>{
     if(!admin())return;
     if(id==='personal'||leaveTab==='personal')resetRequests(id==='personal'?'MINE':'ALL');
     leaveTab=id;showLeave('.lv-tabs [aria-pressed="true"]');
   },
   'leave-filter':id=>{resetRequests(id);showLeave('.lv-cards [aria-pressed="true"]');},
   'leave-reset':()=>{resetRequests();showLeave('#hnLeaveSearch');},
   'leave-page':id=>{page=Number(id);showLeave('#hnLeaveSearch');document.getElementById('lvResults').scrollIntoView({block:'nearest'});},
   'leave-review':()=>{
   if(!admin()||!canAccess('leave'))return;
   syncUser();resetRequests('REVIEW');setView('leave');
   document.getElementById('hnLeaveSearch')?.closest('section')?.scrollIntoView();
 },'prepare-payroll':preparePayroll,'finalize-payroll':finalizePayroll,'bank-payout':payout,manual,'balance-movement':balanceMovement,'leave-audit':leaveAudit,'attendance-preview':attendancePreview,apply,review,cancel,policy,assign,reminder,draft,finalize,'view-leave':viewLeave,slip:async id=>{selectedId=id;selectedSlip=await apiRequest('/api/v1/salary-slips/'+id);salary();refreshIcons();},refresh:async()=>{await LocalHRMS.reload();if(selectedSlip)selectedSlip=await apiRequest('/api/v1/salary-slips/'+selectedSlip.id);renderAll();showToast('Saved records and email status refreshed.');},settings:()=>setView('settings'),'retry-email':async id=>{await call('/api/v1/notifications/'+id+'/retry',{});await LocalHRMS.reload();renderAll();showToast('Failed email queued for another delivery attempt.');},print:printSlip};
 document.addEventListener('click',async ev=>{const b=ev.target.closest('[data-hr-action]');if(!b||!live())return;b.disabled=true;try{await actions[b.dataset.hrAction]?.(b.dataset.id);}catch(err){showToast(err.message,'danger');}finally{b.disabled=false;}});
 document.addEventListener('input',ev=>{if(ev.target.id==='hnLeaveSearch'){search=ev.target.value;page=0;document.getElementById('lvResults').innerHTML=requestResults();refreshIcons();}});
 document.addEventListener('change',ev=>{if(ev.target.name==='hnBalanceYear'){balanceYear=Number(ev.target.value);leave();refreshIcons();}if(ev.target.name==='scope'&&ev.target.form?.querySelector('[data-assignment-employees]')){ev.target.form.querySelector('[data-assignment-employees]').hidden=ev.target.value!=='selected';ev.target.form.querySelector('[data-assignment-department]').hidden=ev.target.value!=='department';}if(ev.target.name==='hnLeaveStatus'){status=ev.target.value;page=0;showLeave('[name=hnLeaveStatus]');}if(ev.target.name==='hnMonth'){month=ev.target.value;page=0;showLeave('[name=hnMonth]');}});
 const oldLeave=window.renderLeave,oldPayroll=window.renderPayroll,oldSuite=window.renderPayrollSuite,oldSettings=window.renderSettings;
 window.renderLeave=(...v)=>live()?leave():oldLeave?.(...v);window.renderPayroll=(...v)=>live()?salary():oldPayroll?.(...v);window.renderPayrollSuite=(...v)=>live()?salary():oldSuite?.(...v);window.renderSettings=(...v)=>{oldSettings?.(...v);notificationSettings();};
 function render(){if(!live())return;if(appState.activeView==='leave')leave();if(appState.activeView==='payroll')salary();if(appState.activeView==='settings')notificationSettings();refreshIcons();}
 const oldView=window.setView,oldAll=window.renderAll;window.setView=function(...v){oldView.apply(this,v);render();};window.renderAll=function(...v){oldAll.apply(this,v);render();};
})();
