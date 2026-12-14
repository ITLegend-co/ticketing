// Uses the existing ownerJson_ helper in Notifications.gs. No calendar credentials go to the browser.
function calendarEntry_(event) {
  if (event.status === 'cancelled') return null;
  const allDay = !!(event.start && event.start.date);
  const startAt = Date.parse(allDay ? event.start.date + 'T00:00:00+08:00' : event.start && event.start.dateTime);
  const endAt = Date.parse(allDay ? event.end.date + 'T00:00:00+08:00' : event.end && event.end.dateTime);
  if (!Number.isFinite(startAt) || !Number.isFinite(endAt) || endAt <= startAt) throw new Error('Invalid calendar event dates. Previous snapshot retained.');
  return { title: String(event.summary || 'Busy').slice(0,160), startAt:startAt, endAt:endAt, allDay:allDay,
    location:String(event.location || '').slice(0,160), notes:String(event.description || '').slice(0,2000),
    source:'Google', assigneeId:'', ticketId:'', category:'Google event', status:'Planned', createdBy:'', createdAt:0 };
}
function googleCalendarSnapshot_(calendarId, startAt, endAt, calendarKey) {
  calendarKey = calendarKey || "it";
  const events = {}; let token = '', pages = 0;
  do {
    if (++pages > 100) throw new Error('Calendar result too large. Previous snapshot retained.');
    const url = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(calendarId) + '/events?singleEvents=true&showDeleted=false&maxResults=2500&timeZone=Asia%2FKuala_Lumpur'
      + '&timeMin=' + encodeURIComponent(new Date(startAt).toISOString()) + '&timeMax=' + encodeURIComponent(new Date(endAt).toISOString())
      + (token ? '&pageToken=' + encodeURIComponent(token) : '');
    const response = ownerJson_(url);
    if (!Array.isArray(response.items)) throw new Error('Invalid Google Calendar response.');
    response.items.forEach(function(event) {
      const entry = calendarEntry_(event);
      if (entry) {
        if (typeof event.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(event.id)) throw new Error('Invalid Google event ID.');
        entry.calendarKey = calendarKey;
        events[(calendarKey === 'eizzat' ? 'eizzat-google-' : 'google-') + event.id] = entry;
      }
    });
    token = response.nextPageToken || '';
  } while (token);
  return events;
}
function syncITCalendar() {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(1000)) return;
  try {
    const at = Date.now(), startAt = at - 90*86400000, endAt = at + 366*86400000;
    const profiles = ownerJson_(DATABASE_URL + '/users.json') || {};
    const coverage = ownerJson_(DATABASE_URL + '/ticketCoverage.json') || {};
    const previous = ownerJson_(DATABASE_URL + '/calendarFeed.json') || {};
    const leaves = ownerJson_(DATABASE_URL + '/calendarEvents.json') || {};
    const tickets = ownerJson_(DATABASE_URL + '/tickets.json') || {};
    try { calendarRunHandovers_(leaves,profiles,coverage,tickets,at); } catch(error) { console.log('Automatic handover retry needed: '+error.message); }

    const team = {}, events = calendarTicketEvents_(tickets,profiles,startAt,endAt);
    Object.keys(profiles).forEach(function(id) { const p=profiles[id]; if(p.status==='Active' && ['IT Admin','IT Technician'].indexOf(p.role)!==-1) team[id]={name:p.name,role:p.role}; });
    Object.keys(coverage).forEach(function(id) {
      const row=coverage[id];
      if(!row.enabled || row.leaveEventId || !team[row.adminId] || !team[row.backupId]) return;
      events['leave-'+id]={title:row.adminName+' — leave coverage',startAt:row.startAt,endAt:row.endAt,source:'Leave',assigneeId:row.backupId,ticketId:'',category:'Leave coverage',status:'Planned',location:'',notes:'Backup: '+row.backupName,createdBy:row.createdBy,createdAt:row.createdAt};
    });
    const props=PropertiesService.getScriptProperties();
    const ids={it:props.getProperty('IT_TEAM_CALENDAR_ID'),eizzat:props.getProperty('EIZZAT_CALENDAR_ID')};
    const googleCalendars={};
    ['it','eizzat'].forEach(function(key){
      const id=ids[key];
      const prior=previous.googleCalendars && previous.googleCalendars[key] || (key==='it' ? {calendarId:previous.calendarId,syncedAt:previous.googleSyncedAt,windowStart:previous.windowStart,windowEnd:previous.windowEnd} : {});
      const status={calendarId:id||'',status:'Not connected',syncedAt:0,windowStart:startAt,windowEnd:endAt};
      if(id){
        try {
          if(key==='eizzat' && id===ids.it) throw new Error('Duplicate calendar ID');
          const google=googleCalendarSnapshot_(id,startAt,endAt,key);
          Object.keys(google).forEach(function(eventId){events[eventId]=google[eventId];});
          status.status='Connected'; status.syncedAt=at;
        } catch(error) {
          if(prior.calendarId===id && !(key==='eizzat' && id===ids.it)){
            Object.keys(previous.events||{}).forEach(function(eventId){const e=previous.events[eventId];if(e.source==='Google'&&(e.calendarKey||'it')===key)events[eventId]=e;});
            status.syncedAt=prior.syncedAt||0;status.windowStart=prior.windowStart||startAt;status.windowEnd=prior.windowEnd||endAt;
          }
          status.status='Sync failed — check Google access and Calendar API setup';
        }
      }
      googleCalendars[key]=status;
    });
    const it=googleCalendars.it;
    // Keep the existing IT snapshot identity, and isolate the second calendar's failures and IDs.
    ownerJson_(DATABASE_URL+'/calendarFeed.json',{method:'put',contentType:'application/json',payload:JSON.stringify({team:team,events:events,syncedAt:at,googleCalendars:googleCalendars,googleStatus:it.status,googleSyncedAt:it.syncedAt,calendarId:it.calendarId,windowStart:it.windowStart,windowEnd:it.windowEnd})});
    console.log("IT Calendar: " + it.status + "; Eizzat Calendar: " + googleCalendars.eizzat.status);
  } finally {lock.releaseLock();}
}
function installITCalendarSync() {
  // Run from the Apps Script editor as the authorized service owner, never from the public web endpoint.
  syncITCalendar();
  ScriptApp.getProjectTriggers().forEach(function(trigger){if(trigger.getHandlerFunction()==='syncITCalendar')ScriptApp.deleteTrigger(trigger);});
  ScriptApp.newTrigger('syncITCalendar').timeBased().everyMinutes(5).create();
}


// Automatic leave handovers run from the existing owner-only calendar trigger.
// Never overwrite a ticket that changed after reading: Firebase conditional PUT uses its ETag.
function calendarCas_(path, change) {
  const url=DATABASE_URL+'/'+path+'.json', headers={Authorization:'Bearer '+ScriptApp.getOAuthToken()};
  const res=UrlFetchApp.fetch(url,{headers:Object.assign({},headers,{'X-Firebase-ETag':'true'}),muteHttpExceptions:true});
  if(res.getResponseCode()!==200) throw new Error('Handover read failed');
  const etag=Object.entries(res.getAllHeaders()).find(function(pair){return pair[0].toLowerCase()==='etag';});
  if(!etag) throw new Error('Handover missing ETag');
  const current=JSON.parse(res.getContentText()), next=change(current);
  if(next===undefined) return false;
  const put=UrlFetchApp.fetch(url,{method:'put',headers:Object.assign({},headers,{'if-match':etag[1]}),contentType:'application/json',payload:JSON.stringify(next),muteHttpExceptions:true});
  if(put.getResponseCode()===412) return false; // Retry at the next sync, not with stale data.
  if(put.getResponseCode()!==200) throw new Error('Handover write failed');
  return true;
}
function calendarITPerson_(p) { return !!p && p.status==='Active' && (p.role==='IT Admin'||p.role==='IT Technician'); }
function calendarLeave_(e) { return !!e && e.source==='Helpdesk' && ['Annual Leave','Medical Leave','Emergency Leave','Off Day','Other Leave'].indexOf(e.category)!==-1 && e.status==='Planned'; }
function calendarActiveLeave_(e,at) { return calendarLeave_(e) && Number.isFinite(e.startAt) && Number.isFinite(e.endAt) && e.startAt<=at && at<e.endAt; }
function calendarHandoverPlan_(events,profiles,at) {
  const absent={}, plan={};
  Object.keys(events||{}).forEach(function(id){const e=events[id];if(calendarActiveLeave_(e,at)&&calendarITPerson_(profiles[e.assigneeId]))(absent[e.assigneeId]||(absent[e.assigneeId]=[])).push(id);});
  Object.keys(absent).forEach(function(uid){
    const ids=absent[uid];
    // Conflicting or overlapping leave must be corrected by an IT Admin, not silently routed.
    if(ids.length!==1)return;
    const id=ids[0], e=events[id], backup=e.backupId;
    if(backup && backup!==uid && calendarITPerson_(profiles[backup]) && !absent[backup])plan[uid]={id:id,event:e};
  });
  return plan;
}
function calendarTransferTicket_(t,leaveId,e,profiles,at) {
  if(!t || t.status==='Resolved' || !t.reviewedAt || t.technicianId!==e.assigneeId || !calendarITPerson_(profiles[e.backupId]))return;
  const key='auto-leave-'+leaveId;
  if(t.updates && t.updates[key])return; // A manually returned ticket is not transferred repeatedly.
  const next=Object.assign({},t,{technicianId:e.backupId,technician:profiles[e.backupId].name,updatedAt:at,updatedBy:e.createdBy});
  next.updates=Object.assign({},t.updates||{});
  next.updates[key]={text:'Automatic leave handover: '+profiles[e.assigneeId].name+' → '+profiles[e.backupId].name+'. Existing priority and schedule retained.',author:'Helpdesk automation',authorId:e.createdBy,createdAt:at};
  return next;
}
function calendarLinkedCoverage_(current,id,e,profiles,at) {
  if(current && current.enabled && current.endAt>at && current.leaveEventId!==id)return; // Preserve manual or conflicting scheduled coverage.
  if(current && current.leaveEventId===id && current.startAt===e.startAt && current.endAt===e.endAt && current.adminId===e.assigneeId && current.backupId===e.backupId)return; // Respect a manual end.
  return {adminId:e.assigneeId,adminName:profiles[e.assigneeId].name,backupId:e.backupId,backupName:profiles[e.backupId].name,startAt:e.startAt,endAt:e.endAt,enabled:true,createdBy:e.createdBy,createdAt:at,leaveEventId:id};
}
function calendarRunHandovers_(leaves,profiles,coverage,tickets,at) {
  const plan=calendarHandoverPlan_(leaves,profiles,at);
  Object.keys(coverage).forEach(function(uid){
    const row=coverage[uid]; if(!row.leaveEventId||!row.enabled)return;
    const live=plan[row.adminId], e=live&&live.event;
    if(!live || live.id!==row.leaveEventId || e.backupId!==uid || row.startAt!==e.startAt || row.endAt!==e.endAt) {
      calendarCas_('ticketCoverage/'+uid,function(current){if(current&&current.enabled&&current.leaveEventId===row.leaveEventId&&current.startAt===row.startAt&&current.endAt===row.endAt)return Object.assign({},current,{enabled:false});});
    }
  });
  Object.keys(plan).forEach(function(uid){
    const entry=plan[uid], e=entry.event;
    // Only an actual admin's leave creates temporary review access, and only for an IT technician.
    if(profiles[uid].role==='IT Admin'&&profiles[e.backupId].role==='IT Technician')calendarCas_('ticketCoverage/'+e.backupId,function(current){return calendarLinkedCoverage_(current,entry.id,e,profiles,at);});
  });
  // Cap per-run writes to avoid timing out the calendar trigger. Remaining tickets retry next run.
  let transferred=0;
  Object.keys(tickets).forEach(function(id){
    if(transferred>=50)return;
    const t=tickets[id], entry=plan[t.technicianId]; if(!entry||t.status==='Resolved'||!t.reviewedAt)return;
    const e=entry.event, live=ownerJson_(DATABASE_URL+'/calendarEvents/'+entry.id+'.json');
    if(!calendarActiveLeave_(live,Date.now())||live.assigneeId!==e.assigneeId||live.backupId!==e.backupId||live.startAt!==e.startAt||live.endAt!==e.endAt)return;
    let saved;
    if(calendarCas_('tickets/'+id,function(current){saved=calendarTransferTicket_(current,entry.id,e,profiles,Date.now());return saved;})){
      transferred++;
      tickets[id]=saved;
      // The immutable ticket update is saved with the assignment. The convenience audit is separate.
      const auditId='auto-'+entry.id+'-'+id;
      try {calendarCas_('ticketHandovers/'+auditId,function(current){if(!current)return {ticketId:id,fromId:e.assigneeId,toId:e.backupId,by:e.createdBy,at:saved.updatedAt,note:'Automatic leave handover'};});}catch(error){console.log('Handover audit index unavailable; ticket history saved.');}
    }
  });
}
function calendarTicketEvents_(tickets,profiles,windowStart,windowEnd) {
  const result={};
  Object.keys(tickets||{}).forEach(function(id){
    const t=tickets[id];
    if(!t.reviewedAt||t.status==='Resolved'||!calendarITPerson_(profiles[t.technicianId])||!Number.isFinite(t.scheduledStart)||!Number.isFinite(t.deadline)||t.deadline<=t.scheduledStart)return;
    [['start',t.scheduledStart,'Ticket start'],['deadline',t.deadline,'Ticket deadline']].forEach(function(item){
      const at=item[1];if(at<windowStart||at>=windowEnd)return;
      // The shared calendar exposes only ticket number and schedule, never private request text.
      result['ticket-'+id+'-'+item[0]]={title:item[2]+' #'+id.slice(-7),startAt:at,endAt:at+60000,source:'Ticket',assigneeId:t.technicianId,ticketId:id,category:item[2],status:'Planned',location:'',notes:'Open the linked ticket if you have ticket access.',createdBy:'',createdAt:0};
    });
  });return result;
}
