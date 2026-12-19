const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const app = fs.readFileSync(require.resolve('../app.js'), 'utf8');
const script = fs.readFileSync(require.resolve('../holiday-calendar.js'), 'utf8');

test('holiday calendar is available to every signed-in role', () => {
  const context = {appState:{}};
  vm.runInNewContext(app.slice(app.indexOf('function canAccess('), app.indexOf('function roleNotifications(')), context);
  assert.equal(context.canAccess('holidays'), false);
  context.appState.backendUser = {};
  for (const role of ['Employee','Team Lead','HR Admin','Super Admin']) {
    context.appState.role = role;
    assert.equal(context.canAccess('holidays'), true);
  }
});

test('calendar highlights active dates, crosses years and handles leap days', () => {
  const elements = {}, clicks = {};
  const page = {
    querySelector: id => elements[id] ||= {},
    querySelectorAll: () => [-1,0,1].map(month => ({
      dataset:{month}, addEventListener: (_,fn) => clicks[month] = fn
    }))
  };
  const context = {
    window:{}, appState:{role:'Employee',backendUser:{}}, document:{getElementById:()=>page}, HRDomain:require('../domain'),
    EmployeeDomain:{companyDate:()=> '2027-12-31'},
    leaveStore:{holidays:[
      {date:'2027-12-31',name:'Year end'},
      {date:'2028-01-01',name:'Inactive',isActive:false},
      {date:'2028-02-29',name:'Leap <day>'}
    ]}
  };
  vm.runInNewContext(app.slice(app.indexOf('function escapeHtml('),app.indexOf('function escapeAttr(')) + script, context);
  context.window.renderHolidayCalendar();
  assert.equal(elements['#hcAdmin'].hidden,true);
  context.appState.role='Super Admin';
  context.window.renderHolidayCalendar();
  assert.equal(elements['#hcAdmin'].hidden,false);
  const days = () => elements['#hcDays'].innerHTML;
  assert.match(days(), /aria-current="date">31/);
  assert.match(days(), /hc-holiday/);
  clicks[1]();
  assert.equal(elements['#hcMonth'].textContent, 'January 2028');
  assert.match(elements['#hcList'].innerHTML, /No company holidays/);
  assert.equal(days().match(/<td/g).length, 42);
  clicks[1]();
  assert.equal(days().match(/<time/g).length, 29);
  assert.match(days(), /Leap &lt;day&gt;/);
  clicks[-1]();
  clicks[-1]();
  assert.equal(elements['#hcMonth'].textContent, 'December 2027');
  clicks[-1]();
  clicks[0]();
  assert.match(days(), /Year end/);
});
