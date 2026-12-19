const {test}=require('node:test');
const assert=require('node:assert/strict');
const Excel=require('../exceljs.min.js');
const {download,read}=require('../holiday-import');
const current=[{id:'existing',name:'Old name',date:'2099-01-01',version:3}];

test('Excel round trip skips unchanged rows and previews new dates and renamed holidays',async()=>{
  const bytes=await download(Excel,current);
  assert.deepEqual(await read(Excel,bytes,current,'2098-01-01'),[]);
  const book=new Excel.Workbook();
  await book.xlsx.load(bytes);
  const sheet=book.getWorksheet('Holidays');
  sheet.getCell('B2').value='New name';
  sheet.addRow(['01/02/2099','Company day']);
  const parse=async()=>read(Excel,await book.xlsx.writeBuffer(),current,'2098-01-01');
  const changes=await parse();
  assert.equal(changes[0].version,3);
  assert.equal(changes[0].name,'New name');
  assert.equal(changes[1].date,'2099-02-01');
  sheet.addRow(['2099-02-01','Duplicate']);
  await assert.rejects(parse,/Row 4: Duplicate/);
  sheet.getCell('A4').value='31/02/2099';
  await assert.rejects(parse,/Row 4: Enter an Excel date/);
  sheet.getCell('A4').value='2090-01-01';
  await assert.rejects(parse,/today or later/);
});

test('cloud holiday import enforces Super Admin and saves all changes together',async()=>{
  const h=await require('./cloud-harness.cjs').harness();
  try {
    const sa=await h.setup();
    const hr=await (await h.add(sa,'calendar-hr@example.test','HR_ADMIN')).activate();
    const emp=await (await h.add(sa,'calendar-emp@example.test')).activate();
    const save=(actor,rows)=>actor.call('/api/v1/settings/holidays/import','POST',{reason:'Annual calendar',rows});
    const list=async actor=>(await actor.call('/api/v1/local/bootstrap')).body.extra.holidays;
    const rows=[{date:'2099-01-01',name:'January day'},{date:'2099-02-01',name:'February day'}];
    for(const actor of [hr.client,emp.client]) assert.equal((await save(actor,rows)).status,403);
    assert.equal((await save(sa,rows)).body.count,2);
    const [jan,feb]=await list(emp.client);
    assert.equal(feb.name,'February day');
    assert.equal((await save(sa,[{...jan,name:'Renamed'}, {...feb,version:0}])).status,409);
    assert.equal((await list(sa))[0].name,'January day');
    assert.equal((await save(sa,[{...jan,name:'Renamed'}])).body.count,1);
    assert.deepEqual((await list(sa)).map(h=>h.name),['Renamed','February day']);
  } finally { await h.close(); }
});
