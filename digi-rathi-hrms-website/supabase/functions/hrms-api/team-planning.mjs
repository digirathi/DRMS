// Only the calendar fields are needed when loading the dashboard.
export function calendarFields(profile){
  return {birthday:profile.dateOfBirth?.slice(5),joiningDate:profile.joiningDate};
}
const dayAfter=(day,count)=>new Date(Date.parse(day)+count*86400000).toISOString().slice(0,10);
function nextOccurrence(monthDay,today){
  if(!monthDay)return;
  for(let year=Number(today.slice(0,4));year<=Number(today.slice(0,4))+1;year++){
    const day=year+'-'+monthDay;
    if(day>=today&&Number.isFinite(Date.parse(day))&&dayAfter(day,0)===day)return day;
  }
}

export async function teamPlanning(actor,today,all,decode){
  const admin=['SUPER_ADMIN','HR_ADMIN'].includes(actor.role);
  if(!admin&&!(actor.role==='EMPLOYEE'&&actor.team_lead&&actor.department?.trim()))return null;
  const scope=admin?'':' AND lower(trim(e.department))=lower(trim(?))';
  const args=admin?[]:[actor.department];
  const people=await all(`SELECT e.id,e.name,e.department,coalesce(o.calendar_fields,o.record) AS calendar
    FROM employees e LEFT JOIN employee_onboarding o ON o.employee_id=e.id
    WHERE e.active=1${scope} ORDER BY e.name`,...args);
  const groups=new Map(),staff=new Map(),events=[],until=dayAfter(today,29);
  for(const p of people){
    const key=p.department.trim().toLowerCase();
    if(!groups.has(key))groups.set(key,{department:p.department.trim(),count:0,starts:[]});
    const group=groups.get(key);
    const fields=p.calendar?decode(p.calendar):{};
    const joined=fields.joiningDate;
    staff.set(p.id,group.department);
    if(joined>today){group.starts.push(joined);continue;}
    group.count++;
    const birthday=nextOccurrence(fields.birthday||fields.dateOfBirth?.slice(5),today);
    const anniversary=nextOccurrence(joined?.slice(5),today);
    for(const [kind,day] of [['Birthday',birthday],['Work anniversary',anniversary]]){
      if(day&&day<=until&&(kind==='Birthday'||day>joined)){
        events.push({name:p.name,department:group.department,kind,day});
      }
    }
  }
  const requests=await all(`SELECT e.id,e.name,l.start_date,l.end_date,l.status,l.day_type,l.dates
    FROM leave_requests l JOIN employees e ON e.id=l.employee_id
    WHERE e.active=1 AND l.end_date>=? AND l.status IN ('PENDING_APPROVAL','APPROVED','CANCELLATION_REQUESTED')
    ${scope} ORDER BY l.start_date,e.name`,today,...args);
  const leave=requests.filter(r=>staff.has(r.id)).map(({id,dates,...row})=>({
    ...row,department:staff.get(id),dates:JSON.parse(dates).filter(day=>day>=today)
  })).filter(r=>r.dates.length);
  return {departments:[...groups.values()],leave,events:events.sort((a,b)=>a.day.localeCompare(b.day))};
}
