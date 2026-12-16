/* Readable employee policy summary and administrator policy controls. */
(() => {
  'use strict';
  const P=AttendancePolicy,D=HRDomain,e=escapeHtml,U=HRWorkspaceUI;
  const icon=U.icon,month=()=>EmployeeDomain.companyDate().slice(0,7),first=()=>month()+'-01';
  const date=v=>D.date(v),period=()=>new Date(month()+'-01T12:00:00Z').toLocaleDateString('en-GB',{month:'long',year:'numeric'});
  function summary(){
    const p=appState.attendanceLatePolicy||P.defaults,person=administrativeEmployee(currentUser().id),records=!appState.isMockBypass&&window.LocalHRMS?.data?.records||[...(appState.attendanceHistory||[]),...mockHistoryDataset];
    const excluded=[];for(const r of leaveStore.requests||[])if([r.employeeId,r.employeeCode].includes(person?.id)&&['APPROVED','CANCELLATION_REQUESTED'].includes(r.status)){for(let d=r.startDate;d&&d<=r.endDate;d=EmployeeDomain.addDays(d,1))excluded.push(d);}
    return P.monthly({records,employeeId:person?.id,shift:person?.shift,month:Number(month().slice(5)),year:Number(month().slice(0,4)),policy:p,excludedDates:excluded,isOff:day=>D.weekOff(day,appState.weekendSchedules)||leaveStore.holidays.some(h=>h.isActive!==false&&D.isoDate(h.date)===day)});
  }
  function employeeCard(){
    const p=appState.attendanceLatePolicy||P.defaults,s=summary(),person=administrativeEmployee(currentUser().id),shift=person?.shift||'Ask HR to assign your shift',start=P.shiftStart(person?.shift),deadline=start===null?'After your assigned start':D.clock((start+p.gracePeriodMins)%1440),penalty=p.penaltyAction==='Half Day'?'½ day':'1 day';
    return `<section class="ap-card ap-employee" aria-labelledby="apPolicyTitle"><header class="ap-heading"><span class="ap-icon">${icon('clipboard-list')}</span><div><span class="ap-eyebrow">Your workday guide</span><h3 id="apPolicyTitle">Attendance policy</h3><p>The rules for your shift, in one place.</p></div><span class="ap-pill">${appState.isMockBypass?'Demo policy':'Company policy'}</span></header><div class="ap-rule-grid"><article><span class="ap-rule-icon">${icon('clock-3')}</span><span>Assigned shift</span><strong>${e(shift)}</strong><small>${p.requiredWorkingHours} recorded hours expected</small></article><article><span class="ap-rule-icon">${icon('timer')}</span><span>Arrival grace</span><strong>${p.gracePeriodMins} minutes</strong><small>${start===null?'No late calculation until a shift is assigned.':'Clock in by '+deadline+' · India time'}</small></article><article><span class="ap-rule-icon">${icon('calendar-clock')}</span><span>Late-arrival rule</span><strong>${p.lateDaysThreshold} ${p.lateDaysThreshold===1?'day':'days'} → ${penalty}</strong><small>${p.deductionsEnabled?'Loss of pay per complete group in a month':'Salary deductions are switched off'}</small></article></div><div class="ap-month"><div><span class="ap-eyebrow">${e(period())}</span><h4>${s.lateDays} confirmed late ${s.lateDays===1?'arrival':'arrivals'}</h4><p>${p.deductionsEnabled?s.remaining+' more to complete the next '+p.lateDaysThreshold+'-day group.':'Arrival tracking is active. No late salary deduction is applied.'}</p></div><div class="ap-month-value"><strong>${s.deductionDays}</strong><span>late loss-of-pay days</span></div></div><details class="ap-details"><summary>How this policy works ${icon('chevron-down')}</summary><ul><li>Clocking in exactly at the grace deadline is on time. WFO and WFH use the same arrival rule.</li><li>Every complete group of ${p.lateDaysThreshold} confirmed late ${p.lateDaysThreshold===1?'day':'days'} counts as ${penalty} of loss of pay when deductions are enabled. Counts reset each month.</li><li>Weekends, holidays, approved leave, incomplete records and pending corrections are excluded. Short hours are shown for review and do not create another automatic penalty.</li><li>Draft payroll uses monthly gross ÷ calendar days × late loss-of-pay days. Finalized statements stay unchanged.</li></ul>${s.lateDates.length?`<p><strong>Counted dates:</strong> ${s.lateDates.map(date).join(', ')}</p>`:''}${s.pendingDates.length?`<p>${s.pendingDates.length} recorded ${s.pendingDates.length===1?'day needs':'days need'} completion or review before it can be counted.</p>`:''}</details><footer class="ap-footer">${icon('shield-check')}<span>${appState.isMockBypass?'Demo calculations only · Changes reset on reload.':'Saved company rules · Corrections require administrator review.'}</span></footer></section>`;
  }
  const checked=on=>on?'checked':'';
  function toggle(name,label,on,locked=false){
    return `<label class="ap-toggle"><span>${label}</span><input type="checkbox" role="switch" name="${name}" ${checked(on)} ${locked?'disabled':''}></label>`;
  }
  function heading(symbol,category,title,status){
    return `<header class="ap-heading"><span class="ap-icon">${icon(symbol)}</span><div><span class="ap-eyebrow">${category}</span><h3>${title}</h3><p>${status}</p></div></header>`;
  }
  function payPreview(enabled,count,action){
    if(!enabled)return 'Track late arrivals without reducing pay.';
    const group=count===1?'confirmed late arrival':count+' confirmed late arrivals';
    return `Deduct ${action==='Half Day'?'half a day':'one day'} of pay for every ${group} in a month.`;
  }
  function officePreview(gps,ip){
    if(gps&&ip)return 'Both GPS and the approved network must match for WFO.';
    if(gps)return 'WFO requires a location within the office radius.';
    if(ip)return 'WFO requires an approved network address.';
    return 'Choose at least one check to allow office clock-ins.';
  }
  function render(){
    const self=employeeCard();
    if(D.accessRole(appState.role)==='Employee')return self;
    const data=appState.isMockBypass?null:window.LocalHRMS?.data;
    const p=data?.editablePolicy||appState.attendanceLatePolicy||P.defaults;
    const o=appState.officeSettings||{}, editable=appState.role==='Super Admin';
    const effective=p.effective>first()?p.effective:first();
    const savedGps=o.requireGps||o.lat||o.lng;
    const ip=data?.observedIp;
    const unavailable=ip==='';
    const disabled=editable?'':'disabled';
    const submit=(symbol,label)=>editable?`<button class="primary-button ap-save" type="submit">${icon(symbol)}${label}</button>`:'<p class="ap-note">Only Super Admin can edit these settings.</p>';
    const location=editable?`<button class="ap-locate" type="button" onclick="fillOfficeLocation(this)">${icon('locate-fixed')}Use current location</button><small role="status" data-location-status>Use this only while at the office.</small>`:'';
    const officeStatus=appState.isMockBypass?'Preview only · No checks enforced':o.requireGps||o.requireIp?'Saved checks · '+[o.requireGps&&'GPS',o.requireIp&&'Network'].filter(Boolean).join(' + '):'Setup required · Office clock-ins blocked';
    return `${self}<div class="ap-settings">
      <section class="ap-card ap-editor">
        ${heading('timer','Company rules','Late attendance settings',effective>first()?'Scheduled for '+date(effective):'Changes apply to draft payroll only')}
        <form id="latePolicyForm" oninput="updateAttendancePreview(this)" onsubmit="saveLatePolicy(event)">
          <fieldset ${disabled}>
            <div class="ap-form">
              <label>Grace period (min)<input name="gracePeriod" type="number" min="0" max="120" required value="${p.gracePeriodMins}"></label>
              <label>Shift length (hours)<input name="workHours" type="number" min="1" max="24" step="0.5" required value="${p.requiredWorkingHours}"></label>
              <label class="ap-wide">Effective month<input type="month" name="effective" min="${month()}" value="${effective.slice(0,7)}" placeholder="YYYY-MM" required><small>Applies from the first day of the selected month.</small></label>
            </div>
            ${toggle('enabled','Deduct pay for late arrivals',p.deductionsEnabled)}
            <div class="ap-form" data-group="enabled" ${p.deductionsEnabled?'':'hidden'}>
              <label>Late arrivals per group<select name="lateThreshold">${[1,2,3,4,5].map(n=>`<option ${n===p.lateDaysThreshold?'selected':''}>${n}</option>`).join('')}</select></label>
              <label>Pay deduction<select name="lateAction"><option value="Half Day" ${p.penaltyAction==='Half Day'?'selected':''}>Half a day</option><option value="Full Day" ${p.penaltyAction==='Full Day'?'selected':''}>One full day</option></select></label>
            </div>
            <p class="ap-preview" aria-live="polite">${payPreview(p.deductionsEnabled,p.lateDaysThreshold,p.penaltyAction)}</p>
            ${submit('list-checks','Review policy changes')}
          </fieldset>
        </form>
      </section>
      <section class="ap-card ap-editor">
        ${heading('map-pin','Office clock-in','Office location &amp; network',officeStatus)}
        <form id="officeSettingsForm" oninput="updateAttendancePreview(this)" onsubmit="saveOfficeSettings(event)">
          <fieldset ${disabled}>
            ${toggle('requireGps','Check GPS location',o.requireGps)}
            <fieldset class="ap-form" data-group="requireGps" ${o.requireGps?'':'hidden disabled'}>
              ${editable?`<div class="ap-wide ap-location">${location}</div>`:''}
              <label>Latitude<input type="number" step="any" min="-90" max="90" name="lat" required value="${savedGps?Number(o.lat):''}"></label>
              <label>Longitude<input type="number" step="any" min="-180" max="180" name="lng" required value="${savedGps?Number(o.lng):''}"></label>
              <label>Office radius (m)<input type="number" name="radiusMeters" min="25" max="5000" required value="${o.radiusMeters||150}"></label>
              <label>Max GPS error (m)<input type="number" name="maxAccuracyMeters" min="10" max="1000" required value="${o.maxAccuracyMeters||100}"></label>
            </fieldset>
            ${toggle('requireIp','Check office network',o.requireIp,unavailable&&!o.requireIp)}
            ${unavailable?'<small role="status">The hosting proxy could not verify your IP. Use GPS until the network check is available.</small>':''}
            <fieldset class="ap-form" data-group="requireIp" ${o.requireIp?'':'hidden disabled'}>
              <label class="ap-wide">Approved IP addresses<input name="ips" required placeholder="IPv4 or IPv6, separated by commas" value="${e(Array.isArray(o.ips)?o.ips.join(', '):o.ip||'')}">
              <small>Server sees <strong>${e(ip||'unknown')}</strong>. Confirm this matches the office public IP before saving. A shared proxy address cannot identify the office.</small></label>
            </fieldset>
            <p class="ap-preview" aria-live="polite">${officePreview(o.requireGps,o.requireIp)}</p>
            <small>These checks do not apply to WFH.</small>
            ${submit('shield-check','Review office checks')}
          </fieldset>
        </form>
      </section>
    </div>`;
  }
  window.updateAttendancePreview=form=>{
    const fields=form.elements;
    for(const group of form.querySelectorAll('[data-group]')){
      group.hidden=!fields[group.dataset.group].checked;
      if(group.tagName==='FIELDSET')group.disabled=group.hidden;
    }
    form.querySelector('.ap-preview').textContent=form.id==='latePolicyForm'
      ?payPreview(fields.enabled.checked,Number(fields.lateThreshold.value),fields.lateAction.value)
      :officePreview(fields.requireGps.checked,fields.requireIp.checked);
  };
  window.fillOfficeLocation=async button=>{
    const form=button.form,fields=form.elements,status=form.querySelector('[data-location-status]');
    button.disabled=true;
    status.textContent='Locating…';
    try{
      allowed();
      const {coords}=await requestCurrentPosition();
      if(!fields.requireGps.checked){status.textContent='Location request cancelled.';return;}
      fields.lat.value=coords.latitude.toFixed(6);
      fields.lng.value=coords.longitude.toFixed(6);
      status.textContent='Estimated error ±'+Math.ceil(coords.accuracy)+' m. Check the coordinates before saving.';
    }catch(error){status.textContent=error.message+' You can also enter coordinates manually.';}
    finally{button.disabled=false;}
  };
  const allowed=()=>D.requireValue(appState.role==='Super Admin'&&appState.backendUser,'Only Super Admin can change company attendance settings.');
  const finish=()=>{renderAttendance();renderDashboard();if(canAccess('payroll'))renderPayroll();refreshIcons();};
  window.saveLatePolicy=event=>{
    event.preventDefault();try{allowed();const v=Object.fromEntries(new FormData(event.target)),p=P.policy({gracePeriodMins:v.gracePeriod,requiredWorkingHours:v.workHours,lateDaysThreshold:v.lateThreshold,penaltyAction:v.lateAction,deductionsEnabled:v.enabled==='on'}),effective=D.isoDate(v.effective+'-01');D.requireValue(effective&&effective.endsWith('-01')&&effective>=first(),'Choose the first day of the current or a future month.');const expectedVersion=window.LocalHRMS?.data?.policyRevision??appState.attendanceLatePolicy?.version??0;
      U.dialog('Review attendance policy','Only draft calculations change. Published salary slips stay unchanged.',U.details([['Grace period',p.gracePeriodMins+' minutes'],['Shift duration',p.requiredWorkingHours+' hours'],['Late rule',payPreview(p.deductionsEnabled,p.lateDaysThreshold,p.penaltyAction)],['Salary deductions',p.deductionsEnabled?'Enabled':'Off'],['Apply from',date(effective)]])+U.area('Reason for change','reason','','required minlength="5" maxlength="500"'),async v=>{allowed();const reason=D.reason(v.reason);if(appState.isMockBypass){appState.attendanceLatePolicy={...p,effective};(appState.attendancePolicyAudit||=[]).unshift({by:currentUser().id,at:new Date().toISOString(),reason,policy:{...p,effective}});}else{await apiRequest('/api/v1/attendance/policy',{method:'PUT',body:JSON.stringify({...p,effective,expectedVersion,reason})});await LocalHRMS.reload();}U.finish(appState.isMockBypass?'Demo policy updated for this session.':'Attendance policy saved.');finish();},'Apply policy');
    }catch(err){showToast(err.message,'danger');}
  };
  window.saveOfficeSettings=event=>{
    event.preventDefault();try{allowed();const v=Object.fromEntries(new FormData(event.target)),o=P.office({...appState.officeSettings,...v,requireGps:v.requireGps==='on',requireIp:v.requireIp==='on'});D.requireValue(o.requireGps||o.requireIp,'Enable GPS or office IP verification.');const expectedVersion=appState.officeSettings.version||0;U.dialog('Review WFO verification',appState.isMockBypass?'Demo preview only. This will not verify demo punches.':'Enabled checks apply to the next WFO clock-in.',U.details([['Office coordinates',o.requireGps?o.lat+', '+o.lng:'Off'],['GPS check',o.requireGps?o.radiusMeters+' m radius · '+o.maxAccuracyMeters+' m maximum uncertainty':'Off'],['Network check',o.requireIp?o.ips.join(', '):'Off']])+U.area('Reason for change','reason','','required minlength="5" maxlength="500"'),async v=>{allowed();const reason=D.reason(v.reason);if(appState.isMockBypass){appState.officeSettings=o;(appState.attendancePolicyAudit||=[]).unshift({by:currentUser().id,at:new Date().toISOString(),reason,office:o});}else{await apiRequest('/api/v1/attendance/office',{method:'PUT',body:JSON.stringify({...o,ips:o.ips.join(', '),reason,expectedVersion})});await LocalHRMS.reload();}U.finish(appState.isMockBypass?'Demo verification settings updated; punches remain unverified.':'Office verification settings saved.');finish();},'Apply verification');}catch(err){showToast(err.message,'danger');}
  };
  window.renderAttendancePolicies=render;window.employeeAttendancePolicySummary=summary;
})();
