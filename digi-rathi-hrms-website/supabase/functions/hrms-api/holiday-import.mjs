// Both adapters call this inside their write transaction, before any changes.
export function holidayChanges(rows, current, today, check, isoDate) {
  check(Array.isArray(rows) && rows.length > 0 && rows.length <= 366, 'Upload 1 to 366 holiday changes.');
  const existing = new Map(current.map(h => [isoDate(h.date), h]));
  const seen = new Set();
  return rows.map(row => {
    const date = isoDate(row?.date);
    const name = typeof row?.name === 'string' ? row.name.trim() : '';
    check(date && date === row.date, 'Enter a valid holiday date.');
    check(!seen.has(date), 'Duplicate date: ' + date);
    seen.add(date);
    check(name.length >= 2 && name.length <= 100, 'Enter a name of 2–100 characters for ' + date + '.');
    const old = existing.get(date);
    check(old ? old.id === row.id && old.version === row.version : !row.id && row.version == null,
      'The calendar changed for ' + date + '. Refresh and review the file again.', 409);
    check(old || date >= today, 'New holidays must be today or later: ' + date);
    return {date, name, old};
  }).filter(change => change.old?.name !== change.name);
}
