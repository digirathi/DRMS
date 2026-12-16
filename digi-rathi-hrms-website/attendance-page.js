/* Attendance views use the authenticated bootstrap data and existing review actions. */
(function(root){
  'use strict';
  const E=typeof module==='object'?require('./employee-domain'):root.EmployeeDomain;
  const D=typeof module==='object'?require('./domain'):root.HRDomain;
  const size=10;
  const timeFormat=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const dayFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'});
  const clock=value=>value===null?'—':timeFormat.format(value);
  const label=value=>String(value||'').replaceAll('_',' ').toLowerCase().replace(/^./,c=>c.toUpperCase()).replace(/\b(gps|ip|wfh|wfo)\b/gi,s=>s.toUpperCase());
  function record(r,now){
    const leave=r.status==='ON_LEAVE',start=E.timestamp(r.checkInAt),end=E.timestamp(r.checkOutAt);
    const invalid=start===null||start>now||(end!==null&&(end<start||end>now))||Boolean(r.checkOutAt&&end===null);
    const state=leave?'On leave':invalid?'Check times':end!==null?'Completed':now-start>86400000?'Missing out':'In progress';
    const minutes=state==='Completed'?Math.floor((end-start)/60000):null;
    return {...r,state,mode:leave?'Leave':r.mode==='WFH'?'WFH':'WFO',
      start:clock(start),end:clock(end),duration:minutes===null?'—':D.clock(minutes),
      outDate:end===null?'':dayFormat.format(end),nextDay:end!==null&&dayFormat.format(end)>r.date,verification:label(r.verification)||'—'};
  }
  function model(data,staff,actor,role,team,now=Date.now()){
    const people=new Map(staff.map(p=>[p.id,p]));
    const all=team&&['Super Admin','HR Admin'].includes(role);
    const visible=id=>all||actor===id;
    const identify=id=>({id,name:people.get(id)?.name||id});
    const today=E.companyDate(now);
    const records=(data?.records||[]).filter(r=>visible(r.employeeId)).map(r=>({...record(r,now),person:identify(r.employeeId)}))
      .sort((a,b)=>b.date.localeCompare(a.date)||a.person.name.localeCompare(b.person.name));
    const requests=(data?.corrections||[]).filter(c=>visible(c.employee_id)).map(c=>({...c,
      person:identify(c.employee_id),state:label(c.status),pending:c.status==='PENDING_REVIEW',
      review:c.status==='PENDING_REVIEW'&&D.canReview(role,actor,people.get(c.employee_id))
    })).sort((a,b)=>Number(b.review)-Number(a.review)||Number(b.pending)-Number(a.pending)||b.date.localeCompare(a.date));
    const current=records.filter(r=>r.date===today);
    const count=state=>new Set(current.filter(r=>r.state===state).map(r=>r.employeeId)).size;
    const pending=requests.filter(c=>c.pending).length;
    return {records,requests,today,all,pending,
      metrics:[['In progress',count('In progress'),'clock-3'],['Completed',count('Completed'),'circle-check'],
        ['On leave',count('On leave'),'calendar-days'],['Pending requests',pending,'clipboard-check']]};
  }
  function filter(rows,query,today){
    const q=query.text.trim().toLowerCase();
    return rows.filter(r=>(!q||[r.person.name,r.person.id,r.date,D.date(r.date)].some(v=>String(v).toLowerCase().includes(q)))&&
      (!query.period||(query.period==='today'?r.date===today:r.date.startsWith(query.period)))&&
      (!query.state||query.state===r.state)&&(!query.mode||query.mode===r.mode));
  }
  function csv(rows){
    const cell=value=>{
      let s=String(value??'');
      if(/^\s*[=+@-]/.test(s))s="'"+s;
      return '"'+s.replaceAll('"','""')+'"';
    };
    return [['Employee ID','Employee','Date (IST)','Mode','Clock-in','Clock-out','Clock-out date','Hours (HH:MM)','Status','Verification','Correction'],
      ...rows.map(r=>[r.person.id,r.person.name,r.date,r.mode,r.start,r.end,r.outDate,r.duration,r.state,r.verification,label(r.correctionStatus)])]
      .map(line=>line.map(cell).join(',')).join('\r\n');
  }
  if(typeof module==='object'){module.exports={model,filter,csv};return;}

  const blank=()=>({text:'',period:'',mode:'',state:'',page:0});
  let session;
  function mount(container,{data,staff,actor,role,policies,button,correction,destination}){
    const admin=['Super Admin','HR Admin'].includes(role);
    if(!session||session.actor!==actor||session.role!==role)
      session={actor,role,team:admin,tab:'records',records:blank(),requests:blank()};
    const s=session;
    if(destination){
      s.tab=destination;
      s.team=admin;
      if(destination!=='policy')s[destination]=blank();
    }
    const e=escapeHtml,icon=HRWorkspaceUI.icon;
    const action=(key,text,symbol='',extra='')=>`<button type="button" data-at="${key}" ${extra}>${symbol?icon(symbol):''}${text}</button>`;
    const option=(value,text,current)=>`<option value="${e(value)}" ${current===value?'selected':''}>${e(text)}</option>`;
    const badge=state=>`<span class="at-badge" data-state="${e(state)}">${e(state)}</span>`;
    const identity=p=>`<span class="at-person"><strong>${e(p.name)}</strong><small>${e(p.id)}</small></span>`;
    const cell=(name,value)=>`<span data-label="${name}">${value}</span>`;
    const tabs=[['records','Records','calendar-days'],['requests','Corrections','clipboard-check'],['policy',admin?'Policy & settings':'My policy','sliders-horizontal']];
    container.innerHTML=`<div class="at-page">
      <div class="at-top"><div><h2 data-title></h2><p>${e(new Date(E.companyDate()+'T12:00:00Z').toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}))} · India time</p></div>
        <div class="at-actions">${admin?action('scope','','','class="secondary-button"'):''}${button('Refresh','refresh',false,'','refresh-cw')}${button('New correction','correction',true,'','plus')}</div>
      </div>
      <div class="at-metrics"></div>
      <div class="at-tabs" role="group" aria-label="Attendance views"></div>
      <div class="at-panel" data-list></div>
      <div data-policy hidden>${policies()}</div>
    </div>`;
    const page=container.firstElementChild,$=selector=>page.querySelector(selector);
    const list=$('[data-list]');
    let m,matched;
    function overview(){
      m=model(data,staff,actor,role,s.team);
      $('[data-title]').textContent=m.all?'Team attendance':'My attendance';
      if(admin)$('[data-at="scope"]').innerHTML=icon(m.all?'user':'users')+(m.all?'My records':'Team records');

      $('.at-metrics').innerHTML=m.metrics.map(([name,n,symbol],i)=>action('metric',
        `<span class="at-icon">${icon(symbol)}</span><span><span>${name}</span><strong>${n}</strong><small>${i===3?'All dates':'Today'}</small></span>`,'',`data-index="${i}"`)).join('');
      showTab();
    }
    function showTab(){
      $('.at-tabs').innerHTML=tabs.map(([key,name,symbol])=>action(key,name+(key==='requests'&&m.pending?` <b>${m.pending}</b>`:''),symbol,`aria-pressed="${s.tab===key}"`)).join('');
      const policy=s.tab==='policy',requests=s.tab==='requests';
      $('[data-policy]').hidden=!policy;
      list.hidden=policy;
      list.id=requests?'lbCorrections':'atRecords';
      if(policy){refreshIcons();return;}
      const q=s[s.tab],rows=m[s.tab];
      const months=[...new Set([m.today.slice(0,7),...rows.map(r=>r.date.slice(0,7))])].sort().reverse();
      const states=requests?['Pending review','Approved','Rejected']:['In progress','Completed','Missing out','On leave','Check times'];
      list.innerHTML=`<div class="at-toolbar"><h3>${requests?'Correction requests':'Attendance history'}</h3>
        ${requests?'<small>Pending requests appear first. Only approved changes update attendance.</small>':action('export','Export CSV','download')}</div>
        <div class="at-filters">
          <label>${icon('search')}<input type="search" aria-label="Search records" placeholder="${m.all?'Name, ID or date':'Search by date'}" data-filter="text" value="${e(q.text)}"></label>
          <select aria-label="Period" data-filter="period">${option('','All dates',q.period)}${option('today','Today',q.period)}${months.map(v=>option(v,new Date(v+'-01T12:00Z').toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}),q.period)).join('')}</select>
          <select aria-label="Status" data-filter="state">${option('','All statuses',q.state)}${states.map(v=>option(v,v,q.state)).join('')}</select>
          ${requests?'':`<select aria-label="Work mode" data-filter="mode">${option('','All modes',q.mode)}${['WFO','WFH','Leave'].map(v=>option(v,v,q.mode)).join('')}</select>`}
          ${action('reset','Clear','rotate-ccw')}
        </div><div data-results></div>`;
      update();
    }
    function historyRow(r){
      return `<details class="at-entry"><summary class="at-grid">
        ${identity(r.person)}${cell('Date',D.date(r.date))}${cell('Mode',r.mode)}
        ${cell('Clock-in',r.start)}${cell('Clock-out',r.end+(r.nextDay?' +1':''))}
        ${cell('Hours',r.duration)}${cell('Status',badge(r.state))}${icon('chevron-down')}
      </summary><div class="at-more">
        <span>Verification <strong>${e(r.verification)}</strong></span>
        <span>Shift <strong>${e(r.shift||'—')}</strong></span>
        <span>Correction <strong>${e(label(r.correctionStatus)||'None')}</strong></span>
        ${r.nextDay?'<span>Clocked out on '+D.date(E.companyDate(r.checkOutAt))+'</span>':''}
        ${r.employeeId===actor&&r.state!=='On leave'&&r.correctionStatus!=='PENDING_REVIEW'?action('correct','Request correction','square-pen',`data-row="${matched.indexOf(r)}"`):''}
      </div></details>`;
    }
    function requestRow(c){
      const p=c.proposed,original=c.original||{};
      return `<article class="at-request">
        <div>${identity(c.person)}<strong>${D.date(c.date)}</strong>${badge(c.state)}</div>
        <div class="at-times"><span>Recorded <strong>${E.companyTime(original.checkInAt)} – ${E.companyTime(original.checkOutAt)}</strong></span>
        <span>Requested <strong>${e(p.clockIn)} – ${e(p.clockOut)}${p.clockOutNextDay?' +1':''} · ${p.workMode==='WFH'?'WFH':'WFO'}</strong></span></div>
        <p>${e(c.reason)}</p>
        ${c.review?button('Review','review',false,c.id,'clipboard-check'):`<small>${e(c.decision_note||(c.pending?'Awaiting administrator review':'Decision recorded'))}</small>`}
      </article>`;
    }
    function update(){
      const q=s[s.tab],requests=s.tab==='requests';
      matched=filter(m[s.tab],q,m.today);
      q.page=Math.max(0,Math.min(q.page,Math.ceil(matched.length/size)-1));
      const start=q.page*size,rows=matched.slice(start,start+size);
      if(!requests)$('[data-at="export"]').disabled=!matched.length;
      const headers=['Employee','Date','Mode','Clock-in','Clock-out','Hours','Status'];
      $('[data-results]').innerHTML=rows.length?`
        ${requests?'':`<div class="at-grid at-columns">${headers.map(v=>'<span>'+v+'</span>').join('')}</div>`}
        ${rows.map(requests?requestRow:historyRow).join('')}
        <footer><span role="status">${start+1}–${start+rows.length} of ${matched.length} ${requests?'request':'record'}${matched.length===1?'':'s'}</span>
        <div>${action('prev','Previous','chevron-left',start?'':'disabled')}${action('next','Next','chevron-right',start+size>=matched.length?'disabled':'')}</div></footer>`
        :`<div class="at-empty" role="status">${icon('calendar-search')}<strong>${m[s.tab].length?'No matches for these filters':requests?'No correction requests yet':'No attendance recorded yet'}</strong>
        ${m[s.tab].length?action('reset','Clear filters'):requests?'Submit a request to correct your own times.':'Clock-ins and approved leave will appear here.'}</div>`;
      refreshIcons();
    }
    page.addEventListener('input',event=>{
      const field=event.target.dataset.filter;
      if(!field)return;
      Object.assign(s[s.tab],{[field]:event.target.value,page:0});
      update();
    });
    page.addEventListener('click',event=>{
      const b=event.target.closest('[data-at]');
      if(!b)return;
      const key=b.dataset.at;
      if(key==='scope'){
        s.team=!s.team;s.records=blank();s.requests=blank();
        if(s.tab==='policy')s.tab='records';
        overview();return;
      }
      if(key==='correct'){correction(matched[Number(b.dataset.row)]);return;}
      if(key==='export'){
        const url=URL.createObjectURL(new Blob(['\uFEFF',csv(matched)],{type:'text/csv;charset=utf-8'}));
        const a=document.createElement('a');a.href=url;a.download='attendance-'+(m.all?'team':'personal')+'-'+m.today+'.csv';a.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);return;
      }
      if(key==='metric'){
        const i=Number(b.dataset.index);
        s.tab=i===3?'requests':'records';
        s[s.tab]={...blank(),period:i===3?'':'today',state:i===3?'Pending review':m.metrics[i][0]};
      }else if(key==='reset')s[s.tab]=blank();
      else if(key==='prev'||key==='next'){s[s.tab].page+=key==='prev'?-1:1;update();return;}
      else s.tab=key;
      showTab();
    });
    overview();
  }
  root.AttendancePage={mount};
})(typeof window==='undefined'?globalThis:window);
