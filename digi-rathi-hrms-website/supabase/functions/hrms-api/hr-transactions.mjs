import {asyncMap,asyncFilter,asyncFind,asyncSome,asyncEvery,asyncEach} from './async-tools.mjs';
'use strict';

import crypto from 'node:crypto';
import D from './domain.mjs';
import P from './attendance-policy.mjs';
const pending = ['PENDING_APPROVAL', 'CANCELLATION_REQUESTED'],
  reserved = ['PENDING_APPROVAL', 'APPROVED', 'CANCELLATION_REQUESTED'];
const policyDefaults = {
  name: 'Annual leave',
  code: 'AL',
  description: '',
  isPaid: true,
  displayColor: '#5146d9',
  leavesAllowedPerYear: 0,
  weekendsBetweenLeave: 'NOT_CONSIDERED',
  holidaysBetweenLeave: 'NOT_CONSIDERED',
  creditableOnAccrualBasis: false,
  accrualFrequency: 'YEARLY',
  accrualAmount: 0,
  allowedUnderProbation: true,
  allowedUnderNoticePeriod: true,
  encashmentEnabled: false,
  encashmentMinBalance: 0,
  encashmentMaxDays: 0,
  carryForwardEnabled: false,
  maximumCarryForward: 0,
  carryForwardExpiryDays: 0,
  maxLeavesAllowedInMonth: null,
  continuousLeavesAllowed: null,
  negativeLeavesAllowed: false,
  negativeBalanceLimit: 0,
  futureDatedLeavesAllowed: true,
  futureDatedAllowedAfterDays: 0,
  backdatedLeavesAllowed: true,
  backdatedAllowedUpToDays: 30,
  applyLeavesForNextYearTill: null,
  active: true
};
function createHR({
  readJoiningDate,
  db,
  now,
  check,
  tx,
  audit,
  notifications,
  policyAt,
  weekend,
  record,
  holidays
}) {
  const get = async (s, ...v) => await db.prepare(s).get(...v),
    all = async (s, ...v) => await db.prepare(s).all(...v),
    run = async (s, ...v) => await db.prepare(s).run(...v),
    today = () => P.companyDate(now());
  const log = async (a, action, id, v) => {
    await run('INSERT INTO LeaveAuditLog(actor,action,target,detail,at) VALUES(?,?,?,?,?)', a.id, action, id, JSON.stringify(v), new Date(now()).toISOString());
    await audit(a.id, action, id, v);
  };
  const person = async id => await get('SELECT * FROM employees WHERE id=?', id);
  const operations=a=>check(['SUPER_ADMIN','HR_ADMIN'].includes(a.role),'Administrator access required.',403);
  const sa = a => check(a.role === 'SUPER_ADMIN', 'Only Super Admin can manage leave policies or finalize salary slips.', 403);
  async function manage(a,id){const actor=await person(a.id);check(actor?.active&&D.canReview(actor.role,actor.id,await person(id)),'An independent eligible administrator must review this leave.',403);}
  const types = async () => (await all('SELECT * FROM leave_types')).map(r => ({
    ...JSON.parse(r.payload),
    id: r.id,
    version: r.version
  }));
  // A zero-quota paid policy is not an entitlement. Super Admin explicitly assigns annual quotas.
  const mapRequest = r => ({
    ...r,
    employeeId: r.employee_id,
    leaveTypeId: r.type_id,
    startDate: r.start_date,
    endDate: r.end_date,
    dayType: r.day_type,
    isPaid: !!r.is_paid,
    policy: JSON.parse(r.policy_snapshot),
    dates: JSON.parse(r.dates)
  });
  const requests = async () => (await all('SELECT * FROM leave_requests ORDER BY created_at DESC')).map(mapRequest);
  async function balance(id,type,year){
    const stored=await get('SELECT * FROM leave_balances WHERE employee_id=? AND type_id=? AND year=?',id,type,year);
    const b=stored||{employee_id:id,type_id:type,year,opening:0,used:0,adjustments:0,carry_days:0,carry_expires:null,version:0};
    const pending=(await get("SELECT COALESCE(SUM(days),0) AS n FROM leave_requests WHERE employee_id=? AND type_id=? AND year=? AND status='PENDING_APPROVAL'",id,type,year)).n;
    let carryUnused=0,expiredCarry=0;
    if(b.carry_days){
      const items=await all("SELECT dates,day_type,created_at FROM leave_requests WHERE employee_id=? AND type_id=? AND year=? AND status IN ('PENDING_APPROVAL','APPROVED','CANCELLATION_REQUESTED')",id,type,year);
      const usedBeforeExpiry=items.filter(r=>P.companyDate(Date.parse(r.created_at))<=b.carry_expires).reduce((sum,r)=>sum+JSON.parse(r.dates).filter(d=>d<=b.carry_expires).length*(r.day_type==='FULL'?1:0.5),0);
      carryUnused=Math.max(0,b.carry_days-usedBeforeExpiry);
      if(today()>b.carry_expires)expiredCarry=carryUnused;
    }
    return {...b,reserved:pending,carryUnused:carryUnused-expiredCarry,expiredCarry,available:b.opening+b.adjustments+b.carry_days-expiredCarry-b.used-pending};
  }
  const fullLeave = async (id, day) => !!(await get('SELECT request_id FROM leave_absence WHERE employee_id=? AND date=?', id, day));
 async function canViewSlip(a,row){
    if(a.role==='SUPER_ADMIN')return true;
    if(row.status==='DRAFT')return D.canReview(a.role,a.id,await person(row.employee_id));
    return row.employee_id===a.id||a.role==='HR_ADMIN'&&D.canAdminister(a.role,a.id,await person(row.employee_id));
  }
  async function bootstrap(a) {
    const visible = r => a.role !== 'EMPLOYEE' || r.employee_id === a.id;
    return {
      leaveTypes: await types(),
      requests: (await requests()).filter(visible),
      balances: await asyncMap((await all('SELECT * FROM leave_balances')).filter(visible), async b => await balance(b.employee_id, b.type_id, b.year)),
      absences: (await all('SELECT * FROM leave_absence')).filter(visible),
      slips: (await asyncFilter(await all('SELECT id,employee_id,year,month,status,version,finalized_at,snapshot FROM salary_slips ORDER BY year DESC,month DESC'), async r=>await canViewSlip(a,r))).map(({snapshot,...r})=>{if(r.status!=='DRAFT')return r;const s=JSON.parse(snapshot);return {...r,employeeName:s.employeeName,net:s.net,reviewed:s.attendanceReviewed&&s.reviewedStatutory&&s.unresolved===0};}),
      notificationSettings: await notifications.settings(),
      emails: await notifications.list(a)
    };
  }
  async function event(r,kind,review=false,actorId=null){
    const employee=await person(r.employee_id);
    const payload={
      employeeName:employee.name,leaveName:JSON.parse(r.policy_snapshot).name,
      startDate:r.start_date,endDate:r.end_date,days:r.days,requestId:r.id,
      requestStatus:r.status,requestVersion:r.version,path:'/?view=leave'
    };
    const key='leave:'+r.id+':'+r.version+':'+kind;
    if(actorId)payload.reviewerName=(await person(actorId)).name;
    if(!review)await notifications.queue(key,kind,[employee],payload);
    if(!review&&!actorId)return;
    const reviewers=(await all("SELECT * FROM employees WHERE active=1 AND role<>'EMPLOYEE'"))
      .filter(x=>D.canReview(x.role,x.id,employee));
    if(review)await notifications.queue(key,'LEAVE_REVIEW',reviewers,payload);
    else await notifications.queue(key,'LEAVE_DECISION',reviewers,{...payload,outcome:kind});
  }
  async function success(r, action, effect) {
    return {
      success: true,
      id: r.id,
      message: `${(await person(r.employee_id)).name} · ${D.date(r.start_date)} – ${D.date(r.end_date)}: ${action}. ${effect}`
    };
  }
  function validatePolicy(v) {
    const p = {
      ...policyDefaults
    };
    for (const key of Object.keys(p)) if (Object.hasOwn(v, key)) p[key] = v[key];
    check(typeof p.name === 'string' && p.name.trim().length >= 2 && p.name.length <= 80, 'Enter a leave name (2–80 characters).');
    p.name = p.name.trim();
    check(/^[A-Z0-9]{1,10}$/.test(p.code), 'Use an uppercase alphanumeric leave code.');
    check(/^#[0-9a-f]{6}$/i.test(p.displayColor), 'Choose a valid display color.');
    check(typeof p.description === 'string' && p.description.length <= 500, 'Description must be at most 500 characters.');
    for (const k of ['isPaid', 'allowedUnderProbation', 'allowedUnderNoticePeriod', 'negativeLeavesAllowed', 'futureDatedLeavesAllowed', 'backdatedLeavesAllowed', 'active']) check(typeof p[k] === 'boolean', 'Invalid policy option: ' + k);
    for (const k of ['leavesAllowedPerYear', 'encashmentMinBalance', 'encashmentMaxDays', 'maximumCarryForward', 'carryForwardExpiryDays', 'futureDatedAllowedAfterDays', 'backdatedAllowedUpToDays']) check(Number.isFinite(p[k]) && p[k] >= 0 && p[k] <= 366, 'Invalid policy number: ' + k);
    for (const k of ['carryForwardExpiryDays', 'futureDatedAllowedAfterDays', 'backdatedAllowedUpToDays']) check(Number.isInteger(p[k]), 'Use whole days for ' + k);
    for (const k of ['maxLeavesAllowedInMonth', 'continuousLeavesAllowed']) check(p[k] === null || Number.isFinite(p[k]) && p[k] > 0 && p[k] <= 366, 'Enter a positive cap or leave it unlimited.');
    for (const k of ['weekendsBetweenLeave', 'holidaysBetweenLeave']) check(['NOT_CONSIDERED', 'CONSIDERED'].includes(p[k]), 'Choose whether to count weekends and holidays.');
    check(p.creditableOnAccrualBasis === false && p.accrualFrequency === 'YEARLY' && p.accrualAmount === 0, 'Only annual lump-sum allocation is supported.');
    check(typeof p.encashmentEnabled==='boolean'&&typeof p.carryForwardEnabled==='boolean','Choose valid encashment and carry-forward settings.');
    check(Number.isFinite(p.negativeBalanceLimit) && p.negativeBalanceLimit <= 0 && p.negativeBalanceLimit >= -366, 'Invalid negative balance limit.');
    check(!p.applyLeavesForNextYearTill || D.isoDate(p.applyLeavesForNextYearTill), 'Choose a valid next-year application cutoff.');
    return p;
  }
  async function apply(actor,v,manual=false){
    const start=D.isoDate(v.startDate),end=D.isoDate(v.endDate),year=Number(start?.slice(0,4));
    check(start&&end&&start<=end&&start.slice(0,4)===end.slice(0,4),'Choose dates in one calendar year, with end on or after start.');
    check(['FULL','FIRST_HALF','SECOND_HALF'].includes(v.dayType),'Choose full day or half day.');
    check(v.dayType==='FULL'||start===end,'Half-day requests must be for a single date.');
    const reason=D.reason(v.reason),subjectId=manual?v.employeeId:actor.id;
    return await tx(async()=>{
      const subject=await person(subjectId),reviewer=manual?await person(actor.id):null;
      if(manual)check(reviewer?.active&&D.canAdminister(reviewer.role,reviewer.id,subject)&&D.canReview(reviewer.role,reviewer.id,subject),'An independent administrator must record this absence.',403);
      check(subject?.active,'Choose an active employee.',409);
      const p=(await types()).find(t=>t.id===v.typeId&&t.active);
      check(p,'Choose an active leave policy.');
      const current=today(),currentYear=Number(current.slice(0,4));
      const diff=Math.round((Date.parse(start)-Date.parse(current))/86400000);
      check(year>=currentYear&&year<=currentYear+1,'Choose the current or next leave year.');
      if(year>currentYear)check(p.applyLeavesForNextYearTill&&current<=p.applyLeavesForNextYearTill,'This policy is not open for next-year applications.');
      if(diff<0)check(p.backdatedLeavesAllowed&&-diff<=p.backdatedAllowedUpToDays,'The selected date is outside the backdated application window.');
      else if(diff>0)check(p.futureDatedLeavesAllowed&&diff>=p.futureDatedAllowedAfterDays,'The selected date does not meet the future leave notice period.');
      const schedules=await weekend(),holidayDates=new Set((await holidays()).map(h=>h.date)),dates=[];
      for(let day=start;day<=end;day=new Date(Date.parse(day)+86400000).toISOString().slice(0,10)){
        if((p.weekendsBetweenLeave==='CONSIDERED'||!D.weekOff(day,schedules))&&(p.holidaysBetweenLeave==='CONSIDERED'||!holidayDates.has(day)))dates.push(day);
      }
      const weight=v.dayType==='FULL'?1:0.5,days=dates.length*weight;
      check(days>0,'The selected period has no chargeable working days.');
      check(!p.continuousLeavesAllowed||days<=p.continuousLeavesAllowed,'This application exceeds the consecutive leave limit.');
      check(p.allowedUnderProbation||!subject.probation_until||start>subject.probation_until,'This policy excludes leave dates during probation.');
      check(p.allowedUnderNoticePeriod||!subject.notice_start||end<subject.notice_start||subject.notice_end&&start>subject.notice_end,'This policy excludes leave dates during the notice period.');
      const existing=(await requests()).filter(r=>r.employee_id===subjectId&&reserved.includes(r.status));
      for(const r of existing)if(r.dates.some(day=>dates.includes(day))){
        check(v.dayType!=='FULL'&&r.day_type!=='FULL'&&v.dayType!==r.day_type,'These dates overlap an existing leave request.',409);
      }
      if(p.maxLeavesAllowedInMonth)for(const month of new Set(dates.map(d=>d.slice(0,7)))){
        const used=existing.filter(r=>r.type_id===p.id).reduce((sum,r)=>sum+r.dates.filter(d=>d.startsWith(month)).length*(r.day_type==='FULL'?1:0.5),0);
        check(used+dates.filter(d=>d.startsWith(month)).length*weight<=p.maxLeavesAllowedInMonth,'This application exceeds the monthly leave limit.');
      }
      const b=p.isPaid?await balance(subjectId,p.id,year):null;
      if(b){
        check(b.version>0,'Ask Super Admin to assign this annual leave policy first.');
        const eligible=b.carry_expires?dates.filter(day=>day<=b.carry_expires).length*weight:0;
        const unavailable=Math.max(0,b.carryUnused-eligible);
        check(b.available-unavailable-days>=(p.negativeLeavesAllowed?p.negativeBalanceLimit:0),'Not enough available leave balance.');
      }
      if(manual&&v.dayType==='FULL')for(const day of dates){
        check(!(await get('SELECT id FROM attendance WHERE employee_id=? AND date=?',subjectId,day)),'Attendance punches already exist on '+D.date(day)+'.',409);
      }
      const preview={employeeName:subject.name,start,end,days,available:b?.available??null,after:b?b.available-days:null,balanceVersion:b?.version||0,policyVersion:p.version};
      if(manual&&v.preview===true)return preview;
      if(manual)check(v.days===days&&v.balanceVersion===preview.balanceVersion&&v.available===preview.available&&v.policyVersion===p.version,'The absence or balance changed. Preview it again.',409);
      const id=crypto.randomUUID(),status=manual?'APPROVED':'PENDING_APPROVAL';
      await run('INSERT INTO leave_requests(id,employee_id,type_id,start_date,end_date,day_type,days,year,is_paid,status,reason,created_at,policy_snapshot,dates) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        id,subjectId,p.id,start,end,v.dayType,days,year,p.isPaid?1:0,status,reason,new Date(now()).toISOString(),JSON.stringify(p),JSON.stringify(dates));
      if(manual){
        if(b)await run('UPDATE leave_balances SET used=used+?,version=version+1 WHERE employee_id=? AND type_id=? AND year=?',days,subjectId,p.id,year);
        if(v.dayType==='FULL')for(const day of dates)await run('INSERT INTO leave_absence VALUES(?,?,?)',subjectId,day,id);
      }
      await log(actor,manual?'MANUAL_LEAVE_RECORDED':'LEAVE_SUBMITTED',id,{employeeId:subjectId,days,start,end,...(manual?{reason,paidBalanceChange:b?-days:0}:{})});
      const saved=await get('SELECT * FROM leave_requests WHERE id=?',id);
      await event(saved,manual?'LEAVE_APPROVED':'LEAVE_SUBMITTED');
      if(!manual)await event(saved,'LEAVE_REVIEW',true);
      return await success(saved,manual?'absence recorded':'application submitted',b?days+' paid day(s) '+(manual?'used.':'reserved until review.'):'Unpaid leave. No paid balance change.');
    });
  }
  async function decide(a, id, v) {
    return await tx(async () => {
      const r = await get('SELECT * FROM leave_requests WHERE id=?', id);
      check(r, 'Leave request not found.', 404);
      await manage(a, r.employee_id);
      check(pending.includes(r.status) && r.version === Number(v.version), 'This leave request has already been processed by another approver.', 409);
      check(['APPROVED', 'REJECTED'].includes(v.decision), 'Approve or reject this request.');
      const note = D.reason(v.reason);
      let status = v.decision,
        delta = 0;
      if (r.status === 'CANCELLATION_REQUESTED') {
        status = v.decision === 'APPROVED' ? 'CANCELLED' : 'APPROVED';
        if (status === 'CANCELLED') delta = -r.days;
      } else if (status === 'APPROVED') {
        if (r.day_type === 'FULL') for (const day of JSON.parse(r.dates)) check(!(await get('SELECT id FROM attendance WHERE employee_id=? AND date=?', r.employee_id, day)), 'Attendance punches already exist on ' + D.date(day) + '. Use half-day leave or resolve the request.', 409);
        delta = r.days;
      }
      if (r.is_paid && delta) await run('UPDATE leave_balances SET used=used+?,version=version+1 WHERE employee_id=? AND type_id=? AND year=?', delta, r.employee_id, r.type_id, r.year);
      if (status === 'APPROVED' && r.status === 'PENDING_APPROVAL' && r.day_type === 'FULL') for (const day of JSON.parse(r.dates)) await run('INSERT INTO leave_absence VALUES(?,?,?)', r.employee_id, day, r.id);
      if (status === 'CANCELLED') await run('DELETE FROM leave_absence WHERE request_id=?', r.id);
      await run('UPDATE leave_requests SET status=?,decision_note=?,version=version+1 WHERE id=?', status, note, r.id);
      await log(a, 'LEAVE_' + status, r.id, {
        previous: r.status,
        note,
        paidBalanceChange: r.is_paid ? -delta : 0
      });
      const saved = await get('SELECT * FROM leave_requests WHERE id=?', id);
      await event(saved, r.status === 'CANCELLATION_REQUESTED' && status === 'APPROVED' ? 'LEAVE_CANCELLATION_REJECTED' : 'LEAVE_' + status,false,a.id);
      const cancelled=r.status==='CANCELLATION_REQUESTED';
      const action=cancelled?(status==='CANCELLED'?'cancellation approved':'cancellation rejected'):status.toLowerCase();
      const effect=!r.is_paid?'No paid balance change.':cancelled?(delta<0?Math.abs(delta)+' paid day(s) restored.':'Original leave stays approved and the balance is unchanged.'):r.days+' paid day(s) '+(delta>0?'used.':'released from reservation.');
      return await success(saved,action,effect);
    });
  }
  async function cancel(a, id, v) {
    return await tx(async () => {
      const r = await get('SELECT * FROM leave_requests WHERE id=?', id);
      check(r, 'Leave request not found.', 404);
      check(r.employee_id === a.id || D.canAdminister(a.role, a.id, await person(r.employee_id)), 'You cannot cancel this employee’s leave.', 403);
      check(r.version === Number(v.version) && ['APPROVED', 'PENDING_APPROVAL'].includes(r.status), 'This leave request has already been processed by another approver.', 409);
      const note = D.reason(v.reason),
        own = r.employee_id === a.id,
        status = r.status === 'APPROVED' && own ? 'CANCELLATION_REQUESTED' : 'CANCELLED',
        restored = r.is_paid && r.status === 'APPROVED' && status === 'CANCELLED' ? r.days : 0;
      if (restored) await run('UPDATE leave_balances SET used=used-?,version=version+1 WHERE employee_id=? AND type_id=? AND year=?', restored, r.employee_id, r.type_id, r.year);
      if (status === 'CANCELLED') await run('DELETE FROM leave_absence WHERE request_id=?', r.id);
      await run('UPDATE leave_requests SET status=?,decision_note=?,version=version+1 WHERE id=?', status, note, r.id);
      await log(a, 'LEAVE_' + status, r.id, {
        note,
        restored
      });
      const saved = await get('SELECT * FROM leave_requests WHERE id=?', id);
      await event(saved, 'LEAVE_' + status);
      if (status === 'CANCELLATION_REQUESTED') await event(saved, 'LEAVE_REVIEW', true);
      return await success(saved, status === 'CANCELLED' ? 'cancelled' : 'cancellation requested', restored ? `${restored} day(s) restored.` : r.status==='PENDING_APPROVAL'?(r.is_paid?r.days+' paid day(s) released from reservation.':'No paid balance change.'):r.is_paid?'Balance stays used until cancellation is approved.':'No paid balance change.');
    });
  }
  const money = (v, name) => {
    const x = Number(v ?? 0);
    check(Number.isFinite(x) && x >= 0 && x <= 10000000, 'Enter a valid ' + name + '.');
    return Math.round(x * 100) / 100;
  };
  async function calculation(id, year, month, v) {
    const emp = await person(id);
    check(emp,'Choose an employee.');
    const period = `${year}-${String(month).padStart(2, '0')}`,
      p = await policyAt(period + '-01'),
      rows = await all('SELECT * FROM attendance WHERE employee_id=? AND date LIKE ? ORDER BY date', id, period + '%'),
      corrections = await all("SELECT * FROM corrections WHERE employee_id=? AND date LIKE ? AND status='PENDING_REVIEW' ORDER BY id", id, period + '%'),
      leaves = (await requests()).filter(r => r.employee_id === id && ['APPROVED', 'CANCELLATION_REQUESTED'].includes(r.status)),
      pendingLeaves = (await requests()).filter(r => r.employee_id === id && pending.includes(r.status) && r.dates.some(d => d.startsWith(period))),
      records = rows.map(record);
    for (const c of corrections) records.filter(r => r.date === c.date).forEach(r => r.correctionStatus = 'PENDING_REVIEW');
    const excludedDates = new Set(leaves.flatMap(r => r.dates));
    const schedules = await weekend(),
      holidayDates = new Set((await holidays()).map(h => h.date));
    const late = P.monthly({
        employeeId: id,
        records,
        month,
        year,
        shift: emp.shift,
        policy: p,
        isOff: day => D.weekOff(day, schedules) || holidayDates.has(day),
        excludedDates,
        now: now()
      }),
      days = new Date(year, month, 0).getDate(),
      lost = (() => {
        const daily = new Map();
        for (const r of leaves.filter(r => !r.is_paid)) for (const day of r.dates.filter(d => d.startsWith(period))) daily.set(day, Math.min(1, (daily.get(day) || 0) + (r.day_type === 'FULL' ? 1 : .5)));
        return [...daily.values()].reduce((a, b) => a + b, 0);
      })(),
      gross = money(v.gross ?? emp.monthly_gross, 'monthly gross'),
      bonus = money(v.bonus, 'bonus'),
      reimbursement = money(v.reimbursement, 'reimbursement'),
      other = Object.fromEntries(['pfEmployee', 'pfEmployer', 'esic', 'professionalTax', 'tds', 'otherDeduction'].map(k => [k, money(v[k], k)])),
      lwpDeduction = Math.round(gross * lost / days * 100) / 100,
      lateDays = Math.min(late.deductionDays, days - lost),
      lateDeduction = Math.round(gross * lateDays / days * 100) / 100,
      totalEarnings = Math.round((gross + bonus + reimbursement) * 100) / 100,
      totalDeductions = Math.round((lwpDeduction + lateDeduction + other.pfEmployee + other.esic + other.professionalTax + other.tds + other.otherDeduction) * 100) / 100,
      net = Math.round((totalEarnings - totalDeductions) * 100) / 100;
    check(net >= 0, 'Deductions cannot exceed earnings.');
    const company = await get('SELECT * FROM company_settings WHERE id=1'),
      structure = emp.structure_id ? await get('SELECT * FROM salary_structures WHERE id=?', emp.structure_id) : null,
      basic = structure ? Math.round(gross * structure.basic_pct) / 100 : 0,
      hra = structure ? Math.round(gross * structure.hra_pct) / 100 : 0,
      components = structure ? [['Basic', basic], ['HRA', hra], ['Special allowance', Math.round((gross - basic - hra) * 100) / 100]] : null;
    const snapshot = {
      companyName: company?.name || 'Digi Rathi',
      companyAddress: company?.address || '',
      structureName: structure?.name || null,
      components,
      employeeName: emp.name,
      employeeId: id,
      designation: emp.designation,
      department: emp.department,
      year,
      month,
      gross,
      bonus,
      reimbursement,
      ...other,
      days,
      lwpDays: lost,
      lateDays,
      lateDeduction,
      lwpDeduction,
      totalEarnings,
      totalDeductions,
      net,
      payableDays: Math.max(0, days - lost - lateDays),
      unresolved: corrections.length + rows.filter(r => !r.check_out).length + pendingLeaves.length,
      formula: 'Monthly gross / calendar days × loss-of-pay days',
      policyVersion: p.version,
      reviewedStatutory: v.reviewedStatutory === true,
      attendanceReviewed: v.attendanceReviewed === true
    };
    const employee={id:emp.id,name:emp.name,designation:emp.designation,department:emp.department,shift:emp.shift,monthlyGross:emp.monthly_gross,structureId:emp.structure_id};
    const signature = crypto.createHash('sha256').update(JSON.stringify({
      employee,
      company,
      structure,
      rows,
      corrections,
      pendingLeaves,
      leaves: leaves.filter(r => r.dates.some(d => d.startsWith(period))),
      p,
      weekend: await weekend(),
      holidays: await holidays()
    })).digest('hex');
    return {
      snapshot,
      signature
    };
  }
  const slip = r => ({
    ...r,
    snapshot: JSON.parse(r.snapshot)
  });
  function payrollCycle(v){
    const year=Number(v.year),month=Number(v.month);
    check(Number.isInteger(year)&&year>=2020&&year<=2100&&Number.isInteger(month)&&month>=1&&month<=12,'Choose a valid payroll cycle.');
    check(String(year)+'-'+String(month).padStart(2,'0')<=today().slice(0,7),'Future salary slips cannot be prepared.');
    return {year,month};
  }
  async function saveDraft(a,v,year,month,skipExisting=false){
    check(D.canAdminister(a.role,a.id,await person(v.employeeId)),'You cannot prepare this salary slip.',403);
    const existing=await get('SELECT * FROM salary_slips WHERE employee_id=? AND year=? AND month=?',v.employeeId,year,month);
    if(existing&&skipExisting)return null;
    check(existing?.status!=='FINALIZED','This salary slip is already finalized.',409);
    check(Number(v.version||0)===(existing?.version||0),'This draft changed. Reload before saving.',409);
    const c=await calculation(v.employeeId,year,month,v),id=existing?.id||crypto.randomUUID();
    await run('INSERT INTO salary_slips(id,employee_id,year,month,snapshot,signature) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot,signature=excluded.signature,version=salary_slips.version+1',
      id,v.employeeId,year,month,JSON.stringify(c.snapshot),c.signature);
    await audit(a.id,'SALARY_DRAFT_SAVED',id,{employeeId:v.employeeId,year,month});
    return id;
  }
  async function finalizeSlip(a,id,version,cycle=null){
    const actor=await person(a.id);
    check(actor?.active,'Only an active eligible administrator can finalize salary slips.',403);
    const row=await get('SELECT * FROM salary_slips WHERE id=?',id);
    check(row,'Salary slip not found.',404);
    check(row.employee_id!==a.id&&(actor.role==='SUPER_ADMIN'||D.canReview(actor.role,actor.id,await person(row.employee_id))),'An independent eligible administrator must finalize this salary slip.',403);
    check(row.status==='DRAFT'&&row.version===Number(version),'This salary slip changed or was already finalized.',409);
    check(!cycle||row.year===cycle.year&&row.month===cycle.month,'The selected draft belongs to another payroll cycle.',409);
    const snapshot=JSON.parse(row.snapshot),fresh=await calculation(row.employee_id,row.year,row.month,snapshot);
    check(fresh.signature===row.signature,snapshot.employeeName+': attendance, leave, employee details or policies changed. Refresh and review this draft.',409);
    check(snapshot.attendanceReviewed&&snapshot.reviewedStatutory,snapshot.employeeName+': review attendance and statutory deductions before finalizing.');
    check(snapshot.unresolved===0,snapshot.employeeName+': resolve pending leave decisions, attendance corrections and missing clock-outs before finalizing.',409);
    await run("UPDATE salary_slips SET status='FINALIZED',version=version+1,finalized_at=?,finalized_by=? WHERE id=?",new Date(now()).toISOString(),a.id,row.id);
    await audit(a.id,'SALARY_SLIP_FINALIZED',row.id,{employeeId:row.employee_id,year:row.year,month:row.month});
    await notifications.queue('payslip:'+row.id,'PAYSLIP_READY',[await person(row.employee_id)],{
      year:row.year,month:row.month,path:'/?view=payroll&slip='+encodeURIComponent(row.id)
    });
  }
  async function handle({
    route,
    method,
    url,
    a,
    body,
    reply
  }) {
    if (route === '/api/v1/notifications' && method === 'GET') {
      reply(200, {
        settings: await notifications.settings(),
        emails: await notifications.list(a)
      });
      return true;
    }
    if (route === '/api/v1/notifications/settings' && method === 'PUT') {
      sa(a);
      const v = await body();
      await tx(async () => {
        await notifications.save(v);
        await audit(a.id, 'NOTIFICATION_SETTINGS_CHANGED', 'company', await notifications.settings());
      });
      reply(200, await notifications.settings());
      return true;
    }
    const retry = route.match(/^\/api\/v1\/notifications\/([^/]+)\/retry$/);
    if (retry && method === 'POST') {
      sa(a);
      await body();
      await tx(async () => {
        await notifications.retry(retry[1]);
        await audit(a.id, 'EMAIL_RETRIED', retry[1], {});
      });
      reply(200, {
        success: true
      });
      return true;
    }
    if (route === '/api/v1/leave/requests' && method === 'POST') {
      reply(201, await apply(a, await body()));
      return true;
    }
    const action = route.match(/^\/api\/v1\/leave\/requests\/([^/]+)\/(decision|cancel)$/);
    if (action && method === 'POST') {
      reply(200, await (action[2] === 'decision' ? decide : cancel)(a, action[1], await body()));
      return true;
    }
    if(route==='/api/admin/leave/manual'&&method==='POST'){
      const v=await body();
      reply(v.preview===true?200:201,await apply(a,v,true));
      return true;
    }
    if(route==='/api/admin/leave/audit'&&method==='GET'){
      operations(a);
      const before=Number(url.searchParams.get('before')||0);
      check(Number.isSafeInteger(before)&&before>=0,'Choose a valid audit page.');
      const rows=before?await all('SELECT * FROM LeaveAuditLog WHERE id<? ORDER BY id DESC LIMIT 51',before)
        :await all('SELECT * FROM LeaveAuditLog ORDER BY id DESC LIMIT 51');
      reply(200,{entries:rows.slice(0,50).map(r=>({...r,detail:JSON.parse(r.detail)})),next:rows.length>50?rows[49].id:null});
      return true;
    }
    if(route==='/api/admin/leave/balance-movement'&&method==='POST'){
      operations(a);
      const v=await body(),year=Number(v.year),days=Number(v.days),reason=D.reason(v.reason);
      check(['CREDIT','DEBIT','ENCASH','CARRY_FORWARD'].includes(v.action),'Choose a balance action.');
      check(Number.isInteger(year)&&year>=2020&&year<=2100,'Choose a valid balance year.');
      check(Number.isFinite(days)&&days>0&&days<=366&&Math.abs(Math.round(days*100)-days*100)<1e-8,'Enter a positive number of days (up to two decimals).');
      const result=await tx(async()=>{
        const subject=await person(v.employeeId),actor=await person(a.id);
        check(actor?.active&&D.canAdminister(actor.role,actor.id,subject),'You cannot adjust this leave balance.',403);
        check(subject,'Choose an employee.');
        check(D.canReview(actor.role,actor.id,subject),'An independent Super Admin must adjust this employee’s own balance.',403);
        const p=(await types()).find(x=>x.id===v.typeId&&x.isPaid),b=await balance(subject.id,v.typeId,year);
        check(p&&b.version>0,'Choose a saved paid leave balance.');
        let prior=null,expires=null,delta=v.action==='CREDIT'||v.action==='CARRY_FORWARD'?days:-days;
        if(v.action==='CARRY_FORWARD'){
          check(p.carryForwardEnabled&&year===Number(today().slice(0,4)),'Carry-forward must be enabled for the current leave year.');
          prior=await balance(subject.id,p.id,year-1);
          check(prior.version>0&&days<=prior.available-prior.carryUnused&&days<=p.maximumCarryForward,'Choose an amount within the previous year’s unused quota and policy limit.');
          check(!b.carry_days,'This employee already has a carry-forward allocation for this year.',409);
          expires=p.carryForwardExpiryDays?new Date(Date.UTC(year,0,p.carryForwardExpiryDays)).toISOString().slice(0,10):String(year)+'-12-31';
          expires=expires.slice(0,4)===String(year)?expires:String(year)+'-12-31';
          check(expires>=today(),'The carry-forward window has expired.');
        }else if(v.action==='ENCASH'){
          check(p.encashmentEnabled&&D.canReview(actor.role,actor.id,subject),'An independent Super Admin must record encashment under an enabled policy.',403);
          const priorMoves=await all("SELECT detail FROM LeaveAuditLog WHERE target=? AND action='LEAVE_ENCASHED'",subject.id);
          const already=priorMoves.map(row=>JSON.parse(row.detail)).filter(d=>d.typeId===p.id&&d.year===year).reduce((sum,d)=>sum+d.days,0);
          check(already+days<=p.encashmentMaxDays&&b.available-b.carryUnused-days>=p.encashmentMinBalance,'Encashment exceeds the policy cap or would leave less than the required balance.');
        }else if(delta<0){
          check(b.available-b.carryUnused+delta>=(p.negativeLeavesAllowed?p.negativeBalanceLimit:0),'This debit would reduce the balance below its policy limit.');
        }
        const preview={employeeName:subject.name,policyName:p.name,from:b.available,to:b.available+delta,days,expires,balanceVersion:b.version,priorVersion:prior?.version||0,policyVersion:p.version};
        if(v.preview===true)return preview;
        check(v.balanceVersion===b.version&&v.priorVersion===preview.priorVersion&&v.policyVersion===p.version&&v.from===preview.from,'The balance or policy changed. Preview it again.',409);
        if(prior){
          await run('UPDATE leave_balances SET adjustments=adjustments-?,version=version+1 WHERE employee_id=? AND type_id=? AND year=?',days,subject.id,p.id,year-1);
          await run('UPDATE leave_balances SET carry_days=?,carry_expires=?,version=version+1 WHERE employee_id=? AND type_id=? AND year=?',days,expires,subject.id,p.id,year);
        }else await run('UPDATE leave_balances SET adjustments=adjustments+?,version=version+1 WHERE employee_id=? AND type_id=? AND year=?',delta,subject.id,p.id,year);
        const action={CREDIT:'LEAVE_BALANCE_CREDITED',DEBIT:'LEAVE_BALANCE_DEBITED',ENCASH:'LEAVE_ENCASHED',CARRY_FORWARD:'LEAVE_CARRIED_FORWARD'}[v.action];
        await log(a,action,subject.id,{typeId:p.id,year,days,from:preview.from,to:preview.to,expires,reason});
        return {success:true,message:subject.name+' · '+p.name+' balance updated to '+preview.to+' days.'};
      });
      reply(200,result);
      return true;
    }
    if (route === '/api/admin/leave/policies' && method === 'PUT') {
      operations(a);
      const v = await body(),
        p = validatePolicy(v),
        note = D.reason(v.reason),
        id = String(v.id || crypto.randomUUID());
      await tx(async () => {
        const old = await get('SELECT * FROM leave_types WHERE id=?', id);
        check((old?.version || 0) === Number(v.version), 'This policy changed. Refresh before saving.', 409);
        check(!(await types()).some(t => t.id !== id && t.code === p.code), 'This leave code already exists.');
        await run('INSERT INTO leave_types(id,payload) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,version=leave_types.version+1', id, JSON.stringify(p));
        await log(a, old ? JSON.parse(old.payload).active&&!p.active?'LEAVE_TYPE_ARCHIVED':'LEAVE_POLICY_CHANGED' : 'LEAVE_TYPE_CREATED', id, {
          policy: p,
          note
        });
      });
      reply(200, {
        success: true
      });
      return true;
    }
  if((route==='/api/admin/leave/assign'||route==='/api/admin/leave/assign/preview')&&method==='POST'){
    operations(a);
    const v=await body(),preview=route.endsWith('/preview'),year=Number(v.year),current=Number(today().slice(0,4));
    const note=D.reason(v.reason);
    check(year===current||year===current+1,'Choose the current or next calendar year.');
    check(Array.isArray(v.employeeIds)&&v.employeeIds.length&&v.employeeIds.length<=500,'Select 1 to 500 employees.');
    const ids=[...new Set(v.employeeIds)],rows=[];
    await tx(async ()=>{
      const p=(await types()).find(t=>t.id===v.typeId&&t.active&&t.isPaid);
      check(p&&p.leavesAllowedPerYear>0,'Choose an active paid policy with an annual quota.');
      check(v.policyVersion===p.version,'Policy changed. Preview the assignment again.',409);
      for(const id of ids){
        const employee=await person(id);
        check(employee?.active,'Selected employee is inactive or missing.');
        check(D.canAdminister(a.role,a.id,employee),'You cannot assign this balance.',403);
        const record=await get('SELECT record FROM employee_onboarding WHERE employee_id=?',id);
        const joined=D.isoDate(record?readJoiningDate(record.record):v.joiningDates?.[id]);
        if(!joined&&preview&&!record){rows.push({id,missing:true});continue;}
        check(joined,'A valid joining date is required for '+employee.name+'.');
        check(joined<=year+'-12-31',employee.name+' joins after the selected leave year.');
        const months=joined<year+'-01-01'?12:13-Number(joined.slice(5,7));
        const quota=months===12?p.leavesAllowedPerYear:Math.floor(p.leavesAllowedPerYear*months*2/12)/2;
        const b=await balance(id,p.id,year),available=b.available+quota-b.opening;
        check(available>=0,employee.name+': quota cannot be lower than used and reserved leave.');
        rows.push({id,joined,months,quota,previous:b.opening,available,version:b.version});
        if(preview)continue;
        check(Number(v.expectedVersions?.[id]??0)===b.version,'An employee balance changed. Refresh and preview again.',409);
        await run('INSERT INTO leave_balances(employee_id,type_id,year,opening) VALUES(?,?,?,?) ON CONFLICT(employee_id,type_id,year) DO UPDATE SET opening=excluded.opening,version=leave_balances.version+1',id,p.id,year,quota);
        await log(a,'POLICY_ASSIGNMENT',id,{typeId:p.id,year,previousOpening:b.opening,opening:quota,available,note,joiningDate:joined,months,dateSource:record?'onboarding':'manual'});
      }
    });
    reply(200,preview?{rows}:{success:true,message:'Leave assigned to '+ids.length+' employee(s) for '+year+'.'});
    return true;
  }
    if(route==='/api/v1/salary-slips/bulk'&&method==='POST'){
      operations(a);
      const v=await body(),cycle=payrollCycle(v);
      check(['PREPARE','FINALIZE'].includes(v.action),'Choose a payroll run action.');
      const selection=v.action==='PREPARE'?v.employeeIds:Array.isArray(v.slips)?v.slips.map(s=>s?.id):null;
      check(Array.isArray(selection)&&selection.length>0&&selection.length<=100&&selection.every(id=>typeof id==='string'),'Select 1–100 employees or salary drafts for this run.');
      check(new Set(selection).size===selection.length,'Remove duplicate selections.');
      const total=await tx(async()=>{
        const actor=await person(a.id);
        check(actor?.active&&['SUPER_ADMIN','HR_ADMIN'].includes(actor.role),'Administrator access required for payroll.',403);
        if(v.action==='FINALIZE'){
          for(const entry of v.slips)await finalizeSlip(a,entry.id,entry.version,cycle);
          return v.slips.length;
        }
        let created=0;
        for(const employeeId of selection){
          if(await saveDraft(a,{employeeId},cycle.year,cycle.month,true))created++;
        }
        return created;
      });
      const message=v.action==='PREPARE'?total+' salary draft(s) prepared. '+(selection.length-total)+' existing statement(s) kept.':total+' reviewed salary slip(s) finalized.';
      reply(200,{success:true,total,message});
      return true;
    }
    if(route==='/api/v1/salary-slips/draft'&&method==='POST'){
      operations(a);
      const v=await body(),{year,month}=payrollCycle(v);
      const id=await tx(async()=>await saveDraft(a,v,year,month));
      reply(201,slip(await get('SELECT * FROM salary_slips WHERE id=?',id)));
      return true;
    }
    const slipRoute=route.match(/^\/api\/v1\/salary-slips\/([^/]+)(\/finalize)?$/);
    if(slipRoute&&method==='GET'&&!slipRoute[2]){
      const row=await get('SELECT * FROM salary_slips WHERE id=?',slipRoute[1]);
      check(row,'Salary slip not found.',404);
      check(await canViewSlip(a,row),'You cannot access this salary slip.',403);
      reply(200,slip(row));
      return true;
    }
    if(slipRoute&&method==='POST'&&slipRoute[2]){
      check(a.role==='SUPER_ADMIN'||a.role==='HR_ADMIN','Only an eligible administrator can finalize salary slips.',403);
      const v=await body();
      await tx(async()=>await finalizeSlip(a,slipRoute[1],v.version));
      reply(200,{success:true,message:'Salary slip finalized and locked. Employee email queued.'});
      return true;
    }
    return false;
  }
  return {
    handle,
    bootstrap,
    fullLeave
  };
}
export { createHR, policyDefaults };