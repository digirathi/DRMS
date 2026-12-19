const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./cloud-harness.cjs');

test('Employee and HR can take multiple breaks only on their own active shift',async()=>{
  const h=await harness();
  try{
    const admin=await h.setup();
    for(const role of ['EMPLOYEE','HR_ADMIN']){
      const {client}=await (await h.add(admin,role.toLowerCase()+'@example.test',role)).activate();
      const call=(action,payload)=>client.call('/api/v1/attendance/'+action,payload?'POST':'GET',payload);
      const shift=await call('clock-in',{mode:'WFH'});
      assert.equal(shift.status,201);
      const start={shiftId:shift.body.id,count:0,action:'IN'};
      assert.equal((await admin.call('/api/v1/attendance/break','POST',start)).status,409);
      const first=await call('break',start);
      assert.equal(first.status,200,JSON.stringify(first.body));
      assert.equal((await call('break',start)).status,409);
      h.advance(60000);
      assert.deepEqual((await call('today')).body.breaks,first.body.breaks);
      const done=await call('break',{...start,count:1,action:'OUT'});
      const b=done.body.breaks[0];
      assert.equal(Date.parse(b.end)-Date.parse(b.start),60000);
      assert.equal((await call('break',start)).status,409);
      assert.equal((await call('break',{...start,count:1})).status,200);
      h.advance(30000);
      const closed=await call('clock-out',{});
      assert.equal(closed.body.breaks[1].end,closed.body.checkOutAt);
      assert.equal((await call('break',{...start,count:2})).status,409);
    }
  }finally{await h.close();}
});
