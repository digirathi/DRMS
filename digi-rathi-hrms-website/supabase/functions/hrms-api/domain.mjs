import P from './attendance-policy.mjs';
const exported={AttendancePolicy:P};
/* Pure business rules shared by the local workspace and regression tests. */
(function(root){
  'use strict';
  const P=typeof module==='object'?require('./attendance-policy.js'):root.AttendancePolicy;
  const requireValue=(condition,message)=>{if(!condition)throw new Error(message);};
  function isoDate(value){
    if(value instanceof Date){if(Number.isNaN(value.getTime()))return '';return `${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`;}
    const s=String(value||'').trim();let y,m,d;
    let match=s.match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);
    if(match)[,y,m,d]=match;else {match=s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);if(match)[,d,m,y]=match;else return '';}
    const date=new Date(Number(y),Number(m)-1,Number(d));
    return date.getFullYear()===Number(y)&&date.getMonth()+1===Number(m)&&date.getDate()===Number(d)?`${y}-${m}-${d}`:'';
  }
  function date(value){const iso=isoDate(value);return iso?`${iso.slice(8,10)}/${iso.slice(5,7)}/${iso.slice(0,4)}`:'—';}
  function reason(value,min=5){const text=String(value||'').trim();requireValue(text.length>=min&&text.length<=500,`Enter ${min}–500 characters for the reason or feedback.`);return text;}
  function time(value){const m=String(value||'').trim().match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);if(!m)return null;let h=+m[1],n=+m[2];if(n>59||h>23||m[3]&&(h<1||h>12))return null;if(m[3])h=h%12+(m[3].toUpperCase()==='PM'?12:0);return h*60+n;}
  const clock=n=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
  function correction(values,{now=Date.now(),shift=''}={}){
    const day=isoDate(values.date),start=time(values.clockIn),end=time(values.clockOut);
    requireValue(day,'Enter a valid date in DD/MM/YYYY format.');
    requireValue(day<=P.companyDate(now),'Attendance corrections cannot be future dated.');
    requireValue(start!==null&&end!==null,'Enter valid clock-in and clock-out times.');
    const shiftTimes=String(shift).match(/\d{1,2}:\d{2}(?:\s*[AP]M)?/gi)||[];
    const overnightShift=shiftTimes.length===2&&time(shiftTimes[1])<time(shiftTimes[0]);
    const clockOutNextDay=values.clockOutNextDay===true||(values.clockOutNextDay==null&&end<start&&overnightShift);
    const minutes=end-start+(clockOutNextDay?1440:0);
    requireValue(minutes>0&&minutes<=1440,'Clock-out must be after clock-in and within 24 hours. Select next-day clock-out for an overnight correction.');
    const inside=Date.parse(day+'T'+clock(start)+':00+05:30'),outside=inside+minutes*60000;
    requireValue(outside<=now,'Corrections cannot propose future punch times in company time.');
    requireValue(['OFFICE','WFH'].includes(values.workMode),'Choose Office or Work from home.');
    return {...values,date:day,clockIn:clock(start),clockOut:clock(end),clockOutNextDay,checkInAt:new Date(inside).toISOString(),
      checkOutAt:new Date(outside).toISOString(),reason:reason(values.reason),
      workingHours:String(Math.floor(minutes/60)).padStart(2,'0')+'h '+String(minutes%60).padStart(2,'0')+'m'};
  }
  function decideCorrection(request,decision,note,version,record){
    requireValue(request.version===version&&request.status==='PENDING_REVIEW','This request has already changed. Reopen it before making a decision.');
    requireValue(['APPROVED','REJECTED','MORE_INFO_REQUIRED'].includes(decision),'Choose a valid decision.');note=reason(note);
    if(decision==='APPROVED'){
      const proposed=correction({...request.proposed,date:request.date,reason:request.reason});
      requireValue(!record||record.status!=='ON_LEAVE','Full-day leave conflicts with this correction. Resolve the leave first.');
      if(record&&request.original)for(const key of ['clockIn','clockOut','workMode'])requireValue((record[key]||'')===(request.original[key]||''),'Attendance changed after this request. Ask the employee to resubmit.');
      if(record)Object.assign(record,{clockIn:proposed.clockIn,clockOut:proposed.clockOut,workMode:proposed.workMode,workingHours:proposed.workingHours,status:'MANUALLY_CORRECTED'});
    }
    request.status=decision;request.version++;request.decisionNote=note;return request;
  }
  function assetTransition(asset,action,{employeeId,note,condition}={}){
    note=reason(note);
    if(action==='assign'){requireValue(asset.status==='Available','Only available assets can be assigned.');requireValue(employeeId,'Choose an employee.');asset.employeeId=employeeId;asset.status='Assigned';}
    else if(action==='return'){requireValue(asset.status==='Assigned','Only assigned assets can be returned.');asset.employeeId=null;asset.status=condition==='Damaged'?'Maintenance':'Available';}
    else if(action==='maintain'){requireValue(asset.status==='Available','Return assigned equipment before starting maintenance.');asset.status='Maintenance';}
    else if(action==='restore'){requireValue(asset.status==='Maintenance','Only equipment in maintenance can be restored.');asset.status='Available';}
    else if(action==='retire'){requireValue(['Available','Maintenance'].includes(asset.status),'Return the asset before retiring it.');asset.status='Retired';}
    else throw new Error('Unsupported asset action.');return {note,status:asset.status};
  }
  function ticketTransition(ticket,status,note){
    const transitions={Open:['In progress'], 'In progress':['Resolved'],Resolved:['Closed','Open'],Closed:['Open']};
    requireValue(transitions[ticket.status]?.includes(status),'This ticket status changed. Reopen the ticket to continue.');
    if(status==='In progress')requireValue(ticket.assigneeId,'Assign an owner before starting work.');
    note=reason(note);ticket.status=status;ticket.resolution=status==='Resolved'?note:ticket.resolution;return note;
  }
  function structure(values){
    const name=String(values.name||'').trim(),basicPct=Number(values.basicPct),hraPct=Number(values.hraPct),specialPct=Number(values.specialPct);
    requireValue(name.length>=3&&name.length<=100,'Structure name must contain 3–100 characters.');
    requireValue([basicPct,hraPct,specialPct].every(v=>Number.isFinite(v)&&v>=0&&v<=100),'Each salary component must be between 0 and 100%.');
    requireValue(Math.abs(basicPct+hraPct+specialPct-100)<.001,'Basic, HRA and special allowance must add up to 100%.');
    return {name,basicPct,hraPct,specialPct,description:String(values.description||'').trim(),hasEpf:!!values.hasEpf,hasEsic:!!values.hasEsic,hasPt:!!values.hasPt};
  }
  // Older records appended revisions for the same month. Keep the last saved rule.
  function weekendTimeline(schedules){
    return [...new Map(schedules.map(s=>[s.effective,s])).values()]
      .sort((a,b)=>a.effective.localeCompare(b.effective));
  }
  function weekOff(value,schedules=[]){
    const iso=isoDate(value);if(!iso)return false;const d=new Date(iso+'T12:00:00'),day=d.getDay();if(day===0)return true;if(day!==6)return false;
    const policy=[...schedules].filter(s=>s.effective<=iso).sort((a,b)=>b.effective.localeCompare(a.effective))[0]||{pattern:'ALL',fifth:false};
    const ordinal=Math.floor((d.getDate()-1)/7)+1;
    return policy.pattern==='ALL'||policy.pattern==='ODD'&&[1,3].includes(ordinal)||policy.pattern==='EVEN'&&[2,4].includes(ordinal)||ordinal===5&&['ODD','EVEN'].includes(policy.pattern)&&policy.fifth;
  }
  function lwpDays(requests,employeeId,month,year,leaveTypes=[],holidays=[],schedules=[]){
    const last=new Date(year,month,0).getDate(),daily=new Map();
    for(const r of requests){if(![r.employeeId,r.employeeCode].includes(employeeId)||r.isPaid!==false||r.status!=='APPROVED')continue;
      const start=isoDate(r.startDate),end=isoDate(r.endDate);if(!start||!end||end<start)continue;
      const policy=leaveTypes.find(t=>t.id===r.leaveTypeId);
      for(let day=1;day<=last;day++){const d=`${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;if(d>=start&&d<=end){
        const weekDay=new Date(year,month-1,day).getDay();
        if(policy&&weekOff(d,schedules)&&policy.weekendsBetweenLeave!=='CONSIDERED'&&!policy.countWeekends)continue;
        if(policy&&holidays.some(h=>h.date===d&&h.isActive!==false)&&policy.holidaysBetweenLeave!=='CONSIDERED'&&!policy.countHolidays)continue;
        const amount=r.dayType&&r.dayType!=='FULL_DAY'?.5:1;daily.set(d,Math.min(1,(daily.get(d)||0)+amount));}}
    }
    return [...daily.values()].reduce((a,b)=>a+b,0);
  }
  function payroll(emp,store,requests=[]){
    const existing=store.lockedItems?.find(x=>x.employeeId===emp.employeeId);if(store.currentRunStatus==='FINALIZED'&&existing)return {...existing};
    const daysInMonth=new Date(store.selectedYear,store.selectedMonth,0).getDate(),struct=store.structures.find(s=>s.id===emp.structureId);requireValue(struct,'Assign a valid salary structure first.');
    const baseGross=Number(emp.monthlyGross),basic=Math.round(baseGross*struct.basicPct/100),hra=Math.round(baseGross*struct.hraPct/100),special=baseGross-basic-hra;
    const lost=lwpDays(requests,emp.employeeId,store.selectedMonth,store.selectedYear,store.leaveTypes||[],store.holidays||[],store.weekendSchedules||[]),lwpDeduction=Math.round(baseGross*lost/daysInMonth);
    const excludedDates=[];for(const r of requests)if([r.employeeId,r.employeeCode].includes(emp.employeeId)&&['APPROVED','CANCELLATION_REQUESTED'].includes(r.status)){const start=isoDate(r.startDate),end=isoDate(r.endDate);for(let n=1;n<=daysInMonth;n++){const day=store.selectedYear+'-'+String(store.selectedMonth).padStart(2,'0')+'-'+String(n).padStart(2,'0');if(start&&day>=start&&day<=end)excludedDates.push(day);}}
    const cycleStart=store.selectedYear+'-'+String(store.selectedMonth).padStart(2,'0')+'-01',p=store.attendancePolicy&&(!store.attendancePolicy.effective||store.attendancePolicy.effective<=cycleStart)?store.attendancePolicy:P.defaults;
    const late=P.monthly({records:store.attendanceRecords||[],employeeId:emp.employeeId,month:store.selectedMonth,year:store.selectedYear,shift:store.employeeShifts?.[emp.employeeId],policy:p,excludedDates,isOff:day=>weekOff(day,store.weekendSchedules||[])||(store.holidays||[]).some(h=>h.isActive!==false&&isoDate(h.date)===day)}),lateDeduction=Math.round(baseGross*late.deductionDays/daysInMonth),payableDays=Math.max(0,daysInMonth-lost-late.deductionDays);
    const adjs=store.adjustments.filter(a=>a.employeeId===emp.employeeId&&a.month===store.selectedMonth&&a.year===store.selectedYear);
    const sum=type=>adjs.filter(a=>a.type===type).reduce((a,b)=>a+Number(b.amount),0),bonus=sum('BONUS'),reimbursement=sum('REIMBURSEMENT'),overtime=sum('OVERTIME'),adhocDeduction=sum('DEDUCTION');
    const grossPay=baseGross+bonus+overtime+reimbursement,config=store.statutoryConfig,earnedBasic=basic*payableDays/daysInMonth;
    const epfWages=config.epfEnforceCeiling?Math.min(earnedBasic,config.epfWageCeiling):earnedBasic;
    const epfEmployee=config.epfEnabled&&struct.hasEpf?Math.round(epfWages*config.epfRateEe):0,epfEmployer=config.epfEnabled&&struct.hasEpf?Math.round(epfWages*config.epfRateEr):0;
    const esicBase=Math.max(0,grossPay-lwpDeduction-lateDeduction-reimbursement),esicApplies=config.esicEnabled&&struct.hasEsic&&baseGross<=config.esicThreshold;
    const esicEmployee=esicApplies?Math.round(esicBase*config.esicRateEe):0,esicEmployer=esicApplies?Math.round(esicBase*config.esicRateEr):0;
    const pt=config.ptEnabled&&struct.hasPt&&payableDays>0?(store.selectedMonth===2?config.ptFeb:config.ptMonthly):0;
    const tds=Number(emp.monthlyTds||0),totalDeductions=lwpDeduction+lateDeduction+epfEmployee+esicEmployee+pt+tds+adhocDeduction;
    return {...emp,baseGross,daysInMonth,payableDays,lwpDays:lost,basic,hra,special,bonus,reimbursement,overtime,grossPay,lwpDeduction,lateDeduction,lateDays:late.lateDays,lateLopDays:late.deductionDays,epfEmployee,epfEmployer,esicEmployee,esicEmployer,pt,tds,adhocDeduction,totalDeductions,netPay:grossPay-totalDeductions,totalCtcMonth:grossPay-lwpDeduction-lateDeduction+epfEmployer+esicEmployer,isOnHold:store.onHoldEmployees.has(emp.employeeId),status:store.onHoldEmployees.has(emp.employeeId)?'ON_HOLD':store.currentRunStatus};
  }
  function adminRole(value){return String(value||'').trim().toUpperCase().replaceAll(' ','_');}
  function accessRole(value){
    const roles=(Array.isArray(value)?value:[value]).map(adminRole);
    return roles.includes('SUPER_ADMIN')?'Super Admin':roles.includes('HR_ADMIN')?'HR Admin':roles.includes('TEAM_LEAD')?'Team Lead':'Employee';
  }
  const selfPermissions=['ATTENDANCE_READ_SELF','ATTENDANCE_CLOCK','LEAVE_APPLY','DOCUMENT_READ_SELF'];
  function accessPermissions(role,permissions=[]){return [...new Set(permissions)].filter(p=>['Super Admin','HR Admin'].includes(accessRole(role))||selfPermissions.includes(p));}
  function canAssignAccess(actor,requested,target){
    const role=adminRole(actor),choice=adminRole(requested),existing=adminRole(target);
    if(existing==='SUPER_ADMIN')return role==='SUPER_ADMIN'&&choice==='SUPER_ADMIN';
    return role==='SUPER_ADMIN'&&['HR_ADMIN','TEAM_LEAD','EMPLOYEE'].includes(choice)||role==='HR_ADMIN'&&['TEAM_LEAD','EMPLOYEE'].includes(choice)&&existing!=='HR_ADMIN';
  }
  function canAdminister(role,actorId,target){
    if(!target||!target.id||!actorId)return false;
    const actor=adminRole(role),protectedRole=['HR_ADMIN','SUPER_ADMIN'].includes(adminRole(target.role));
    return actor==='SUPER_ADMIN'||actor==='HR_ADMIN'&&!protectedRole&&String(target.id)!==String(actorId);
  }
  function employeeProfile(v,old){
    const validateText=(value,label)=>{const text=String(value??'').trim();requireValue(text.length>=2&&text.length<=100,'Enter '+label+' with 2–100 characters.');return text;};
    const fieldDate=(key,stored)=>{const value=v[key]??stored;if(!value)return null;const result=isoDate(value);requireValue(result,'Enter a valid employment date.');return result;};
    const email=String(v.email??old.email).trim().toLowerCase(),shift=String(v.shift??old.shift).trim(),phone=String(v.phone??old.phone??'').trim(),gross=Number(v.monthlyGross??old.monthly_gross);
    const times=shift.match(/\d{1,2}:\d{2}(?:\s*[AP]M)?/gi);
    requireValue(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&email.length<=254,'Enter a valid official email.');
    requireValue(times?.length===2&&times.every(x=>time(x)!==null)&&time(times[0])!==time(times[1])&&shift.length<=60,'Enter a valid shift, for example 09:00 AM - 06:00 PM.');
    requireValue(/^[+\d\s()-]{0,25}$/.test(phone),'Enter a valid calling number.');
    requireValue(Number.isFinite(gross)&&gross>=0&&gross<=10000000,'Enter a valid monthly gross salary.');
    const probationUntil=fieldDate('probationUntil',old.probation_until),noticeStart=fieldDate('noticeStart',old.notice_start),noticeEnd=fieldDate('noticeEnd',old.notice_end);
    requireValue(!noticeEnd||noticeStart&&noticeStart<=noticeEnd,'Enter a notice start on or before the notice end date.');
    return {name:validateText(v.name??old.name,'full name'),designation:validateText(v.designation??old.designation,'designation'),
      department:validateText(v.department??old.department,'department'),phone,gross,email,shift,role:v.role||old.role,probationUntil,noticeStart,noticeEnd};
  }
  const canReviewOwner=(role,actorId,target)=>Boolean(actorId&&target&&String(actorId)!==String(target.id)&&adminRole(role)==='HR_ADMIN'&&
    adminRole(target.role)==='SUPER_ADMIN'&&String(target.independentReviewerId??target.independent_reviewer_id)===String(actorId));
  const canReview=(role,actorId,target)=>String(actorId)!==String(target?.id)&&(canAdminister(role,actorId,target)||canReviewOwner(role,actorId,target));
  // Both APIs use the same field list and rules as the signed-in wizard.
  const onboardingSteps=[
    ['Personal details',[
      ['name','Full name'],['dateOfBirth','Date of birth','date'],['gender','Gender',['Prefer not to say','Female','Male','Non-binary']],
      ['phone','Mobile number','tel'],['personalEmail','Personal email','email'],['currentAddress','Current address','area'],['permanentAddress','Permanent address','area'],
      ['profilePhoto','Profile photo','image',true]]],
    ['Emergency contact',[
      ['emergencyContactName','Contact name'],['emergencyRelationship','Relationship'],['emergencyMobile','Emergency mobile','tel'],['emergencyAlternateMobile','Alternate mobile','tel',true]]],
    ['Employment & access',[
      ['email','Official email','email'],['department','Department'],['designation','Designation'],['managerId','Reporting manager','manager',true],
      ['role','Type of access',['EMPLOYEE','TEAM_LEAD','HR_ADMIN']],['employmentType','Employment type',['Full-time','Intern','Contract']],
      ['joiningDate','Joining date','date'],['probationUntil','Probation end date','date',true],['shift','Shift']]],
    ['Salary',[
      ['basicSalary','Basic salary','number'],['hra','HRA','number'],['specialAllowance','Special allowance','number'],
      ['otherEarnings','Other earnings','number'],['manualDeductions','Manual deductions','number']]],
    ['Bank details',[
      ['bankName','Bank name','text',true],['accountHolderName','Account holder','text',true],['accountNumber','Account number','text',true],
      ['ifscCode','IFSC code','text',true],['branchName','Branch name','text',true],['upiId','UPI ID','text',true]]],
    ['Assets',[['assetNotes','Equipment, asset IDs, serial numbers and notes','area',true]]],
    ['Documents',[
      ['aadhaarNumber','Aadhaar number','text',true],['panNumber','PAN number','text',true],
      ['aadhaarUpload','Aadhaar card','file',true],['panUpload','PAN card','file',true],['resumeUpload','Resume','file',true],['educationUpload','Educational certificates','file',true]]]
  ];
  function onboarding(input,through=6){
    const p={};
    let bytes=0;
    for(const [,fields] of onboardingSteps.slice(0,through+1)){
      for(const [key,label,type,optional] of fields){
        const raw=input[key];
        if(raw==null||raw===''){requireValue(optional,'Enter '+label+'.');continue;}
        if(type==='file'||type==='image'){
          const {name,base64}=raw;
          requireValue(typeof name==='string'&&name.length<=160&&typeof base64==='string'&&base64.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(base64),'Invalid '+label+' file.');
          const ext=name.split('.').pop().toLowerCase();
          const magic={jpg:'/9j/',jpeg:'/9j/',png:'iVBORw0KGgo',pdf:'JVBER',doc:'0M8R4KGx',docx:'UEsDB'};
          const allowed=type==='image'?['jpg','jpeg','png']:key==='resumeUpload'?['pdf','doc','docx']:['jpg','jpeg','png','pdf'];
          requireValue(allowed.includes(ext)&&base64.startsWith(magic[ext]),'Check the format of '+label+'.');
          if(ext==='jpg'||ext==='jpeg'||ext==='png'){
            const size=base64.length/4*3-(base64.endsWith('==')?2:base64.endsWith('=')?1:0);
            requireValue(size<=200*1024,label+' must be 200 KB or less.');
          }
          bytes+=base64.length;
          requireValue(bytes<=11200000,'Attachments must total 8 MB or less.');
          p[key]={name,base64};continue;
        }
        let v=String(raw).trim();
        requireValue(v&&v.length<=(type==='area'?1200:type==='email'?254:100),'Check '+label+'.');
        if(Array.isArray(type))requireValue(type.includes(v),'Choose a valid '+label+'.');
        if(type==='date'){v=isoDate(v);requireValue(v,'Enter a valid '+label+'.');}
        if(type==='tel')requireValue(/^\d{10}$/.test(v),label+' must have 10 digits.');
        if(type==='email')requireValue(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),'Check '+label+'.');
        if(type==='number'){requireValue(/^\d+(\.\d{1,2})?$/.test(v)&&+v<=10000000,'Check '+label+'.');v=Number(v);}
        p[key]=v;
      }
    }
    requireValue(p.name.length>=2,'Enter the full name.');
    if(through>=2){
      requireValue(p.joiningDate>p.dateOfBirth,'Joining date must be after date of birth.');
      requireValue(!p.probationUntil||p.probationUntil>=p.joiningDate,'Probation cannot end before joining.');
      const times=p.shift.match(/\d{1,2}:\d{2}(?:\s*[AP]M)?/gi);
      requireValue(times?.length===2&&times.every(t=>P.time(t)!==null)&&P.time(times[0])!==P.time(times[1]),'Enter a shift such as 09:00 AM - 06:00 PM.');
    }
    if(through>=3){
      p.monthlyGross=Number((p.basicSalary+p.hra+p.specialAllowance+p.otherEarnings).toFixed(2));
      requireValue(p.monthlyGross<=10000000&&p.manualDeductions<=p.monthlyGross,'Check gross salary and deductions.');
    }
    if(onboardingSteps[4][1].some(([k])=>p[k])){
      requireValue(p.bankName&&p.accountHolderName&&p.branchName&&/^\d{9,18}$/.test(p.accountNumber),'Complete the bank details with a 9–18 digit account number.');
      p.ifscCode=(p.ifscCode||'').toUpperCase();
      requireValue(/^[A-Z]{4}0[A-Z0-9]{6}$/.test(p.ifscCode),'Check the IFSC code.');
    }
    if(p.aadhaarNumber)requireValue(/^\d{12}$/.test(p.aadhaarNumber),'Enter 12 Aadhaar digits.');
    if(p.panNumber){p.panNumber=p.panNumber.toUpperCase();requireValue(/^[A-Z]{5}\d{4}[A-Z]$/.test(p.panNumber),'Check the PAN number.');}
    const ids=input.assetIds||[];
    requireValue(Array.isArray(ids)&&ids.length<=50&&ids.every(id=>typeof id==='string'&&id.length<=100)&&new Set(ids).size===ids.length,'Check selected assets.');
    p.assetIds=ids;
    return p;
  }
  const api={onboardingSteps,onboarding,employeeProfile,canReview,canReviewOwner,accessRole,accessPermissions,canAssignAccess,adminRole,canAdminister,requireValue,isoDate,date,reason,time,clock,correction,decideCorrection,assetTransition,ticketTransition,structure,weekendTimeline,weekOff,lwpDays,payroll};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.HRDomain=api;
})(exported);
export default exported.HRDomain;
