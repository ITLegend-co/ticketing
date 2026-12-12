import {test} from 'node:test';
import assert from 'node:assert/strict';
import {calendarReminders} from '../src/calendar-reminders.ts';
const now=Date.parse('2026-12-12T00:00:00Z');
const event={id:'test',source:'Helpdesk',status:'Planned',assigneeId:'it',startAt:now+3600000,title:'Maintenance',location:'KP'};
test('only assigned timed upcoming events, with opt-in shared Google events',()=>{
 const events=[event,{...event,id:'other',assigneeId:'other'},{...event,id:'google',source:'Google',assigneeId:''},{...event,id:'cancel',status:'Cancelled'},{...event,id:'all',allDay:true},{...event,id:'complete',status:'Completed'}];
 assert.deepEqual(calendarReminders(events,'it',15,now,false).map(r=>r.at),[now+2700000]);
 assert.equal(calendarReminders(events,'it',15,now,true).length,2);
 assert.equal(calendarReminders(events,'',15,now,true).length,0);
});
test('rescheduling changes notice identity and stale events are ignored',()=>{assert.notEqual(calendarReminders([event],'it',15,now,false)[0].id,calendarReminders([{...event,startAt:now+7200000}],'it',15,now,false)[0].id);assert.equal(calendarReminders([event],'it',15,now+3600000,false).length,0);});
