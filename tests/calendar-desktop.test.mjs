import {test} from 'node:test';
import assert from 'node:assert/strict';
import createScheduler from '../desktop/calendar-reminders.cjs';
test('calendar desktop reminders are delivered once and revoked on account changes',()=>{
 const delivered=[];const scheduler=createScheduler(n=>delivered.push(n));try{
 const row={id:'a',ticketId:'calendar:a',at:Date.now()-1000,startAt:Date.now()+60000,title:'Reminder',body:'Test'};
 scheduler.sync('one',[row]);scheduler.sync('one',[row]);assert.equal(delivered.length,1);assert.equal(delivered[0].kind,'calendar');
 scheduler.clear();assert.equal(scheduler.ids().size,0);scheduler.sync('two',[row]);assert.equal(delivered.length,2);assert.equal(delivered[1].owner,'two');
 }finally{scheduler.stop();}
});
