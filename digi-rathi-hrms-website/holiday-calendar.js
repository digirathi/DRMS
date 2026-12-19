(() => {
  const page = document.getElementById('holidays');
  const monthLabel = new Intl.DateTimeFormat('en-IN', {month:'long', year:'numeric', timeZone:'UTC'});
  const dayLabel = new Intl.DateTimeFormat('en-IN', {weekday:'short', day:'numeric', month:'short', timeZone:'UTC'});
  let month;

  function render(step = 0, focusDate) {
    const today = EmployeeDomain.companyDate();
    page.querySelector('#hcAdmin').hidden = !(appState.backendUser && appState.role === 'Super Admin' && !appState.isMockBypass);
    if (!step) month = new Date((focusDate || today).slice(0, 7) + '-01T00:00:00Z');
    else month.setUTCMonth(month.getUTCMonth() + step);

    const prefix = month.toISOString().slice(0, 8);
    const holidays = new Map();
    for (const holiday of leaveStore.holidays) {
      const date = HRDomain.isoDate(holiday.date);
      if (holiday.isActive === false || !date.startsWith(prefix)) continue;
      const names = holidays.get(date) || [];
      names.push(escapeHtml(holiday.name));
      holidays.set(date, names);
    }

    const first = month.getUTCDay();
    const last = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate();
    const rows = [], list = [];
    for (let start = 1 - first; start <= last; start += 7) {
      const cells = [];
      for (let day = start; day < start + 7; day++) {
        if (day < 1 || day > last) {
          cells.push('<td class="hc-empty"></td>');
          continue;
        }
        const date = prefix + String(day).padStart(2, '0');
        const name = holidays.get(date)?.join(' · ');
        const current = date === today ? ' aria-current="date"' : '';
        cells.push(`<td${name ? ' class="hc-holiday"' : ''}>
          <time datetime="${date}"${current}>${day}</time>
          ${name ? `<strong>${name}</strong>` : ''}
        </td>`);
        if (name) list.push(`<li><time datetime="${date}">${dayLabel.format(new Date(date))}</time>${name}</li>`);
      }
      rows.push('<tr>' + cells.join('') + '</tr>');
    }
    page.querySelector('#hcMonth').textContent = monthLabel.format(month);
    page.querySelector('#hcDays').innerHTML = rows.join('');
    page.querySelector('#hcList').innerHTML = list.length
      ? '<ul>' + list.join('') + '</ul>' : '<p>No company holidays scheduled this month.</p>';
  }

  page.querySelectorAll('[data-month]').forEach(button => {
    button.addEventListener('click', () => render(Number(button.dataset.month)));
  });
  window.renderHolidayCalendar = date => render(0, date);
})();
