import assert from 'node:assert/strict';
import { handoverPatch } from '../src/leave.ts';
const base='http://127.0.0.1:9000', ns='demo-mtmonitor-default-rtdb', at=Date.now();
async function account(name) {
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'leave-'+name+'@example.test',password:'Test-only-123!',returnSecureToken:true})});
 const v=await r.json();assert.ok(v.idToken,JSON.stringify(v));return {id:v.localId,token:v.idToken,name};
}
async function db(method,path,body,token,owner=false,query='') {
 return fetch(base+'/'+path+'.json?ns='+ns+(token?'&auth='+encodeURIComponent(token):'')+query,{method,headers:{'Content-Type':'application/json',...(owner?{'Authorization':'Bearer owner'}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
}
async function expect(r,status,label) { const response=await r;assert.equal(response.status,status,label+': '+await response.text()); }
const admin=await account('admin'), backup=await account('backup'), other=await account('other'), staff=await account('staff');
const users=Object.fromEntries([[admin,'IT Admin'],[backup,'IT Technician'],[other,'IT Technician'],[staff,'Employee']].map(([a,role])=>[a.id,{name:a.name,role,status:'Active',department:'IT'}]));
const ticket={subject:'Test',description:'Test',category:'Other',location:'Office',impact:'One',requesterId:staff.id,requester:staff.name,department:'IT',technicianId:'',technician:'',status:'Open',priority:'Unreviewed',reviewedAt:0,reviewedBy:'',createdAt:at,updatedAt:at};
const assigned={...ticket,technicianId:admin.id,technician:admin.name,priority:'Medium',reviewedAt:at,reviewedBy:admin.id};
await expect(db('PUT','',{users,tickets:{new:ticket,assigned}},null,true),200,'seed');
const query='&orderBy=%22technicianId%22&equalTo=%22%22';
const review={technicianId:backup.id,technician:backup.name,priority:'Medium',reviewedAt:at,reviewedBy:backup.id,scheduledStart:at+1000,deadline:at+3600000};
await expect(db('GET','tickets',undefined,backup.token,false,query),401,'no coverage');
await expect(db('PATCH','tickets/new',review,backup.token),401,'no review right');
const coverage={adminId:admin.id,adminName:admin.name,backupId:backup.id,backupName:backup.name,startAt:at-1000,endAt:at+3600000,enabled:true,createdBy:admin.id,createdAt:at};
await expect(db('PUT','ticketCoverage/'+backup.id,coverage,backup.token),401,'cannot self promote');
await expect(db('PUT','ticketCoverage/'+backup.id,coverage,admin.token),200,'schedule');
await expect(db('GET','ticketCoverage/'+backup.id,undefined,backup.token),200,'own coverage');
await expect(db('GET','ticketCoverage',undefined,backup.token),401,'not all coverage');
await expect(db('GET','tickets',undefined,backup.token,false,query),200,'unassigned queue');
await expect(db('GET','tickets',undefined,backup.token),401,'not all tickets');
await expect(db('GET','users',undefined,backup.token),401,'not full directory');
await expect(db('GET','users',undefined,backup.token,false,'&orderBy=%22role%22&equalTo=%22IT%20Technician%22'),200,'IT directory');
await expect(db('PATCH','users/'+backup.id,{role:'IT Admin'},backup.token),401,'no account management');
await expect(db('PATCH','tickets/assigned',{status:'Pending'},backup.token),401,'other assignment');
await expect(db('DELETE','tickets/new',undefined,backup.token),401,'no deletion');
for(const patch of [{enabled:false},{startAt:at+100000},{endAt:at-1,startAt:at-2000}]) {
 await db('PUT','ticketCoverage/'+backup.id,{...coverage,...patch},null,true);
 await expect(db('GET','tickets',undefined,backup.token,false,query),401,'inactive queue');
 await expect(db('PATCH','tickets/new',review,backup.token),401,'inactive review');
}
await db('PUT','ticketCoverage/'+backup.id,coverage,null,true);
await db('PATCH','users/'+admin.id,{status:'Suspended'},null,true);
await expect(db('PATCH','tickets/new',review,backup.token),401,'suspended delegator');
await db('PATCH','users/'+admin.id,{status:'Active'},null,true);
await expect(db('PATCH','tickets/new',{...review,scheduledStart:null,deadline:null},backup.token),401,'schedule required on new assignment');
await expect(db('PATCH','tickets/new',review,backup.token),200,'backup review');
await db('PATCH','ticketCoverage/'+backup.id,{enabled:false},null,true);
await expect(db('PATCH','tickets/new',{status:'Pending'},backup.token),200,'assigned work survives expiry');
await expect(db('PATCH','tickets/new',{deadline:at+7200000},backup.token),401,'ordinary assignee cannot change deadline');
await expect(db('PATCH','tickets/new',{...review,priority:'High'},backup.token),401,'review privilege expires');
const patch=handoverPatch([{...assigned,id:'assigned'}],other,admin,'Please follow up',()=> 'handover1');
await expect(db('PATCH','',patch,backup.token),401,'admin handover only');
await expect(db('PATCH','',{...patch,'ticketHandovers/handover1':{...patch['ticketHandovers/handover1'],fromId:backup.id}},admin.token),401,'reject stale ownership');
await expect(db('PATCH','',patch,admin.token),200,'atomic handover');
await expect(db('PATCH','ticketHandovers/handover1',{note:'changed'},admin.token),401,'immutable audit');
console.log('Leave emulator passed: scoped backup access, expiry, revocation, assignment retention and atomic audited handover.');


const linked={...coverage,leaveEventId:"linked"};
const leave={title:"Annual Leave",category:"Annual Leave",source:"Helpdesk",status:"Planned",assigneeId:admin.id,backupId:backup.id,createdBy:admin.id,createdAt:at,updatedAt:at,startAt:coverage.startAt,endAt:coverage.endAt,allDay:false,location:"",notes:"",ticketId:""};
await expect(db('PUT','calendarEvents/linked',leave,admin.token),200,'linked leave');
await expect(db('PUT','ticketCoverage/'+backup.id,linked,null,true),200,'worker linked coverage');
await expect(db('GET','tickets',undefined,backup.token,false,query),200,'linked queue access');
await expect(db('DELETE','calendarEvents/linked',undefined,admin.token),200,'cancel leave');
await expect(db('GET','tickets',undefined,backup.token,false,query),401,'linked access revoked immediately');
