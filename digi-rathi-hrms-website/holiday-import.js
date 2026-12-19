(function(root) {
  'use strict';
  const D = typeof module === 'object' ? require('./domain') : root.HRDomain;
  const headers = ['Date (DD/MM/YYYY)', 'Holiday name'];

  async function download(Excel, holidays) {
    const book = new Excel.Workbook();
    const sheet = book.addWorksheet('Holidays', {views:[{state:'frozen', ySplit:1}]});
    sheet.columns = [{width:26}, {width:55}];
    sheet.getColumn(1).numFmt = 'dd/mm/yyyy';
    sheet.getColumn(2).numFmt = '@';
    const title = sheet.addRow(headers);
    title.height = 26;
    title.eachCell(cell => {
      cell.font = {bold:true, color:{argb:'FFFFFFFF'}};
      cell.fill = {type:'pattern', pattern:'solid', fgColor:{argb:'FF4338CA'}};
      cell.alignment = {vertical:'middle', indent:1};
    });
    for (const h of holidays) {
      sheet.addRow([new Date(D.isoDate(h.date) + 'T00:00:00Z'), h.name]);
    }
    const guide = book.addWorksheet('Instructions');
    guide.getColumn(1).width = 106;
    for (const line of [
      'On the Holidays sheet, enter one date and holiday name per row. Keep the column headings.',
      'Use Excel dates or DD/MM/YYYY. New holidays must be today or later.',
      'Changing a name updates that date. Adding a date creates a holiday. Removing a row does not delete it.',
      'To move or remove a holiday, use Settings. Upload up to 366 changes at a time.',
      'Save as .xlsx, upload and review your changes before confirming.'
    ]) guide.addRow([line]);
    return book.xlsx.writeBuffer();
  }

  async function read(Excel, bytes, current, today) {
    const book = new Excel.Workbook();
    try { await book.xlsx.load(bytes); }
    catch { throw Error('Choose a readable, unprotected .xlsx file.'); }
    const sheet = book.getWorksheet('Holidays');
    D.requireValue(sheet && headers.every((h,i) => sheet.getRow(1).getCell(i+1).text === h),
      'Use the downloaded Holidays sheet with its original headings.');
    const saved = new Map(current.map(h => [D.isoDate(h.date),h]));
    const seen = new Set(), changes = [];
    sheet.eachRow((row,n) => {
      if (n === 1) return;
      const raw = row.getCell(1).value, label = row.getCell(2).value;
      const check = (ok,msg) => D.requireValue(ok, 'Row ' + n + ': ' + msg);
      row.eachCell((cell,i) => check(i <= 2 || !cell.text.trim(), 'Remove data outside the two columns.'));
      if (!String(raw ?? '').trim() && !String(label ?? '').trim()) return;
      const date = raw instanceof Date && Number.isFinite(raw.getTime())
        ? raw.toISOString().slice(0,10) : typeof raw === 'string' ? D.isoDate(raw) : '';
      check(date, 'Enter an Excel date or DD/MM/YYYY.');
      check(!seen.has(date), 'Duplicate date ' + D.date(date) + '.');
      seen.add(date);
      const name = typeof label === 'string' ? label.trim() : '';
      check(name.length >= 2 && name.length <= 100, 'Enter a holiday name of 2–100 characters as plain text.');
      const old = saved.get(date);
      if (old?.name === name) return;
      check(old || date >= today, 'New holidays must be today or later.');
      changes.push({date, name, id:old?.id, version:old?.version, previous:old?.name});
    });
    D.requireValue(seen.size, 'Enter at least one holiday on the Holidays sheet.');
    D.requireValue(changes.length <= 366, 'Upload up to 366 changes at once.');
    return changes.sort((a,b) => a.date.localeCompare(b.date));
  }

  if (typeof module === 'object') { module.exports = {download, read}; return; }
  const U = HRWorkspaceUI;
  const allowed = () => appState.backendUser && !appState.isMockBypass && appState.role === 'Super Admin';
  document.getElementById('hcDownload').addEventListener('click', async event => {
    if (!allowed()) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const bytes = await download(await root.loadExcelLibrary(), leaveStore.holidays);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([bytes], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
      link.download = 'DRMS-Holidays.xlsx';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch (error) { showToast(error.message,'danger'); }
    finally { button.disabled = false; }
  });

  document.getElementById('hcUpload').addEventListener('click', () => {
    if (!allowed()) return;
    const actor = currentUser().id;
    const active = form => form.isConnected && form.closest('dialog').open && allowed() && currentUser().id === actor;
    U.dialog('Upload holiday calendar', 'Use Download Excel to get the current calendar. Add one holiday per row or edit names on existing dates.',
      '<label>Excel workbook (.xlsx, up to 2 MB)<input type="file" name="file" accept=".xlsx" required></label>',
      async ({file},form) => {
        D.requireValue(/\.xlsx$/i.test(file.name) && file.size <= 2*1024*1024, 'Choose an .xlsx file up to 2 MB.');
        const changes = await read(await root.loadExcelLibrary(), await file.arrayBuffer(), leaveStore.holidays, EmployeeDomain.companyDate());
        if (!active(form)) return;
        if (!changes.length) return U.finish('The calendar already matches these holidays.');
        const added = changes.filter(row => !row.id).length;
        const rows = changes.map(row => U.row([D.date(row.date), row.id ? escapeHtml(row.previous) : 'New', escapeHtml(row.name)]));
        U.dialog('Review holidays', added + ' new, ' + (changes.length-added) + ' updated. Dates missing from the file will be kept.',
          U.table(['Date','Current','New name'],rows) + U.area('Audit reason','reason','','required minlength="5" maxlength="500"'),
          async ({reason},review) => {
            if (!active(review)) return;
            const result = await apiRequest('/api/v1/settings/holidays/import', {
              method:'POST', body:JSON.stringify({reason, rows:changes.map(({date,name,id,version})=>({date,name,id,version}))})
            });
            if (active(review)) U.finish('Saved ' + result.count + ' holiday changes.');
            try {
              await LocalHRMS.reload();
              renderAll();
              if (appState.activeView === 'holidays') root.renderHolidayCalendar(changes[0].date);
            } catch { showToast('Holidays saved. Refresh the page to see the changes.','danger'); }
          }, 'Save holidays');
      }, 'Review changes');
  });
})(globalThis);
