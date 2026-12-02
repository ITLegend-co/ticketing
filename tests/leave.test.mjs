import test from 'node:test';
import assert from 'node:assert/strict';
import {coverageActive,canReviewTicket,malaysiaTimestamp,handoverPatch} from '../src/leave.ts';
test('coverage starts inclusively, ends exclusively and cancellation stops access',()=>{
 const row={enabled:true,startAt:100,endAt:200};
 assert.equal(coverageActive(row,99),false);assert.equal(coverageActive(row,100),true);assert.equal(coverageActive(row,199),true);assert.equal(coverageActive(row,200),false);assert.equal(coverageActive({...row,enabled:false},150),false);
 assert.equal(malaysiaTimestamp('2026-12-10T09:00'),Date.parse('2026-12-10T01:00:00Z'));
});
test('temporary review is limited to IT technicians and unassigned or own assigned work',()=>{
 for(const role of ['Employee','Management']) assert.equal(canReviewTicket(role,'u',{technicianId:''},true),false);
 assert.equal(canReviewTicket('IT Technician','u',{technicianId:''},true),true);
 assert.equal(canReviewTicket('IT Technician','u',{technicianId:'u'},true),true);
 assert.equal(canReviewTicket('IT Technician','u',{technicianId:'other'},true),false);
 assert.equal(canReviewTicket('IT Technician','u',{technicianId:''},false),false);
});
test('handover creates assignment, note and audit in one patch without changing status',()=>{
 const patch=handoverPatch([{id:'t',technicianId:'old',technician:'Old IT',status:'Pending',reviewedAt:1,priority:'High'}],{id:'next',name:'Next IT'},{id:'admin',name:'Admin'},'Waiting for supplier',()=> 'note1');
 assert.equal(patch['tickets/t/technicianId'],'next');assert.equal(patch['tickets/t/status'],undefined);
 assert.equal(patch['ticketHandovers/note1'].fromId,'old');assert.equal(patch['ticketHandovers/note1'].by,'admin');
 assert.match(patch['tickets/t/updates/note1'].text,/Waiting for supplier/);
 assert.throws(()=>handoverPatch([],{id:'next',name:'Next'},{id:'a',name:'A'},'note',()=> 'n'),/Select/);
});
