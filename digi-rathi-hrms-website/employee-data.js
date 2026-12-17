(() => {
  const colors = ['#3574d4', '#109886', '#dd9130', '#9463cf', '#df6476'];
  const department = p => p.dept?.trim() || 'Unassigned';
  const sum = values => values.reduce((a,b) => a+b, 0);
  const money = value => '₹' + value.toLocaleString('en-IN', {maximumFractionDigits:2});

  function group(rows, key, weight = () => 1) {
    const counts = new Map();
    for (const row of rows) {
      const label = key(row) || 'Unassigned';
      counts.set(label, (counts.get(label) || 0) + weight(row));
    }
    return [...counts].sort((a,b) => b[1]-a[1]);
  }

  function summarize(data, dept, days, today) {
    const staff = data.employees.filter(p => !dept || department(p) === dept);
    const active = staff.filter(p => p.status === 'Active');
    const salaries = active.filter(p => p.monthlyGross != null && Number.isFinite(Number(p.monthlyGross)));
    const gross = p => Number(p.monthlyGross);
    const ids = new Set(staff.map(p => p.id));
    const dates = Array.from({length:days}, (_,i) =>
      new Date(Date.parse(today) - (days-1-i)*86400000).toISOString().slice(0,10));
    const daily = new Map(dates.map(date => [date,new Map()]));
    for (const r of data.records) {
      if (ids.has(r.employeeId) && r.status !== 'ON_LEAVE' && (r.checkInAt || r.clockIn)) {
        daily.get(r.date)?.set(r.employeeId, r.mode === 'WFH' ? 'Home' : 'Office');
      }
    }
    const modes = [...daily.values()].flatMap(day => [...day.values()]);
    const requests = (data.hr?.requests || []).filter(r =>
      ids.has(r.employee_id) && r.dates?.some(date => daily.has(date)));
    const approved = requests.filter(r => ['APPROVED','CANCELLATION_REQUESTED'].includes(r.status));
    const leaveDays = r => r.dates.filter(date => daily.has(date)).length * (r.day_type === 'FULL' ? 1 : .5);
    return {
      staff, active, salaries, total:sum(salaries.map(gross)),
      costs:group(salaries,department,gross), departments:group(active,department),
      shifts:group(active,p => p.shift), jobs:group(active,p => p.designation),
      accounts:group(active,p => ({ACTIVE:'Ready',INVITED:'Invited',PASSWORD_SETUP:'Password setup'}[p.accountState] || 'Unknown')),
      dates, trend:[...daily.values()].map(day => day.size), modes:group(modes,m => m),
      requests:group(requests,r => r.status.replaceAll('_',' ').toLowerCase()),
      leave:sum(approved.map(leaveDays))
    };
  }

  function chart(title, note, body) {
    return `<section class="sa-panel"><h3>${title}</h3><p>${note}</p>${body || '<p>No matching records.</p>'}</section>`;
  }

  function breakdown(rows, ring=false, format=String) {
    if (!rows.length) return '';
    const total = sum(rows.map(([,n]) => n));
    let start = 0;
    const stops = rows.map(([,n],i) => {
      const end = start + 100*n/total;
      const stop = `${colors[i]} ${start}% ${end}%`;
      start = end;
      return stop;
    });
    const list = rows.map(([label,n],i) => `<div class="ed-row">
      ${ring ? `<i style="background:${colors[i]}"></i>` : ''}
      <span>${escapeHtml(label)}</span><b>${format(n)}${ring ? ` · ${Math.round(n*100/total)}%` : ''}</b>
      ${ring ? '' : `<div><i style="width:${100*n/(rows[0][1] || 1)}%"></i></div>`}
    </div>`).join('');
    return `<div class="ed-breakdown">${ring ? `<div class="ed-ring" aria-hidden="true" style="background:conic-gradient(${stops.join(',')})"><strong>${total}</strong></div>` : ''}<div class="ed-list">${list}</div></div>`;
  }

  function columns({dates,trend}) {
    const peak = Math.max(1,...trend);
    return `<div class="ed-scroll"><div class="ed-columns">${trend.map((n,i) =>
      `<div title="${dates[i]} · ${n} check-ins"><b>${n}</b><i style="height:${104*n/peak}px"></i><small>${dates[i].slice(8)}/${dates[i].slice(5,7)}</small></div>`
    ).join('')}</div></div>`;
  }

  window.renderEmployeeData = function render() {
    const root = document.getElementById('data');
    if (!canAccess('data')) return root.replaceChildren();
    const data = window.LocalHRMS?.data;
    if (!data) { root.textContent = 'Waiting for employee records…'; return; }
    const departments = [...new Set(data.employees.map(department))].sort();
    const selected = root.querySelector('#ed-dept')?.value;
    const dept = departments.includes(selected) ? selected : '';
    const days = Number(root.querySelector('#ed-days')?.value || 7);
    const today = EmployeeDomain.companyDate();
    const s = summarize(data,dept,days,today);
    const cards = [
      ['Active employees',s.active.length,`${s.staff.length-s.active.length} inactive`],
      ['Monthly gross',s.salaries.length ? money(s.total) : '—',`${s.salaries.length} active salaries recorded`],
      ['Recorded check-ins',sum(s.trend),`One per person per day · last ${days} days`],
      ['Approved leave days',s.leave,`Includes half days · last ${days} days`]
    ];
    root.innerHTML = `<div class="hn-stack sa-dashboard ed-page">
      <header class="lb-title"><div><span class="ew-eyebrow">Data</span><h2>Employee overview</h2>
      <p>Current workforce as of ${HRDomain.date(today)}</p></div>
      <label>Department<select id="ed-dept"><option value="">All departments</option>${departments.map(d =>
        `<option ${dept===d?'selected':''}>${escapeHtml(d)}</option>`).join('')}</select></label></header>
      <div class="sa-stats">${cards.map(([label,value,note]) => `<div class="sa-panel"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`).join('')}</div>
      <div class="ed-grid">
        ${chart('Department size','Active employees',breakdown(s.departments))}
        ${chart('Account setup','Sign-in status of active employees',breakdown(s.accounts,true))}
        ${chart('Job titles','Active employees by designation',breakdown(s.jobs))}
        ${chart('Shift allocation','Active employees by scheduled shift',breakdown(s.shifts))}
      </div>
      ${chart('Monthly gross by department','Current salaries of active employees with recorded pay, before deductions.',breakdown(s.costs,false,money))}
      <header class="lb-title"><div><h2>Attendance &amp; leave</h2><p>${HRDomain.date(s.dates[0])} – ${HRDomain.date(today)} · Includes inactive employees with records.</p></div>
      <label>Activity period<select id="ed-days">${[7,14,30].map(n => `<option value="${n}" ${days===n?'selected':''}>Last ${n} days</option>`).join('')}</select></label></header>
      ${chart('Daily check-ins','Each employee counts once per day. Zero means no check-ins recorded.',columns(s))}
      <div class="ed-grid">
        ${chart('Work location','Share of recorded employee check-ins',breakdown(s.modes,true))}
        ${chart('Leave requests','Requests with leave dates in this period, by current status',breakdown(s.requests))}
      </div></div>`;
    root.onchange = event => {
      const id = event.target.id;
      render();
      root.querySelector('#'+id)?.focus({preventScroll:true});
    };
  };
})();

