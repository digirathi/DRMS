/* Real local accounts and attendance. Other HR modules remain explicitly disconnected. */
(() => {
  'use strict';
  const D=HRDomain,E=EmployeeDomain,P=AttendancePolicy,U=HRWorkspaceUI,e=escapeHtml;
  let shiftRecord=null;
  let data=null,busy=false,attendanceDestination=null,payMonth=Number(E.companyDate().slice(5,7)),payYear=Number(E.companyDate().slice(0,4)),preview=null;
  const live=()=>!!appState.backendUser&&!appState.isMockBypass,admin=()=>['Super Admin','HR Admin'].includes(appState.role),me=()=>currentUser(),person=()=>employees.find(x=>x.id===me().id);
  const button=(text,action,primary=false,id='',icon='')=>`<button type="button" class="${primary?'primary':'secondary'}-button" data-local-action="${action}" data-id="${e(id)}" ${busy?'disabled':''}>${icon?U.icon(icon):''}${e(text)}</button>`;
  const cash=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(n||0),dt=v=>v?D.date(E.companyDate(v))+' · '+E.companyTime(v):'—';
  const table=(headers,rows)=>`<div class="lb-table">${U.table(headers,rows.map(U.row))}</div>`;
  const message=(title,text)=>`<section class="ap-card"><h3>${e(title)}</h3><p class="lb-notice">${e(text)}</p></section>`;
  async function reload(){
    const id=me().id;const loaded=await apiRequest('/api/v1/local/bootstrap');if(appState.backendUser&&me().id!==id)throw Error('The signed-in account changed. Refresh this page.');data=loaded;window.LocalHRMS.data=data;
    for(const c of data.corrections)if(c.status==='PENDING_REVIEW')data.records.filter(r=>r.employeeId===c.employee_id&&r.date===c.date).forEach(r=>r.correctionStatus='PENDING_REVIEW');
    employees.splice(0,employees.length,...data.employees);appState.currentEmployee=employees.find(x=>x.id===appState.backendUser.employeeCode);
    if(appState.currentEmployee){
      appState.backendUser.displayName=appState.currentEmployee.name;
      appState.currentEmployee.avatar=data.extra?.directory?.find(p=>p.id===id)?.avatar||data.identity?.avatar||'';
      window.updateProfile?.();
    }
    appState.attendanceHistory=data.records;appState.attendanceLatePolicy=data.policy;appState.officeSettings=data.office;appState.weekendSchedules=data.weekendSchedules;
    // Never carry sample leave, notifications or company values into a real session.
    leaveStore.requests=data.hr?.requests||[];leaveStore.leaveTypes=data.hr?.leaveTypes||[];leaveStore.holidays=data.extra?.holidays||data.holidays||[];leaveStore.balances=data.hr?.balances||[];notifications.splice(0,notifications.length,...notifications.filter(n=>n.clockEmployee===id&&n.roles.includes(appState.role))); appState.companySettings=null;appState.departments=[];
    shiftRecord=await apiRequest('/api/v1/attendance/today');applyAttendanceState(shiftRecord);preview=null;
    void checkClockAlert();
  }
  async function run(fn){if(busy)return;busy=true;try{await fn();}catch(err){showToast(err.message,'danger');const box=document.getElementById('lbStatus');if(box)box.textContent=err.message;}finally{busy=false;if(live())renderAll();}}
  function breakTime(){
    const total=(shiftRecord?.breaks||[]).reduce((sum,b)=>sum+Math.max(0,(b.end?Date.parse(b.end):Date.now())-Date.parse(b.start)),0);
    return D.clock(Math.floor(total/60000))+':'+String(Math.floor(total/1000)%60).padStart(2,'0');
  }
  async function changeBreak(action){
    const shift=shiftRecord;
    if(!shift?.id||shift.employeeId!==me().id)return;
    try{
      const saved=await apiRequest('/api/v1/attendance/break',{method:'POST',body:JSON.stringify({shiftId:shift.id,count:shift.breaks?.length||0,action})});
      if(me().id!==saved.employeeId)return;
      shiftRecord=saved;
      showToast(action==='IN'?'Break started.':'Break ended.');
    }catch(error){await reload();throw error;}
  }
  function clockCard(){
    const breaks=shiftRecord?.employeeId===me().id?shiftRecord.breaks||[]:[];
    const last=breaks.at(-1),onBreak=last&&!last.end&&!appState.clockOutTime;
    const p=person(),r={date:appState.attendanceDate,checkInAt:appState.clockInTime,checkOutAt:appState.clockOutTime,mode:appState.wfh?'WFH':'OFFICE'},s=E.attendance(r,{shiftValue:p?.shift,fullLeave:data?.hr?.absences.some(x=>x.employee_id===me().id&&x.date===E.companyDate())}),enabled=action=>!busy&&(action==='in'?s.canIn:s.canOut),b=(text,action,on,primary,ico)=>button(text,action,primary,'',ico).replace('<button ',`<button ${on?'':'disabled '} `);
    return `<section class="ew-card ew-clock" aria-label="My attendance"><header class="ew-clock-head"><div><span class="ew-eyebrow">My attendance · ${e(p?.name||me().name)}</span><h3>${e(p?.shift||'Shift not assigned')}</h3></div></header><div class="ew-time" id="lbDuration">${s.timer}</div><p class="ew-clock-caption">${s.state==='ACTIVE'?(onBreak?'On break since '+E.companyTime(last.start):'Shift in progress'):s.state==='COMPLETE'?'Shift completed':s.state==='MISSING_OUT'?'Missing clock-out · request a correction':s.state==='LEAVE'?'On approved full-day leave':'Ready for your workday'}</p>${breaks.length?'<p class="ew-clock-caption">Total break time · <strong id="lbBreakTime">'+breakTime()+'</strong></p>':''}<div class="ew-punches"><div><span>Clock-in</span><strong>${E.companyTime(r.checkInAt)}</strong></div><div><span>Clock-out</span><strong>${E.companyTime(r.checkOutAt)}</strong></div></div><div class="module-actions">${b('Clock in · WFO','in-office',enabled('in'),true,'building-2')}${b('Clock in · WFH','in-wfh',enabled('in'),false,'house')}${s.canOut?b(onBreak?'Break Out':'Break In',onBreak?'break-out':'break-in',enabled('out'),onBreak,onBreak?'play':'coffee'):''}${b('Clock out','out',enabled('out'),s.canOut&&!onBreak,'log-out')}${button('Request correction','correction',false,'','square-pen')}</div><p class="ew-footnote">Company time · India. WFO requires the configured office checks. Punch times come from the server.</p><p id="lbStatus" class="lb-error" role="status"></p></section>`;
  }
  function companyOverview({awaitingLeave,awaitingCorrections,pendingBank,drafts}){
    const now=Date.now(),today=E.companyDate(now),active=employees.filter(p=>p.status==='Active');
    const holiday=leaveStore.holidays.find(h=>h.isActive!==false&&D.isoDate(h.date)===today);
    const off=holiday||D.weekOff(today,data.weekendSchedules);
    const punches=new Map(),fullLeave=new Set(),partialLeave=new Set();
    const underReview=new Set(data.corrections.filter(c=>c.date===today&&c.status==='PENDING_REVIEW').map(c=>c.employee_id));
    for(const r of data.records){
      if(r.date!==today)continue;
      if(r.status==='ON_LEAVE')fullLeave.add(r.employeeId);
      else if(r.checkInAt||r.clockIn)punches.set(r.employeeId,r);
    }
    for(const r of data.hr.requests){
      if(['APPROVED','CANCELLATION_REQUESTED'].includes(r.status)&&r.dates?.includes(today)){
        (r.day_type==='FULL'?fullLeave:partialLeave).add(r.employee_id);
      }
    }
    let office=0,home=0,late=0,absent=0,waiting=0,onLeave=0,halfDays=0;
    for(const p of active){
      const row=punches.get(p.id);
      if(fullLeave.has(p.id)){onLeave++;continue;}
      if(partialLeave.has(p.id))halfDays++;
      if(!row){
        if(!off&&!underReview.has(p.id)&&!partialLeave.has(p.id)){
          const shift=E.shift(today,p.shift);
          if(shift&&now>=shift.end)absent++;
          else waiting++;
        }
        continue;
      }
      if(row.mode==='WFH')home++;
      else office++;
      if(!off&&!partialLeave.has(p.id)&&row.correctionStatus!=='PENDING_REVIEW'){
        const status=P.dayStatus(row,data.policy||P.defaults,row.shift||p.shift);
        if(status.complete&&status.late)late++;
      }
    }
    const [year,month]=today.split('-').map(Number);
    const cycle=data.hr.slips.filter(s=>Number(s.year)===year&&Number(s.month)===month);
    const finalized=new Set(cycle.filter(s=>s.status==='FINALIZED').map(s=>s.employee_id));
    const finalizedCount=active.filter(p=>finalized.has(p.id)).length;
    const period=new Date(year,month-1,1).toLocaleDateString('en-GB',{month:'short',year:'numeric'});
    let payroll='In progress';
    if(!cycle.length)payroll='Not started';
    else if(cycle.every(s=>s.status==='DRAFT'))payroll='Draft';
    else if(finalizedCount===active.length&&finalizedCount>0&&cycle.every(s=>s.status==='FINALIZED'))payroll='Finalized';
    const cards=[
      ['Total employees',active.length,'Active accounts','users','primary','employees'],
      ['Present today',office+home,off?'Day off · recorded punches':waiting+' yet to clock in','user-check','success','attendance'],
      ['Absent today',absent,off?(holiday?.name||'Weekly day off'):'No clock-in by shift end','user-x','danger','attendance'],
      ['On leave today',onLeave+halfDays,halfDays?onLeave+' full day · '+halfDays+' half day':'Approved full days','calendar-days','warning','leave'],
      ['In office today',office,'Office clock-ins','building-2','primary','attendance'],
      ['WFH today',home,'Remote clock-ins','house','primary','attendance'],
      ['Late today',late,'Confirmed after clock-out','clock-3','warning','attendance'],
      ['Payroll status',payroll,period+' · '+finalizedCount+'/'+active.length+' finalized','wallet',payroll==='Finalized'?'success':'primary','payroll']
    ];
    const queue=[
      ['Pending leaves',awaitingLeave,'calendar-clock','leave-review'],
      ['Attendance corrections',awaitingCorrections,'clock-alert','corrections'],
      ['Salary drafts',drafts,'file-text','payroll']
    ];
    const shortcuts=[
      ['Onboard employee','user-plus','local','onboard'],
      ['Team attendance','calendar-check','admin','attendance'],
      ['Manage employees','users','admin','employees'],
      ['Prepare payroll','banknote','hr','prepare-payroll'],
      ['Add holiday','calendar-plus','sb','holiday'],
      ['View reports','chart-column','admin','reports']
    ];
    if(data.provider==='SUPABASE'&&data.extra){
      queue.push(['Bank changes',pendingBank,'landmark','bank']);
      shortcuts.push(['Employee directory','contact-round','admin','directory'],['Register asset','package-plus','sb','asset-new']);
      const available=(data.extra.assets||[]).filter(a=>a.status==='Available').length;
      const tickets=(data.extra.tickets||[]).filter(t=>['Open','In progress'].includes(t.status)).length;
      shortcuts.push(['Available assets ('+available+')','package','admin','assets'],['Unresolved tickets ('+tickets+')','life-buoy','admin','tickets']);
    }
    const icon=(name,tone='primary')=>`<span class="sa-icon sa-${tone}" aria-hidden="true">${U.icon(name)}</span>`;
    return `<section class="sa-stats" aria-label="Company overview">
      ${cards.map(([label,value,detail,symbol,tone,action])=>`
        <button type="button" class="sa-stat" data-admin-action="${action}">
          ${icon(symbol,tone)}<span>${e(label)}</span>
          <strong${typeof value==='string'?' class="sa-status"':''}>${e(value)}</strong>
          <small>${e(detail)}</small>
        </button>`).join('')}
    </section>
    <div class="sa-tools">
      <section class="sa-panel"><h3>Quick actions</h3><div class="sa-shortcuts">
        ${shortcuts.map(([label,symbol,source,action])=>`
          <button type="button" data-${source}-action="${action}">${icon(symbol)}<span>${e(label)}</span>${U.icon('arrow-up-right')}</button>`).join('')}
      </div></section>
      <section class="sa-panel"><h3>Needs review</h3><div class="sa-queue">
        ${queue.map(([label,count,symbol,action])=>`
          <button type="button" data-${action==='leave-review'?'hr':'admin'}-action="${action}">${U.icon(symbol)}<span>${e(label)}</span><strong class="${count?'sa-warning':''}">${count}</strong>${U.icon('chevron-right')}</button>`).join('')}
      </div></section>
    </div>`;
  }
  document.addEventListener('click',event=>{
    const action=event.target.closest('[data-admin-action]')?.dataset.adminAction;
    if(!action||!live()||!admin()||busy)return;
    const destinations={corrections:'attendance',bank:'payroll'};
    const view=destinations[action]||action;
    if(!canAccess(view))return;
    if(view==='attendance')attendanceDestination=action==='corrections'?'requests':'records';
    setView(view);
    if(action==='corrections')document.getElementById('lbCorrections')?.scrollIntoView();
    if(action==='bank')document.getElementById('sbBankRequests')?.scrollIntoView();
  });
  function adminOverview(){
    if(!admin()||!data)return '';
    const staff=new Map(employees.map(p=>[p.id,p])),actor=me().id;
    const eligible=id=>D.canReview(appState.role,actor,staff.get(id));
    const awaitingLeave=data.hr.requests.filter(r=>['PENDING_APPROVAL','CANCELLATION_REQUESTED'].includes(r.status)&&eligible(r.employee_id)).length;
    const awaitingCorrections=data.corrections.filter(r=>r.status==='PENDING_REVIEW'&&eligible(r.employee_id)).length;
    const pendingBank=data.extra?.bankRequests?.filter(r=>r.status==='PENDING'&&eligible(r.employee_id)).length||0;
    const drafts=data.hr.slips.filter(r=>r.status==='DRAFT').length;
    return companyOverview({awaitingLeave,awaitingCorrections,pendingBank,drafts});
  }
  let planDay='',planDept='',dayOnly=false;
  const leaveStatus={PENDING_APPROVAL:'Requested',APPROVED:'Approved',CANCELLATION_REQUESTED:'Approved · cancellation requested'};
  function attendanceAlerts(){
    const staff=new Map(employees.map(p=>[p.id,p]));
    const alerts=[];
    for(const r of data.records){
      const p=staff.get(r.employeeId);
      if(p?.status!=='Active'||(!admin()&&p.id!==me().id)||!r.checkInAt||r.checkOutAt||r.clockOut)continue;
      const shift=E.shift(r.date,r.shift||p.shift);
      const started=E.timestamp(r.checkInAt);
      if(started===null||Date.now()<=(shift?.end??started+86400000))continue;
      const pending=data.corrections.some(c=>c.employee_id===p.id&&c.date===r.date&&c.status==='PENDING_REVIEW');
      const own=p.id===me().id;
      alerts.push(`<li><span><strong>${own?'Your shift':e(p.name)}</strong> · ${D.date(r.date)} · In ${E.companyTime(started)}</span>
        ${pending?'<span>Correction pending</span>':own&&Date.now()-started>86400000?button('Request correction','missing-correction',false,r.id):own?'<span>Clock out when finished</span>':'<span>Shift still open</span>'}</li>`);
    }
    if(!alerts.length)return '';
    return `<section class="ap-card dp-alert"><header class="lb-title"><h3>Missing clock-outs · ${alerts.length}</h3>
      ${button('View attendance','attendance')}</header><ul class="dp-list">${alerts.join('')}</ul></section>`;
  }
  function planningCard(){
    const plan=data.planning,today=E.companyDate();
    if(!plan||(!admin()&&person()?.role!=='Team Lead'))return '';
    if(!planDay||planDay<today)planDay=today;
    if(!admin()||!plan.departments.some(g=>g.department===planDept))planDept='';
    const scope=row=>!planDept||row.department===planDept;
    const groups=plan.departments.filter(scope);
    const rows=plan.leave.filter(scope),byDay=new Map();
    for(const row of rows)for(const date of row.dates){
      if(!byDay.has(date))byDay.set(date,[]);
      byDay.get(date).push(row);
    }
    const month=planDay.slice(0,7),first=month+'-01',start=new Date(first+'T00:00:00Z');
    const days=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate();
    const selected=byDay.get(planDay)||[],approved=selected.filter(r=>r.status!=='PENDING_APPROVAL');
    const holiday=leaveStore.holidays.find(h=>h.isActive!==false&&D.isoDate(h.date)===planDay);
    const off=holiday||D.weekOff(planDay,data.weekendSchedules);
    const calendar=Array.from({length:days},(_,i)=>{
      const day=E.addDays(first,i),list=byDay.get(day)||[];
      const pending=list.filter(r=>r.status==='PENDING_APPROVAL').length,accepted=list.length-pending;
      return `<button type="button" data-plan-day="${day}" aria-pressed="${day===planDay}" aria-label="${D.date(day)}, ${accepted} approved, ${pending} requested"
        ${day<today?'disabled':''} ${i?'':'style="grid-column-start:'+((start.getUTCDay()+6)%7+1)+'"'}>${i+1}
        <span>${accepted?'<i class="dp-approved"></i>':''}${pending?'<i class="dp-requested"></i>':''}</span></button>`;
    }).join('');
    const counts=groups.map(g=>{
      const total=g.count+g.starts.filter(d=>d<=planDay).length;
      const away=approved.filter(r=>r.department===g.department);
      const available=half=>off?0:Math.max(0,total-away.filter(r=>r.day_type==='FULL'||r.day_type===half).length);
      return `<li><span>${e(g.department)}</span><strong>${available('FIRST_HALF')} / ${total}</strong><strong>${available('SECOND_HALF')} / ${total}</strong></li>`;
    }).join('');
    const list=dayOnly?selected:rows;
    const events=plan.events.filter(scope);
    const reviews=admin()?employees.filter(p=>p.status==='Active'&&scope(p)&&p.probationUntil&&p.probationReviewedUntil!==p.probationUntil&&p.probationUntil<=E.addDays(today,29))
      .sort((a,b)=>a.probationUntil.localeCompare(b.probationUntil)):[];
    return `<section class="ap-card dp-planning">
      <header class="lb-title"><div><h3>Department availability</h3><p>Planned coverage after approved leave · India time</p></div>
      ${admin()?'<label>Department <select id="dpDepartment"><option value="">All departments</option>'+plan.departments.map(g=>'<option '+(g.department===planDept?'selected':'')+' value="'+e(g.department)+'">'+e(g.department)+'</option>').join('')+'</select></label>':e(person().department)}</header>
      <div class="dp-columns"><div>
        <div class="dp-month"><input type="month" aria-label="Leave calendar month" id="dpMonth" min="${today.slice(0,7)}" value="${month}">
        <button type="button" class="secondary-button" data-plan-day="${today}">Today</button></div>
        <div class="dp-grid" aria-label="Department leave calendar">${['Mo','Tu','We','Th','Fr','Sa','Su'].map(d=>'<small>'+d+'</small>').join('')}${calendar}</div>
        <p class="dp-key"><i class="dp-approved"></i> Approved <i class="dp-requested"></i> Requested</p>
      </div><div><h4>Available on ${D.date(planDay)}</h4>
        <p>${off?e(holiday?.name||'Weekly day off'):selected.length-approved.length+' requested · '+approved.length+' approved'}</p>
        <ul class="dp-list dp-counts"><li><span>Department</span><span>First half</span><span>Second half</span></li>${counts}</ul>
        <p>Counts show available staff out of active staff. Pending requests do not reduce coverage.</p>
      </div></div>
      <header class="lb-title"><h3>${dayOnly?'Leave on '+D.date(planDay):'Upcoming department leave'}</h3>
        ${dayOnly?'<button type="button" class="secondary-button" data-plan-all>All upcoming</button>':''}</header>
      ${list.length?table(['Employee','Dates','Status'],list.map(r=>[
        e(r.name)+(admin()?'<small> · '+e(r.department)+'</small>':''),
        D.date(r.start_date)+(r.end_date===r.start_date?'':' – '+D.date(r.end_date))+
        (r.day_type==='FIRST_HALF'?' · First half':r.day_type==='SECOND_HALF'?' · Second half':''),
        e(leaveStatus[r.status])])):'<p>No requests or approved leave for this selection.</p>'}
      <div class="dp-columns"><div><h3>Birthdays &amp; work anniversaries</h3><p>Next 30 days</p>
        ${events.length?'<ul class="dp-list">'+events.map(r=>'<li><span>'+e(r.name)+' · '+r.kind+'</span><strong>'+D.date(r.day)+'</strong></li>').join('')+'</ul>':'<p>No upcoming events recorded.</p>'}</div>
      ${admin()?`<div><h3>Probation &amp; confirmation reviews</h3><p>Past end dates and the next 30 days</p>
        ${reviews.length?'<ul class="dp-list">'+reviews.map(p=>'<li><span>'+e(p.name)+' · '+D.date(p.probationUntil)+'</span>'+(p.id!==me().id&&D.canAdminister(appState.role,me().id,p)?button('Review','review-probation',false,p.id):'<span>Independent review</span>')+'</li>').join('')+'</ul>':'<p>No reviews due.</p>'}</div>`:''}</div>
    </section>`;
  }
  function reviewProbation(id){
    const employee=employees.find(p=>p.id===id);
    if(!employee||!admin()||id===me().id||!D.canAdminister(appState.role,me().id,employee))return;
    U.dialog('Review probation',employee.name+' · '+employee.department,
      U.details([['Probation ends',D.date(employee.probationUntil)]])+
      '<p>Marking this review complete clears the reminder for this date. Employment status and the probation date stay unchanged.</p>'+
      button('Edit employment dates','edit-employee',false,id),async()=>{
        await apiRequest('/api/v1/employees/'+encodeURIComponent(id)+'/probation-review',{method:'POST',body:JSON.stringify({until:employee.probationUntil})});
        await reload();U.finish('Probation review recorded.');renderAll();
      },'Mark reviewed');
  }
  function refreshPlanning(focus){
    const root=document.querySelector('#dashboard .dp-planning');
    if(!root||!live())return;
    root.outerHTML=planningCard();
    document.querySelector('#dashboard .dp-planning '+focus)?.focus({preventScroll:true});
  }
  document.addEventListener('click',event=>{
    const btn=event.target.closest('#dashboard [data-plan-day],#dashboard [data-plan-all]');
    if(!btn)return;
    dayOnly=!!btn.dataset.planDay;
    if(dayOnly)planDay=btn.dataset.planDay;
    refreshPlanning('.dp-grid [aria-pressed="true"]');
  });
  document.addEventListener('change',event=>{
    const field=event.target;
    if(field.id==='dpDepartment')planDept=field.value;
    else if(field.id==='dpMonth'&&field.value&&field.validity.valid){
      planDay=field.value===E.companyDate().slice(0,7)?E.companyDate():field.value+'-01';
      dayOnly=true;
    }else return;
    refreshPlanning('#'+field.id);
  });
  function dashboard(){
    if(!live()||!data)return;
    const user=me(),isAdmin=admin(),cloud=data.provider==='SUPABASE';
    const own=data.records.filter(x=>x.employeeId===user.id);
    const pending=data.corrections.filter(x=>x.employee_id===user.id&&x.status==='PENDING_REVIEW').length;
    const personal=[['Recorded days',own.length],['Pending corrections',pending],['Confirmed late days this month',window.employeeAttendancePolicySummary?.().lateDays||0]];
    document.getElementById('dashboard').innerHTML=`
      <div class="employee-workspace lb-stack${isAdmin?' sa-dashboard':''}">
        <header class="lb-title">
          <div>${isAdmin?`<div class="sa-greeting">
              ${person()?.avatar?'<img alt="" src="'+e(person().avatar)+'">':''}
              <h2>Hello, ${e(user.name)}</h2><span class="sa-role">${e(appState.role)}</span>
            </div>`:`<span class="ew-eyebrow">${cloud?'DigiRathi HRMS':'Local HRMS'} · ${e(person()?.role||appState.role)}</span>
            <h2>Hello, ${e(user.name.split(' ')[0])}</h2>`}
            <p>${D.date(E.companyDate())} · ${isAdmin?e(data.extra?.company?.name||data.identity?.company?.name||'Company overview')+' · India time':cloud?'Records are saved in Supabase.':'Attendance is saved in your local database.'}</p>
          </div>
          <div class="module-actions">
            ${button('Refresh records','refresh',false,'','refresh-cw')}
            ${button('Sign out','logout',false,'','log-out')}
          </div>
        </header>
        ${isAdmin?adminOverview():''}
        ${clockCard()}
        ${attendanceAlerts()}
        ${planningCard()}
        <div class="module-metrics">${personal.map(([a,b])=>`<div class="module-metric"><span>${e(a)}</span><strong>${b}</strong></div>`).join('')}</div>
        ${isAdmin?'':adminOverview()+`<section class="ap-card"><h3>Your next steps</h3><div class="module-actions">${button('Open attendance','attendance',true,'','calendar-clock')}${admin()?button('Manage employee accounts','employees',false,'','users'):''}</div><p class="lb-notice">Accounts, attendance policies, clock-ins and correction decisions are saved. Leave applications, review decisions and published salary slips are saved. Email delivery status is available in Settings.</p></section>`}
      </div>`;
  }
  function attendance(){
    if(!live())return;
    AttendancePage.mount(document.getElementById('attendance'),{
      data,staff:employees,actor:me().id,role:appState.role,policies:renderAttendancePolicies,
      button,correction,destination:attendanceDestination
    });
    attendanceDestination=null;
  }
  function welcomeStatus(status,errorCode){
    if(errorCode==='SMTP_AUTH_FAILED')return 'Gmail authentication failed';
    if(errorCode==='SMTP_DELIVERY_FAILED')return status==='PENDING'?'Delivery failed · retry pending':'Welcome email failed';
    return {SENT:'Accepted by Gmail',FAILED:'Welcome email failed',SENDING:'Sending',PENDING:'Queued for delivery',NOT_CONFIGURED:'Gmail not configured'}[status]||'Welcome email not sent';
  }
  function mailConfigurationIssues(status){
    const issues=status?.issues||[];
    return issues.length?`<ul>${issues.map(issue=>`<li>${e(issue)}</li>`).join('')}</ul>`:'';
  }
  const accessOptions=()=>[['EMPLOYEE','Employee'],['TEAM_LEAD','Team Lead'],...(appState.role==='Super Admin'?[['HR_ADMIN','HR']]:[])];
  function editEmployee(id){
    const target=employees.find(p=>p.id===id);
    if(!target||!D.canAdminister(appState.role,me().id,target))return;
    const superAdmin=appState.role==='Super Admin';
    const optionalDate=(label,key,value)=>U.field(label,key,value?D.date(value):'','text','placeholder="DD/MM/YYYY" inputmode="numeric" maxlength="10"');
    U.dialog('Edit employee profile',target.name,`<div class="module-form">
      ${U.field('Full name','name',target.name,'text','required minlength="2" maxlength="100"')}
      ${U.field('Official email','email',target.email,'email',superAdmin?'required maxlength="254"':'readonly')}
      ${U.field('Designation','designation',target.designation,'text','required maxlength="100"')}
      ${U.field('Department','department',target.department,'text','required maxlength="100"')}
      ${U.field('Assigned shift','shift',target.shift,'text','required maxlength="60"')}
      ${U.field('Calling number','phone',target.phone||'','tel','maxlength="25"')}
      ${U.field('Monthly gross salary (₹)','monthlyGross',target.monthlyGross,'number','required min="0" max="10000000" step="0.01"')}
      ${target.role!=='Super Admin'?U.select('Access role','role',accessOptions(),D.adminRole(target.role)):''}
      ${optionalDate('Probation through','probationUntil',target.probationUntil)}
      ${optionalDate('Notice period from','noticeStart',target.noticeStart)}
      ${optionalDate('Notice period through','noticeEnd',target.noticeEnd)}
      ${U.area('Audit reason','reason','','required minlength="5" maxlength="500"')}</div>`,async v=>{
      await apiRequest('/api/v1/employees/'+encodeURIComponent(id),{method:'PUT',body:JSON.stringify({...v,version:target.version})});
      await reload();U.finish('Employee profile saved.');renderAll();
    },'Save employee profile');
  }
  function accessActions(p){
    if(appState.role!=='Super Admin'||p.id===me().id)return '';
    return button(p.status==='Active'?'Offboard':'Reactivate',p.status==='Active'?'offboard':'reactivate',false,p.id,p.status==='Active'?'user-minus':'user-round-check');
  }
  function accountAccess(id,action){
    const target=employees.find(p=>p.id===id);
    if(!target)return showToast('Refresh the employee accounts and try again.','danger');
    const [title,description]={OFFBOARD:['Offboard employee','Sign-in and existing sessions will end. Attendance, payroll and other HR records are retained.'],
      REACTIVATE:['Reactivate employee','Restore sign-in and workspace access with this employee’s current role.']}[action];
    U.dialog(title,target.name,U.details([['Employee',target.name],['Current access',target.role],['Status',target.status]])+
      '<p class="lb-notice">'+e(description)+'</p>'+U.area('Audit reason','reason','','required minlength="5" maxlength="500"'),async v=>{
      await apiRequest('/api/v1/employees/'+encodeURIComponent(id)+'/access',{method:'PUT',body:JSON.stringify({...v,action,version:target.version})});
      await reload();U.finish('Account access updated for '+target.name+'.');renderAll();
    },title);
  }
  const accountStatus=p=>p.status!=='Active'?'Offboarded':p.accountState==='ACTIVE'?'Active':'Pending setup';
  const grossFormat=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
  function accountRow(p,actor){
    const status=accountStatus(p),manage=D.canAdminister(appState.role,actor,p);
    const pending=status==='Pending setup',department=p.dept||p.department||'Unassigned';
    const initials=p.name.trim().split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase();
    const signIn=pending?(manage?welcomeStatus(p.mailDelivery?.status,p.mailDelivery?.error_code):'Managed by Super Admin'):status;
    const tools=[
      manage?button('Edit profile','edit-employee',false,p.id,'square-pen'):'',
      manage?button('Onboarding record','onboarding-record',false,p.id,'file-text'):'',
      manage&&pending?button('Resend welcome email','invite',false,p.id,'mail'):'',
      accessActions(p)
    ].join('');
    return `<details class="ea-row" data-employee="${e(p.id)}">
      <summary class="ea-grid">
        <span class="ea-person"><span class="ea-avatar" aria-hidden="true">${e(initials)}</span>
          <span><strong>${e(p.name)}${actor===p.id?' <small>(you)</small>':''}</strong><small>${e(p.email||p.id)}</small></span>
        </span>
        <span class="ea-job">${e(p.designation||'No designation')}<small>${e(department)}</small></span>
        <span class="ea-role">${e(p.role)}</span>
        <span class="ea-status" data-status="${status}">${status}</span>
        ${U.icon('chevron-down')}
      </summary>
      <div class="ea-details">
        <dl>${[['Employee ID',p.id],['Shift',p.shift],['Monthly gross',p.monthlyGross==null?'—':grossFormat.format(p.monthlyGross)],['Sign-in',signIn]]
          .map(([label,value])=>`<div><dt>${label}</dt><dd>${e(value||'—')}</dd></div>`).join('')}</dl>
        ${tools?`<div class="ea-actions">${tools}</div>`:''}
      </div>
    </details>`;
  }

  function accounts(){
    if(!live())return;
    const root=document.getElementById('employees');
    if(!admin()){root.innerHTML='';return;}
    const actor=me().id;
    const previous=root.querySelector('.ea-page');
    const retain=previous?.dataset.actor===String(actor);
    const last=key=>retain?previous.querySelector('[name="'+key+'"]').value:'';
    const options=(items,all,selected)=>`<option value="">${all}</option>`+
      [...new Set(items)].filter(Boolean).sort().map(v=>`<option value="${e(v)}"${selected===v?' selected':''}>${e(v)}</option>`).join('');
    const groups=['All','Active','Pending setup','Offboarded'];
    const selected=retain?previous.querySelector('[aria-pressed="true"]').dataset.group:'All';
    const expanded=new Set(retain?Array.from(previous.querySelectorAll('details[open]'),row=>row.dataset.employee):[]);
    const rows=employees.map(p=>({p,status:accountStatus(p),dept:p.dept||p.department||'Unassigned',
      text:[p.id,p.name,p.email,p.designation,p.department,p.dept,p.role].join(' ').toLowerCase()}));
    root.innerHTML=`<div class="ea-page" data-actor="${e(actor)}">
      <header class="ea-heading"><div><h2>Employee accounts</h2><p>Manage profiles, sign-in access and onboarding.</p></div>
        <div class="ea-actions">${button('Refresh','refresh',false,'','refresh-cw')}${button('Onboard employee','onboard',true,'','user-plus')}</div>
      </header>
      <section class="ea-panel" aria-label="Employee accounts">
        <div class="ea-groups" role="group" aria-label="Account status">
          ${groups.map(group=>`<button type="button" data-group="${group}" aria-pressed="${selected===group}">${group}<span>${group==='All'?rows.length:rows.filter(r=>r.status===group).length}</span></button>`).join('')}
        </div>
        <div class="ea-filters">
          <label>${U.icon('search')}<input name="query" type="search" aria-label="Search employees" placeholder="Search name, ID or email" value="${e(last('query'))}"></label>
          <select name="department" aria-label="Department">${options(rows.map(r=>r.dept),'All departments',last('department'))}</select>
          <select name="role" aria-label="Access role">${options(rows.map(r=>r.p.role),'All roles',last('role'))}</select>
        </div>
        <div class="ea-grid ea-labels" aria-hidden="true"><span>Employee</span><span>Position &amp; department</span><span>Access role</span><span>Status</span></div>
        <div class="ea-results"></div>
        <footer><span role="status"></span><button type="button" data-clear hidden>Clear filters</button></footer>
      </section>
    </div>`;
    const page=root.querySelector('.ea-page'),results=page.querySelector('.ea-results');
    const query=page.querySelector('input'),dept=page.querySelector('[name="department"]'),role=page.querySelector('[name="role"]');
    const tabs=page.querySelectorAll('[data-group]');
    function update(group){
      if(group)tabs.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.group===group)));
      const current=page.querySelector('[aria-pressed="true"]').dataset.group;
      const term=query.value.trim().toLowerCase();
      const matches=rows.filter(r=>(current==='All'||r.status===current)&&(!dept.value||dept.value===r.dept)&&
        (!role.value||role.value===r.p.role)&&r.text.includes(term));
      results.innerHTML=matches.map(r=>accountRow(r.p,actor)).join('')||
        `<div class="ea-empty">${U.icon('users')}<strong>${rows.length?'No matching employees':'No employee accounts yet'}</strong>
          ${rows.length?'Try another search or clear the filters.':'Use Onboard employee to create the first account.'}</div>`;
      for(const row of results.children)if(expanded.has(row.dataset.employee))row.open=true;
      page.querySelector('[role="status"]').textContent=`Showing ${matches.length} of ${rows.length} ${rows.length===1?'account':'accounts'}`;
      page.querySelector('[data-clear]').hidden=!(term||dept.value||role.value||current!=='All');
      refreshIcons();
    }
    tabs.forEach(b=>b.onclick=()=>update(b.dataset.group));
    query.oninput=dept.onchange=role.onchange=()=>update();
    page.querySelector('[data-clear]').onclick=()=>{query.value=dept.value=role.value='';update('All');query.focus();};
    update(selected);
    results.addEventListener('toggle',event=>{
      const row=event.target;
      if(row.open)expanded.add(row.dataset.employee);
      else expanded.delete(row.dataset.employee);
    },true);
  }
  async function payrollPreview(){const response=await apiRequest(`/api/v1/payroll/attendance-preview?month=${payMonth}&year=${payYear}`);preview=response;payroll();refreshIcons();}
  function payroll(){if(!live())return;const root=document.getElementById('payroll');if(!admin()){root.innerHTML=message('My payroll','Your monthly gross salary is '+cash(person()?.monthlyGross)+'. Published salary slips, detailed structures and bank records need the payroll backend integration.');return;}
    root.innerHTML=`<header class="lb-title"><div><h2>Attendance deduction preview</h2><p>Read-only draft estimate using saved attendance and the policy for this cycle.</p></div></header><section class="ap-card"><form id="lbPayrollPreview" class="lb-controls"><label>Month<select name="month">${Array.from({length:12},(_,i)=>`<option value="${i+1}" ${payMonth===i+1?'selected':''}>${new Date(2026,i,1).toLocaleDateString('en-GB',{month:'long'})}</option>`).join('')}</select></label><label>Year<input name="year" type="number" min="2020" max="2100" value="${payYear}"></label><button class="primary-button" type="submit">${U.icon('calculator')}Calculate preview</button></form><p class="lb-notice">Calendar-day formula: monthly gross ÷ calendar days × late loss-of-pay days. This preview does not finalize payroll, calculate taxes, publish salary slips or make payments.</p>${preview?table(['Employee','Monthly gross','Confirmed late days','Late loss-of-pay days','Late deduction'],preview.items.map(p=>[e(p.name),cash(p.monthlyGross),p.lateDays,p.deductionDays,cash(p.lateDeduction)])):U.empty('Choose a cycle to calculate saved attendance deductions.')}</section>`;
  }
  const eligibleReviewers=()=>employees.filter(p=>p.role==='HR Admin'&&p.status==='Active'&&p.accountState==='ACTIVE');
  function reviewerSettings(){
    const owner=person();
    if(appState.role!=='Super Admin'||!owner)return '';
    const eligible=eligibleReviewers(),reviewer=eligible.find(p=>p.id===owner.independentReviewerId);
    const status=reviewer?'Current reviewer · '+e(reviewer.name):owner.independentReviewerId?'The assigned reviewer is no longer eligible.':'No reviewer assigned.';
    return `<section class="ap-card"><div class="lb-title"><div><h3>Independent review</h3>
      <p>Assign an HR Admin to review your own leave, attendance corrections, bank changes, and prepared salary slips. Company administration stays with Super Admin.</p>
      <p>${status}</p>
      ${eligible.length?'':'<p>Choose an active HR Admin who has completed first sign-in. You can manage access in Employee accounts.</p>'}</div>
      <div class="module-actions">
        ${eligible.length?'':button('Employee accounts','employees',false,'','users')}
        ${eligible.length||owner.independentReviewerId?button(eligible.length?'Choose HR reviewer':'Remove reviewer','independent-reviewer',false,'','clipboard-check'):''}
      </div></div></section>`;
  }
  function chooseReviewer(){
    const owner=person(),eligible=eligibleReviewers();
    const choices=[['','No reviewer'],...eligible.map(p=>[p.id,p.name])];
    U.dialog('Choose an HR reviewer','The reviewer keeps HR Admin access. This assignment applies to your own requests.',U.select('HR reviewer','reviewerId',choices,owner.independentReviewerId||'')+
      U.area('Audit reason','reason','','required minlength="5" maxlength="500"'),async v=>{
      await apiRequest('/api/v1/settings/independent-reviewer',{method:'PUT',body:JSON.stringify({...v,version:owner.version})});
      await reload();U.finish(v.reviewerId?'Independent HR reviewer saved.':'Independent HR reviewer removed.');renderAll();
    },'Save reviewer');
  }
  function settings(){if(!live())return;document.getElementById('settings').innerHTML=(appState.role==='Super Admin'?'':message('Account & attendance settings','You are signed in as '+me().name+' ('+appState.role+'). Attendance policy and office verification are managed on the Attendance page by Super Admin.'))+(admin()?`<section class="ap-card"><h3>Onboarding email</h3><p class="lb-notice">${data.emailStatus?.configured?'Gmail settings are present. Check delivery under Employee accounts.':'Set up Gmail on the HRMS server, then resend welcome emails from Employee accounts.'}</p>${mailConfigurationIssues(data.emailStatus)}${U.details([['Sender',data.emailStatus?.sender||'Not configured'],['Employee website',data.emailStatus?.websiteUrl||'Not configured']])}</section>`:'')+`<section class="ap-card sa-access"><h3>Account & attendance</h3><div class="module-actions">${button('Open attendance settings','attendance-settings',true,'','sliders-horizontal')}${button('Change login ID & password','credentials',false,'','key-round')}${button('Sign out','logout',false,'','log-out')}</div></section>`+reviewerSettings();}
  async function punch(mode){const body={mode};if(mode==='OFFICE'&&data.office.requireGps){const p=await requestCurrentPosition();body.position={latitude:p.coords.latitude,longitude:p.coords.longitude,accuracy:p.coords.accuracy,timestamp:p.timestamp};}await apiRequest('/api/v1/attendance/'+(mode==='OUT'?'clock-out':'clock-in'),{method:'POST',body:JSON.stringify(body)});await reload();showToast(mode==='OUT'?'Clock-out saved.':'Clock-in saved.');}
  function correction(row){U.dialog('Request attendance correction','Submit your own times for review. You cannot approve your own request.',`<div class="module-form">${U.dateField('Date','date',row?.date||E.companyDate())}${U.field('Clock-in (24-hour)','clockIn',row?.clockIn||'','time','required')}${U.field('Clock-out (24-hour)','clockOut',row?.clockOut||'','time','required')}<label class="hn-check"><input type="checkbox" name="clockOutNextDay" ${row?.nextDay?'checked':''}> Clock-out is on the next day</label>${U.select('Work mode','workMode',[['OFFICE','WFO'],['WFH','WFH']],row?.mode==='WFH'?'WFH':'OFFICE')}${U.area('Reason','reason','','required minlength="5" maxlength="500"')}</div>`,async v=>{await apiRequest('/api/v1/attendance/corrections',{method:'POST',body:JSON.stringify({...v,clockOutNextDay:v.clockOutNextDay==='on'?true:undefined})});await reload();U.finish('Correction request sent for review.');attendanceDestination='requests';renderAll();},'Send correction request');}
  function review(id){const c=data.corrections.find(c=>c.id===id);if(!c)throw Error('Reload this request.');U.dialog('Review attendance correction',employees.find(p=>p.id===c.employee_id)?.name||c.employee_id,U.details([['Date',D.date(c.date)],['Recorded',E.companyTime(c.original.checkInAt)+' – '+E.companyTime(c.original.checkOutAt)],['Requested',c.proposed.clockIn+' – '+c.proposed.clockOut+(c.proposed.clockOutNextDay?' (next day)':'')],['Reason',c.reason]])+U.select('Decision','decision',[['APPROVED','Approve correction'],['REJECTED','Reject correction']])+U.area('Review reason','note','','required minlength="5" maxlength="500"'),async v=>{await apiRequest('/api/v1/attendance/corrections/'+id+'/decision',{method:'POST',body:JSON.stringify({...v,version:c.version})});await reload();U.finish('Correction '+v.decision.toLowerCase()+'.');renderAll();},'Save decision');}
  function emailResult(delivery,employee){
    const title=delivery.status==='DEFERRED'?'Employee saved':delivery.status==='SENT'?'Welcome email accepted by Gmail':delivery.status==='PENDING'?'Welcome email queued':'Welcome email needs attention';
    const next={DEFERRED:'Use Resend welcome email when the employee is ready to sign in.',SENT:'The employee can sign in using the email or employee ID and temporary password.',PENDING:'Use Refresh delivery in Employee accounts to check for Gmail acceptance.',NOT_CONFIGURED:'Check Settings → Onboarding email, then use Resend welcome email.'};
    U.dialog(title,delivery.message,U.details([
      ['Employee',employee?.name||'Employee'],
      ['Employee ID',employee?.id||'—'],
      ['Recipient',employee?.email||'Employee email'],
      ['Email status',welcomeStatus(delivery.status,delivery.errorCode)],
      ['Next step',next[delivery.status]||'Correct the delivery issue, then use Resend welcome email.']
    ])+'<p class="lb-notice">A temporary password expires after 24 hours. Resending issues a new temporary password.</p>');
  }
  const stages=D.onboardingSteps;
  const staffLabel=id=>employees.find(x=>x.id===id)?.name||id;
  const assetLabel=id=>{
    const item=data.extra?.assets?.find(x=>x.id===id);
    return item?item.name+' · '+item.serial:id;
  };
  function onboardingSummary(p,saved=false){
    return stages.map(([title,fields],i)=>{
      const rows=fields.map(([key,label,type])=>{
        const v=p[key];
        if(v==null||v==='')return [label,'Not provided'];
        if(type==='file'||type==='image')return [label,v.name];
        if(type==='manager')return [label,staffLabel(v)];
        if(key==='role')return [label,D.accessRole(v)];
        if(!saved&&['accountNumber','aadhaarNumber','panNumber'].includes(key))return [label,'•••• '+v.slice(-4)];
        return [label,type==='date'?D.date(v):v];
      });
      if(i===3)rows.push(['Monthly gross (₹)',p.monthlyGross.toFixed(2)],['After manual deductions (₹)',(p.monthlyGross-p.manualDeductions).toFixed(2)]);
      if(i===5)rows.push(['Assigned inventory',p.assetIds.map(assetLabel).join(', ')||'None']);
      return `<section class="ob-review"><h3>${title} ${saved?'':`<button type="button" class="secondary-button" data-step="${i}">Edit</button>`}</h3>${U.details(rows)}
        ${saved?fields.filter(([key,,type])=>['file','image'].includes(type)&&p[key]).map(([key,label])=>`<button type="button" class="secondary-button" data-attachment="${key}">Download ${label}</button>`).join(''):''}</section>`;
    }).join('');
  }
  async function viewOnboarding(id){
    const {profile}=await apiRequest('/api/v1/employees/'+encodeURIComponent(id)+'/onboarding',{signal:AbortSignal.timeout(30000)});
    U.dialog('Onboarding record',staffLabel(id)+' · '+id,profile?onboardingSummary(profile,true):'<p>No detailed onboarding record was saved for this account.</p>');
    document.querySelectorAll('#moduleDialog [data-attachment]').forEach(b=>b.onclick=()=>{
      const file=profile[b.dataset.attachment],link=document.createElement('a');
      link.download=file.name;
      link.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0))],{type:'application/octet-stream'}));
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    });
  }
  async function onboard(){
    if(!live()||!admin())return;
    const actor=me().id;
    const status=await apiRequest('/api/v1/settings/email-status');
    const p={role:'EMPLOYEE',shift:'09:00 AM - 06:00 PM',joiningDate:E.companyDate(),assetIds:[],hra:0,specialAllowance:0,otherEarnings:0,manualDeductions:0};
    const names=[...stages.map(([title])=>title),'Review & create'];
    const notes=[
      'Use a 10-digit mobile number. Images up to 200 KB each. Photos and documents together can total up to 8 MB.',
      'Enter the person to contact in an emergency.',
      'DRMS generates the employee ID and activates the account on creation. Shifts may end the following day.',
      'Enter monthly amounts in rupees. Payroll uses gross earnings. The breakdown and deductions are saved in this record.',
      'Optional. Complete all bank fields except UPI if adding an account. These details stay in the onboarding record and do not change approved payroll banking.',
      'Select available inventory to assign on creation. You can also record other equipment in the notes.',
      'Optional. Upload PDF, JPG or PNG documents and a PDF, DOC or DOCX resume. Images up to 200 KB each. Total limit including photo is 8 MB.',
      status.configured?'Creating this account sends a welcome email with the employee ID, a temporary password and a first-login link.':'Email is not configured. Save the account and resend the welcome email after setup.'
    ];
    const inventory=data.extra?.assets?.filter(a=>a.status==='Available')||[];
    function field([key,label,type='text',optional]){
      const v=p[key]??'',caption=label+(optional?' (optional)':'');
      if(key==='role')return U.select(label,key,accessOptions(),v);
      if(Array.isArray(type))return U.select(label,key,type,v);
      if(type==='manager')return U.select(caption,key,[['','No reporting manager'],...employees.filter(x=>x.status==='Active').map(x=>[x.id,x.name+' · '+x.id])],v);
      if(type==='area')return U.area(caption,key,v,(optional?'':'required ')+'maxlength="1200"');
      if(type==='date')return U.field(caption,key,v?D.date(v):'','text',(optional?'':'required ')+'placeholder="DD/MM/YYYY" maxlength="10"');
      if(type==='image'||type==='file'){
        const accept=type==='image'?'.jpg,.jpeg,.png':key==='resumeUpload'?'.pdf,.doc,.docx':'.pdf,.png,.jpg,.jpeg';
        return `<label>${caption}<input type="file" name="${key}" accept="${accept}">${v?`<span>${e(v.name)} <button type="button" data-remove="${key}">Remove</button></span>`:''}</label>`;
      }
      const extra=type==='number'?'min="0" max="10000000" step="0.01"':type==='tel'?'pattern="[0-9]{10}" maxlength="10"':type==='email'?'maxlength="254"':key==='department'?'list="obDepartments" maxlength="100"':'maxlength="100"';
      return U.field(caption,key,v,type,(optional?'':'required ')+extra);
    }
    function draw(step){
      const review=step===stages.length;
      const nav=names.map((n,i)=>`<button type="button" data-step="${i}" ${i>=step?'disabled':''} ${i===step?'aria-current="step"':''}>${i+1}. ${n}</button>`).join('');
      let html=review?onboardingSummary(D.onboarding(p)):'<div class="module-form">'+stages[step][1].map(field).join('')+'</div>';
      if(step===2)html+='<datalist id="obDepartments">'+U.options([...new Set(employees.map(x=>x.department).filter(Boolean))])+'</datalist>';
      if(step===3)html+='<p class="lb-notice" id="obPay" aria-live="polite"></p>';
      if(step===5)html+=inventory.length?inventory.map(x=>`<p><label><input type="checkbox" name="assets" value="${e(x.id)}" ${p.assetIds.includes(x.id)?'checked':''}> ${e(assetLabel(x.id))}</label></p>`).join(''):'<p>No available inventory.</p>';
      if(review)html+=mailConfigurationIssues(status)+'<label><input required type="checkbox" name="confirm"> I verified the official email address, access and employee details.</label>';
      if(!step)html='<p><button type="button" class="secondary-button" id="excelOnboard">Onboard from Excel</button> · Download a template or upload one or more employees</p>'+html;
      let saving=false;
      U.dialog('Onboard employee · '+names[step],`Step ${step+1} of ${names.length}`,`<nav class="ob-steps" aria-label="Onboarding steps">${nav}</nav><p class="lb-notice">${notes[step]}</p>${html}`,
        async (_,form)=>{
          if(saving)return;
          saving=true;
          try{
            D.requireValue(live()&&admin()&&actor===me().id&&D.canAssignAccess(appState.role,p.role),'Your access changed. Reopen onboarding.');
            if(!review){
              await capture(form);
              D.onboarding(p,step);
              if(form.isConnected&&form.closest('dialog').open)draw(step+1);
              return;
            }
            const profile=D.onboarding(p);
            const r=await apiRequest('/api/v1/employees/onboard',{method:'POST',body:JSON.stringify({profile,sendWelcome:status.configured}),signal:AbortSignal.timeout(60000)});
            U.finish('Employee saved.');
            try{await reload();renderAll();}catch{showToast('Employee saved. Refresh to update the list.');}
            emailResult(r.emailDelivery,r.employee);
          }finally{saving=false;}
        },review?(status.configured?'Create account & send welcome email':'Create account'):'Next');
      const modal=document.getElementById('moduleDialog'),form=modal.querySelector('form');
      if(!step)form.querySelector('#excelOnboard').onclick=()=>openEmployeeImport({actor,status,reload,deliveryLabel:welcomeStatus});
      modal.scrollTop=0;
      form.autocomplete='off';
      if(step)form.querySelector('footer').insertAdjacentHTML('afterbegin',`<button type="button" class="secondary-button" data-step="${step-1}">Back</button>`);
      async function capture(form){
        const values=new FormData(form);
        if(step===5)p.assetIds=values.getAll('assets');
        for(const [key,value] of values){
          if(value instanceof File){
            if(!value.name)continue;
            if(/\.(png|jpe?g|webp)$/i.test(value.name)||value.type.startsWith('image/'))D.requireValue(value.size<=200*1024,'Images must be 200 KB or less.');
            D.requireValue(value.size>0&&value.size<=8388608,'Choose a non-empty file up to 8 MB.');
            p[key]={name:value.name,base64:await new Promise((resolve,reject)=>{
              const reader=new FileReader();
              reader.onload=()=>resolve(reader.result.split(',')[1]);
              reader.onerror=()=>reject(Error('Could not read '+value.name));
              reader.readAsDataURL(value);
            })};
          }else if(key!=='assets')p[key]=value.trim();
        }
      }
      form.querySelectorAll('[data-step],[data-remove]').forEach(b=>b.onclick=async()=>{
        if(saving)return;
        saving=true;
        try{
          if(!review)await capture(form);
          if(b.dataset.remove)delete p[b.dataset.remove];
          if(form.isConnected&&modal.open)draw(Number(b.dataset.step??step));
        }catch(err){modal.querySelector('.module-error').textContent=err.message;}
        finally{saving=false;}
      });
      if(step===3){
        form.oninput=()=>{
          const v=new FormData(form),gross=['basicSalary','hra','specialAllowance','otherEarnings'].reduce((sum,k)=>sum+Number(v.get(k)),0);
          form.querySelector('#obPay').textContent='Monthly gross ₹'+gross.toFixed(2)+' · After manual deductions ₹'+(gross-Number(v.get('manualDeductions'))).toFixed(2);
        };
        form.oninput();
      }
      form.querySelector('input:not([type=hidden]),select,textarea')?.focus({preventScroll:true});
    }
    draw(0);
  }

  function credentials(){const user=appState.backendUser;U.dialog('Login ID & password','Changes apply to your own account. Other sessions will be signed out.',`<div class="module-form">${U.field('Login ID','loginId',user.loginId||'','text','minlength="3" maxlength="64" autocomplete="username"')}<label>Current password<input name="currentPassword" type="password" required autocomplete="current-password" maxlength="128"></label><label>New password (optional)<input name="newPassword" type="password" minlength="12" maxlength="128" autocomplete="new-password"></label><label>Confirm new password<input name="confirm" type="password" minlength="12" maxlength="128" autocomplete="new-password"></label><p class="lb-notice">Leave both new-password fields blank to change only your login ID. Your contact email and employee record stay linked to this account.</p></div>`,async v=>{if(v.newPassword||v.confirm)D.requireValue(v.newPassword===v.confirm,'Passwords do not match.');const user=await apiRequest('/api/v1/auth/credentials',{method:'PUT',body:JSON.stringify(v)});document.getElementById('moduleDialog').close();
    try{
      await hydrateAuthenticatedApp(user);
      setView('settings');
      showToast('Login details updated. Other sessions have been signed out.');
    }catch{
      location.reload();
    }},'Save login details');addPasswordEyes(document.getElementById('moduleDialog'));}
  const actions={'review-probation':reviewProbation,'missing-correction':id=>correction(data.records.find(r=>r.id===id&&r.employeeId===me().id)),'onboarding-record':viewOnboarding,credentials,'open-leave':()=>setView('leave'),'open-payroll':()=>setView('payroll'),'edit-employee':editEmployee,offboard:id=>accountAccess(id,'OFFBOARD'),reactivate:id=>accountAccess(id,'REACTIVATE'),'independent-reviewer':chooseReviewer,refresh:async()=>{await reload();showToast('Records refreshed.');},'in-office':()=>punch('OFFICE'),'in-wfh':()=>punch('WFH'),out:()=>punch('OUT'),'break-in':()=>changeBreak('IN'),'break-out':()=>changeBreak('OUT'),correction,review,onboard,invite:async id=>{const r=await apiRequest('/api/v1/employees/'+id+'/welcome-email',{method:'POST',body:'{}',signal:AbortSignal.timeout(30000)});await reload();emailResult(r.emailDelivery,employees.find(p=>p.id===id));},'attendance-settings':()=>{attendanceDestination='policy';setView('attendance');},attendance:()=>{attendanceDestination='records';setView('attendance');},employees:()=>setView('employees'),logout:async()=>{await apiRequest('/api/v1/auth/logout',{method:'POST',body:'{}'});location.reload();}};
  document.addEventListener('click',event=>{const b=event.target.closest('[data-local-action]');if(!b)return;run(()=>actions[b.dataset.localAction]?.(b.dataset.id));});
  document.addEventListener('submit',event=>{if(event.target.id!=='lbPayrollPreview')return;event.preventDefault();const v=Object.fromEntries(new FormData(event.target));payMonth=Number(v.month);payYear=Number(v.year);run(payrollPreview);});
  for(const [name,renderer] of Object.entries({renderDashboard:dashboard,renderAttendance:attendance,renderEmployees:accounts,renderPayroll:payroll,renderPayrollSuite:payroll,renderSettings:settings})){const original=window[name];window[name]=function(...args){return live()?renderer():original?.apply(this,args);};}
  for(const [name,id] of [['renderLeave','leave'],['renderAssets','assets'],['renderTickets','tickets'],['renderReports','reports'],['renderDirectory','directory']]){const original=window[name];window[name]=function(...args){if(!live())return original?.apply(this,args);document.getElementById(id).innerHTML=message('Service integration pending','Connect Supabase to load and save this module. No sample records are available.');};}
  const title=()=>{if(live())document.getElementById('pageTitle').textContent=pageTitles[appState.activeView]||'Dashboard';};
  const previousRenderAll=window.renderAll;window.renderAll=function(){previousRenderAll();title();};
  const previousView=window.setView;window.setView=function(view){previousView(view);if(live()){const renderers={dashboard,attendance,employees:accounts,payroll,settings,directory:window.renderDirectory,leave:window.renderLeave,assets:window.renderAssets,tickets:window.renderTickets,reports:window.renderReports};renderers[appState.activeView]?.();title();refreshIcons();}};
  async function passwordSetup(user){
    appState.isMockBypass=false;showLogin('Set a new password to continue.');document.getElementById('loginForm').reset();document.querySelectorAll('.auth-view').forEach(x=>x.hidden=true);document.getElementById('firstLoginPasswordForm')?.remove();const csrf=await apiRequest('/api/v1/auth/csrf');appState.csrfHeader=csrf.headerName;appState.csrfToken=csrf.token;
    const form=document.createElement('form');form.id='firstLoginPasswordForm';form.className='lb-setup';form.innerHTML=`<div class="auth-heading"><span class="lb-password-icon">${U.icon('key-round')}</span><p class="eyebrow">First sign-in · step 2 of 2</p><h1>Set your new password</h1><p>Hello ${e(user.displayName)}. Replace your temporary password to unlock your dashboard.</p></div><div class="lb-password-account">${e(user.email)}<small>${e(user.employeeCode)}</small></div>${U.field('Login ID','loginId',user.loginId||'','text','autocomplete="username" minlength="3" maxlength="64" placeholder="Choose a login ID (optional)"')}<label>New password<input name="password" type="password" autocomplete="new-password" required minlength="12" maxlength="128"><small>12–128 characters. Choose a password different from the temporary one.</small></label><label>Confirm new password<input name="confirm" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></label><p class="lb-setup-error lb-error" role="alert"></p><button class="primary-button" type="submit">Save password &amp; open dashboard</button><p class="lb-notice">Your first-sign-in session expires after 15 minutes. Passwords are never emailed after you change them.</p><button type="button" class="secondary-button" data-first-login-signout>Sign out</button>`;document.querySelector('.auth-panel').append(form);addPasswordEyes(form);refreshIcons();form.elements.password.focus({preventScroll:true});document.getElementById('authScreen').scrollTop=0;
    form.querySelector('[data-first-login-signout]').addEventListener('click',async()=>{try{await apiRequest('/api/v1/auth/logout',{method:'POST',body:'{}'});}finally{location.reload();}});
    form.addEventListener('submit',async event=>{event.preventDefault();const v=Object.fromEntries(new FormData(form)),b=event.submitter||form.querySelector('button[type=submit]');let changed=false;b.disabled=true;try{D.requireValue(v.password===v.confirm,'Passwords do not match.');const result=await apiRequest('/api/v1/auth/change-password',{method:'POST',body:JSON.stringify(v)});changed=true;form.reset();await hydrateAuthenticatedApp(result);}catch(err){if(changed){form.remove();document.querySelectorAll('.auth-view').forEach(x=>x.hidden=false);showLogin('Your password was saved. Sign in with your new password to reconnect.');}else form.querySelector('.lb-setup-error').textContent=err.message;}finally{b.disabled=false;}});
  }
  window.hydrateAuthenticatedApp=async user=>{if(user.mustChangePassword){await passwordSetup(user);return;}document.getElementById("workspaceSkeleton")?.classList.add("loading-dashboard");if(location.pathname.replace(/\/$/,'')==='/first-login')history.replaceState(null,'','/');document.getElementById('loginForm').reset();appState.isMockBypass=false;appState.backendConnected=true;appState.backendUser=user;appState.role=D.accessRole(user.roles);appState.backendPermissions=D.accessPermissions(user.roles,user.permissions);const csrf=await apiRequest('/api/v1/auth/csrf');appState.csrfHeader=csrf.headerName;appState.csrfToken=csrf.token;await reload();document.querySelector('#localSetup')?.remove();document.querySelector('#firstLoginPasswordForm')?.remove();document.body.classList.remove('auth-pending');document.body.classList.add('authenticated');document.getElementById('authScreen').hidden=true;updateProfile();document.getElementById('roleSelect').disabled=true;renderAll();const linkedView=new URLSearchParams(location.search).get('view');setView(['attendance','leave','payroll'].includes(linkedView)?linkedView:'dashboard');startClockTimer();};
  function setupForm(activation){
    const panel=document.querySelector('.auth-panel');document.querySelectorAll('.auth-view').forEach(x=>x.hidden=true);document.getElementById('localSetup')?.remove();const form=document.createElement('form');form.id='localSetup';form.className='lb-setup';form.innerHTML=`<div class="auth-heading"><p class="eyebrow">${activation?'Employee activation':appState.backendProvider==='SUPABASE'?'Supabase connected · first setup':'Local backend setup'}</p><h1>${activation?'Activate your account':'Create Super Admin'}</h1><p>${activation?'Choose your own password to activate your employee account.':'Set up your first real account. It will be saved in the connected backend. No sample employees or records are created.'}</p></div>${activation?'':U.field('Full name','name','','text','required minlength="2" maxlength="100"')+U.field('Official email','email','','email','required autocomplete="email"')+U.field('Login ID','loginId','','text','minlength="3" maxlength="64" autocomplete="username"')}<label>Password<input name="password" type="password" autocomplete="new-password" required minlength="12" maxlength="128"><small>Use 12–128 characters. Enter your password yourself.</small></label><label>Confirm password<input name="confirm" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></label><p id="lbSetupError" class="lb-error" role="alert"></p><button class="primary-button" type="submit">${activation?'Activate account':'Create Super Admin'}</button><p><button type="button" class="secondary-button" data-local-setup-back>Back to sign in</button></p>`;panel.append(form);addPasswordEyes(form);
    form.querySelector('[data-local-setup-back]').addEventListener('click',()=>{form.remove();document.querySelectorAll('.auth-view').forEach(x=>x.hidden=false);history.replaceState({},'','/');showLogin('Sign in with your account.');});
    form.addEventListener('submit',async event=>{event.preventDefault();const v=Object.fromEntries(new FormData(form)),b=event.submitter;b.disabled=true;try{D.requireValue(v.password===v.confirm,'Passwords do not match.');const user=await apiRequest(activation?'/api/v1/accounts/activate':'/api/v1/setup',{method:'POST',silentAuth:true,body:JSON.stringify(activation?{token:activation,password:v.password}:{name:v.name,email:v.email,loginId:v.loginId,password:v.password})});form.reset();history.replaceState({},'','/');await hydrateAuthenticatedApp(user);}catch(err){form.querySelector('#lbSetupError').textContent=err.message;}finally{b.disabled=false;}});
  }
  window.connectBackend=async()=>{if(isResetPasswordRoute()){showResetPassword();document.body.classList.remove('auth-pending');return;}const activation=new URLSearchParams(location.search).get('activate');if(activation){document.body.classList.remove('auth-pending');setupForm(activation);return;}try{const setup=await apiRequest('/api/v1/setup',{silentAuth:true});appState.backendProvider=setup.provider||'LOCAL';if(setup.required){showLogin('Create the first Super Admin account.');setupForm();return;}await hydrateAuthenticatedApp(await apiRequest('/api/v1/auth/me',{silentAuth:true}));}catch(err){showLogin(err.message==='Please login again.'?(document.getElementById('loginForm').dataset.firstLogin?'Temporary passwords expire after 24 hours. Ask HR to resend yours if it expired.':'Sign in with your employee account.'):err.message);}};
  let checkingClock=false,lastSlot='';
  async function checkClockAlert(){
    if(checkingClock||!live()||!data||appState.role==='Super Admin'||document.hidden)return;
    const user=person();
    if(!user||user.status!=='Active'||user.id!==appState.backendUser.employeeCode)return;
    const slot=P.clockSlot(user.shift,Date.now());
    if(!slot)return;
    const key=user.id+'-'+slot.due;
    if(lastSlot===key)return;
    checkingClock=true;
    try{
      const {alert}=await apiRequest('/api/v1/attendance/clock-in-alert',{
        method:'POST',body:'{}',silentAuth:true,signal:AbortSignal.timeout(15000)
      });
      if(!live()||user.id!==me().id)return;
      lastSlot=key;
      if(!alert||alert.employeeId!==user.id||appState.role==='Super Admin')return;
      notifications.unshift({clockEmployee:user.id,category:alert.title,message:alert.message,
        roles:[appState.role],time:alert.time+' IST',read:false});
      renderNotifications();
      showToast(alert.title+' · '+alert.message,'info');
    }catch{/* The next timer tick retries only while the reminder is due. */}
    finally{checkingClock=false;}
  }
  document.addEventListener('visibilitychange',checkClockAlert);
  setInterval(checkClockAlert,15000);
  window.LocalHRMS={data,reload,onboard:()=>run(onboard)};
  setInterval(()=>{if(!live())return;const timer=document.getElementById('lbBreakTime');if(timer)timer.textContent=breakTime();const duration=document.getElementById('lbDuration');if(duration)duration.textContent=E.attendance({date:appState.attendanceDate,checkInAt:appState.clockInTime,checkOutAt:appState.clockOutTime},{shiftValue:person()?.shift}).timer;},1000);
})();

