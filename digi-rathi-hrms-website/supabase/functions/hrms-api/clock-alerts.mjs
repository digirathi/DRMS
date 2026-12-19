import P from './attendance-policy.mjs';
import D from './domain.mjs';

export const kind='CLOCK_IN_REMINDER';
const keyFor=slot=>'clock-in:'+slot.day+':'+slot.offset;
const time=ms=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hourCycle:'h23',hour:'2-digit',minute:'2-digit'}).format(ms);

export function clockAlerts({db,now,queue,decode}){
  const all=(sql,...args)=>db.prepare(sql).all(...args);
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  async function eligible(id){
    const instant=now();
    const staff=await all(`SELECT e.id,e.email,e.shift FROM employees e JOIN accounts a ON a.employee_id=e.id
      WHERE e.active=1 AND a.must_change_password=0 AND e.role IN ('EMPLOYEE','HR_ADMIN')
      ${id?'AND e.id=?':''}`,...(id?[id]:[]));
    const shifts=new Map(),slots=new Map();
    for(const employee of staff){
      if(!slots.has(employee.shift))slots.set(employee.shift,P.clockSlot(employee.shift,instant));
      const slot=slots.get(employee.shift);
      if(!slot)continue;
      if(!shifts.has(slot.day))shifts.set(slot.day,new Map());
      shifts.get(slot.day).set(employee.id,{employee,slot});
    }
    if(!shifts.size)return [];
    const policy=await get("SELECT payload FROM policies WHERE kind='weekend' ORDER BY id DESC LIMIT 1");
    const weekends=policy?D.weekendTimeline(JSON.parse(policy.payload)):[];
    const result=[];
    for(const [day,candidates] of shifts){
      if(D.weekOff(day,weekends)||await get('SELECT id FROM holidays WHERE date=?',day))continue;
      const excluded=await all(`SELECT employee_id FROM attendance WHERE date=? OR check_out IS NULL
        UNION SELECT employee_id FROM leave_requests WHERE start_date<=? AND end_date>=?
        AND status IN ('APPROVED','CANCELLATION_REQUESTED') AND day_type IN ('FULL','FIRST_HALF')`,day,day,day);
      for(const row of excluded)candidates.delete(row.employee_id);
      // Repeated mail batches need only shifts that have no durable queue entry.
      if(!id&&candidates.size){
        const keys=[...new Set([...candidates.values()].map(({slot})=>keyFor(slot)))];
        const queued=await all('SELECT event_key,recipient_id FROM email_outbox WHERE event_key IN ('+keys.map(()=>'?').join(',')+')',...keys);
        for(const row of queued){
          const item=candidates.get(row.recipient_id);
          if(item&&keyFor(item.slot)===row.event_key)candidates.delete(row.recipient_id);
        }
      }
      if(decode&&candidates.size){
        const keys=[...candidates.keys()];
        for(let i=0;i<keys.length;i+=200){
          const batch=keys.slice(i,i+200);
          const records=await all('SELECT employee_id,coalesce(calendar_fields,record) AS calendar FROM employee_onboarding WHERE employee_id IN ('+batch.map(()=>'?').join(',')+')',...batch);
          for(const r of records)if(decode(r.calendar).joiningDate>day)candidates.delete(r.employee_id);
        }
      }
      result.push(...candidates.values());
    }
    return result;
  }
  async function schedule(id){
    const slots=await eligible(id);
    for(const {employee,slot} of slots){
      const start=time(slot.start),key=keyFor(slot);
      const title=slot.offset<0?'Clock-in reminder':'Missing clock-in · '+(slot.offset===30?'1 of 2':'2 of 2');
      const message=slot.offset<0?'Your shift starts at '+start+' IST. Remember to clock in.':
        'Your shift started at '+start+' IST. No clock-in was recorded. Please clock in or request a correction.';
      await queue(key,kind,[employee],{...slot,title,message,path:'/?view=dashboard'});
      if(id){
        const claim=await db.prepare('UPDATE email_outbox SET app_seen_at=? WHERE recipient_id=? AND event_key=? AND app_seen_at IS NULL').run(now(),id,key);
        if(claim.changes===1)return {title,message,key,time:time(slot.due),employeeId:id};
      }
    }
    return null;
  }
  async function stale(row,payload){
    if(now()>=payload.due+600000)return true;
    const [current]=await eligible(row.recipient_id);
    return !current||current.slot.start!==payload.start||keyFor(current.slot)!==row.event_key;
  }
  return {schedule,stale};
}
