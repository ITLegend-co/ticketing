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
function googleCalendarSnapshot_(calendarId, startAt, endAt) {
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
        events['google-' + event.id] = entry;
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
    const team = {}, events = {};
    Object.keys(profiles).forEach(function(id) { const p=profiles[id]; if(p.status==='Active' && ['IT Admin','IT Technician'].indexOf(p.role)!==-1) team[id]={name:p.name}; });
    Object.keys(coverage).forEach(function(id) {
      const row=coverage[id];
      if(!row.enabled || !team[row.adminId] || !team[row.backupId]) return;
      events['leave-'+id]={title:row.adminName+' — leave coverage',startAt:row.startAt,endAt:row.endAt,source:'Leave',assigneeId:row.backupId,ticketId:'',category:'Leave coverage',status:'Planned',location:'',notes:'Backup: '+row.backupName,createdBy:row.createdBy,createdAt:row.createdAt};
    });
    const calendarId=PropertiesService.getScriptProperties().getProperty('IT_TEAM_CALENDAR_ID');
    let googleStatus='Not connected',googleSyncedAt=0,windowStart=startAt,windowEnd=endAt;
    if(calendarId) {
      try {
        const google=googleCalendarSnapshot_(calendarId,startAt,endAt);
        Object.keys(google).forEach(function(id){events[id]=google[id];});
        googleStatus='Connected';googleSyncedAt=at;
      } catch(error) {
        // Never publish a partial snapshot or remove events because a request failed.
        if(previous.calendarId===calendarId) {
          Object.keys(previous.events||{}).forEach(function(id){if(previous.events[id].source==='Google')events[id]=previous.events[id];});
          googleSyncedAt=previous.googleSyncedAt||0;windowStart=previous.windowStart||startAt;windowEnd=previous.windowEnd||endAt;
        }
        googleStatus='Sync failed — check Google access and Calendar API setup';
      }
    }
    // One atomic replacement removes cancelled, deleted and moved-out-of-window events after a successful complete read.
    ownerJson_(DATABASE_URL+'/calendarFeed.json',{method:'put',contentType:'application/json',payload:JSON.stringify({team:team,events:events,syncedAt:at,googleStatus:googleStatus,googleSyncedAt:googleSyncedAt,calendarId:calendarId||'',windowStart:windowStart,windowEnd:windowEnd})});
  } finally {lock.releaseLock();}
}
function installITCalendarSync() {
  // Run from the Apps Script editor as the authorized service owner, never from the public web endpoint.
  syncITCalendar();
  ScriptApp.getProjectTriggers().forEach(function(trigger){if(trigger.getHandlerFunction()==='syncITCalendar')ScriptApp.deleteTrigger(trigger);});
  ScriptApp.newTrigger('syncITCalendar').timeBased().everyMinutes(5).create();
}
