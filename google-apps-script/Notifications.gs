// Runs only as the script owner. No passwords or email recipients are accepted from the website.
const MAIL_SENDER = 'itverif@mountaintorq.com';
const HELP_DESK_URL = 'https://itlegend-co.github.io/ticketing/';
const STAFF_DIRECTORY = 'askjaslhrui3893478rehfsj38uhef/';
const FIREBASE_PROJECT = 'ticketing-a8461';
const MAIL_STATE_PROPERTY = 'HELPDESK_MAIL_STATE_FILE';

function ownerJson_(url, options) {
  const response = UrlFetchApp.fetch(url, Object.assign({ muteHttpExceptions: true }, options || {}, {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
  }));
  if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) {
    throw new Error('Firebase owner access failed (HTTP ' + response.getResponseCode()
      + '). Use a Google account with Firebase Database read and Firebase Authentication read permissions on ticketing-a8461. Check the manifest scopes and enable the Identity Toolkit API for the Apps Script Google Cloud project if requested.');
  }
  return JSON.parse(response.getContentText());
}

function registeredEmails_(ids) {
  const result = {};
  for (let index = 0; index < ids.length; index += 100) {
    const response = ownerJson_('https://identitytoolkit.googleapis.com/v1/projects/' + FIREBASE_PROJECT + '/accounts:lookup', {
      method: 'post', contentType: 'application/json', payload: JSON.stringify({ localId: ids.slice(index, index + 100) }),
    });
    (response.users || []).forEach(function(user) {
      if (!user.disabled && typeof user.email === 'string' && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(user.email)) result[user.localId] = user.email;
    });
  }
  return result;
}

function checkMailSender_() {
  if (GmailApp.getAliases().map(function(email) { return email.toLowerCase(); }).indexOf(MAIL_SENDER) === -1) {
    throw new Error('Add and verify ' + MAIL_SENDER + ' in Gmail Send mail as for the account running this script.');
  }
}

function mailSnapshot_(tickets) {
  const result = {};
  Object.keys(tickets || {}).forEach(function(id) {
    const ticket = tickets[id];
    result[id] = {
      subject: ticket.subject || '', requesterId: ticket.requesterId, requester: ticket.requester || '',
      technicianId: ticket.technicianId || '', technician: ticket.technician || '', priority: ticket.priority,
      status: ticket.status, reviewedAt: ticket.reviewedAt || 0, scheduledStart:ticket.scheduledStart||0, deadline:ticket.deadline||0,
      updates: Object.assign({}, ticket.updates || {}),
    };
  });
  return result;
}

function mailChanges_(previous, current) {
  const events = [];
  Object.keys(current).forEach(function(id) {
    const now = current[id], old = previous[id];
    const changes = [];
    if (!old) changes.push('Request submitted for IT Admin review.');
    else {
      if (now.technicianId !== old.technicianId || now.priority !== old.priority || !!now.reviewedAt !== !!old.reviewedAt) {
        changes.push('Priority: ' + now.priority + '. Assigned to: ' + (now.technician || 'Unassigned') + '.');
      }
      if ((now.scheduledStart||0)!==(old.scheduledStart||0)||(now.deadline||0)!==(old.deadline||0)) changes.push('Ticket schedule updated.');
      if (now.status !== old.status) changes.push('Status changed from ' + old.status + ' to ' + now.status + '.');
    }
    Object.keys(now.updates).forEach(function(noteId) {
      if (!old || !Object.prototype.hasOwnProperty.call(old.updates, noteId)) {
        const note = now.updates[noteId];
        changes.push((note.author || 'Helpdesk') + ': ' + String(note.text || '').slice(0, 4000));
      }
    });
    if (changes.length) events.push({ ticketId: id, ticket: now, kind: !old ? 'New request' : now.status === 'Resolved' && old.status !== 'Resolved' ? 'Ticket resolved' : 'Ticket updated', text: changes.join('\n\n'), sent: [] });
  });
  Object.keys(previous).forEach(function(id) {
    if (!Object.prototype.hasOwnProperty.call(current, id)) events.push({ ticketId: id, ticket: previous[id], kind: 'Ticket deleted', text: 'This ticket has been deleted by IT Admin.', sent: [] });
  });
  return events;
}

function activeBackups_(coverage, profiles, at, leaves) {
  return Object.keys(coverage || {}).filter(function(uid) {
    const row = coverage[uid], person = profiles[uid], admin = profiles[row.adminId];
    const leave=row.leaveEventId && leaves && leaves[row.leaveEventId];
    if(row.leaveEventId && (!leave||leave.status!=='Planned'||['Annual Leave','Medical Leave','Emergency Leave','Off Day','Other Leave'].indexOf(leave.category)===-1||leave.assigneeId!==row.adminId||leave.backupId!==uid||leave.startAt!==row.startAt||leave.endAt!==row.endAt))return false;
    return row.enabled === true && row.backupId === uid && row.startAt <= at && at < row.endAt
      && person && person.status === 'Active' && person.role === 'IT Technician'
      && admin && admin.status === 'Active' && admin.role === 'IT Admin';
  });
}
function mailRecipients_(event, profiles, emails, backups) {
  const ids = [event.ticket.requesterId, event.ticket.technicianId];
  if (!event.ticket.technicianId) (backups || []).forEach(function(uid) { ids.push(uid); });
  Object.keys(profiles).forEach(function(id) { if (profiles[id].role === 'IT Admin') ids.push(id); });
  const seen = {};
  return ids.filter(function(id) {
    if (!id || !profiles[id] || profiles[id].status !== 'Active' || !emails[id]) return false;
    const key = emails[id].toLowerCase();
    if (seen[key]) return false;
    seen[key] = true;
    return true;
  }).map(function(id) { return { uid: id, email: emails[id], role: profiles[id].role }; });
}

function mailTicketLink_(event, recipient) {
  // Requesters use the normal portal even if they are also IT staff.
  const staff = recipient.uid !== event.ticket.requesterId && ['IT Admin', 'IT Technician', 'Management'].indexOf(recipient.role) !== -1;
  return HELP_DESK_URL + (staff ? STAFF_DIRECTORY : '') + '?ticket=' + encodeURIComponent(event.ticketId);
}

function mailBody_(event, recipient) {
  const ticket = event.ticket;
  return event.kind + '\n\nTicket #' + event.ticketId.slice(-7) + ': ' + ticket.subject
    + '\nRequester: ' + ticket.requester + '\nStatus: ' + ticket.status
    + '\nPriority: ' + (ticket.reviewedAt ? ticket.priority : 'Awaiting review')
    + '\nAssigned to: ' + (ticket.technician || 'Unassigned')
    + (ticket.scheduledStart && ticket.deadline ? '\nScheduled start (Malaysia time): ' + Utilities.formatDate(new Date(ticket.scheduledStart),'Asia/Kuala_Lumpur','dd/MM/yyyy HH:mm') + '\nDeadline (Malaysia time): ' + Utilities.formatDate(new Date(ticket.deadline),'Asia/Kuala_Lumpur','dd/MM/yyyy HH:mm') : '')
    + '\n\n' + event.text + (event.kind === 'Ticket deleted' ? '\n\nThe deleted ticket can no longer be opened.'
      : '\n\nOpen ticket and reply on the website:\n' + mailTicketLink_(event, recipient)
        + '\n\nSign in with your registered helpdesk account. Replies to this email are not added to the ticket.')
    + '\n\nMountain Torq IT Helpdesk';
}

function loadMailState_() {
  const id = PropertiesService.getScriptProperties().getProperty(MAIL_STATE_PROPERTY);
  if (!id) throw new Error('Run setupNotifications once from the Apps Script editor first.');
  const file = DriveApp.getFileById(id);
  const state = JSON.parse(file.getBlob().getDataAsString());
  if (state.version !== 1 || !state.tickets || !Array.isArray(state.queue)) throw new Error('Notification state is invalid. Keep the state file and contact IT Admin.');
  return { file: file, state: state };
}

function writeMailState_(file, state) { file.setContent(JSON.stringify(state)); }

// Editor-only setup; never exposed through doPost. Safe to run again without clearing history.
function setupNotifications() {
  checkMailSender_();
  const properties = PropertiesService.getScriptProperties();
  const profiles = ownerJson_(DATABASE_URL + '/users.json') || {};
  const tickets = ownerJson_(DATABASE_URL + '/tickets.json') || {};
  registeredEmails_(Object.keys(profiles)); // Validate Auth access before starting the timer.
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (!properties.getProperty(MAIL_STATE_PROPERTY)) {
      // Baseline old tickets so enabling notifications does not email all historical tickets.
      const file = DriveApp.createFile('Mountain-Torq-helpdesk-mail-state.json', JSON.stringify({ version: 1, tickets: mailSnapshot_(tickets), queue: [] }), 'application/json');
      file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
      properties.setProperty(MAIL_STATE_PROPERTY, file.getId());
    } else { loadMailState_(); }
    if (!ScriptApp.getProjectTriggers().some(function(trigger) { return trigger.getHandlerFunction() === 'pollTicketNotifications'; })) {
      ScriptApp.newTrigger('pollTicketNotifications').timeBased().everyMinutes(5).create();
    }
  } finally { lock.releaseLock(); }
  console.log('Notifications configured. Existing tickets were not emailed. Create a new test request on the website.');
}

// The website can wake this worker after saving. A 5-minute trigger is the fallback.
function pollTicketNotifications() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const properties = PropertiesService.getScriptProperties();
    if (properties.getProperty('HELPDESK_MAIL_PAUSED') === 'true') return;
    checkMailSender_();
    const lastPoll = Number(properties.getProperty('HELPDESK_LAST_MAIL_POLL') || 0);
    if (Date.now() - lastPoll < 15000) return; // Avoid public endpoint calls causing repeated scans.
    properties.setProperty('HELPDESK_LAST_MAIL_POLL', String(Date.now()));
    const saved = loadMailState_(), state = saved.state;
    const profiles = ownerJson_(DATABASE_URL + '/users.json') || {};
    const coverage = ownerJson_(DATABASE_URL + '/ticketCoverage.json') || {};
    const leaves = Object.values(coverage).some(function(row){return row.leaveEventId;}) ? ownerJson_(DATABASE_URL + "/calendarEvents.json") || {} : {};
    const backups = activeBackups_(coverage, profiles, Date.now(),leaves);
    const current = mailSnapshot_(ownerJson_(DATABASE_URL + '/tickets.json') || {});
    const events = mailChanges_(state.tickets, current);
    state.queue = state.queue.concat(events);
    state.tickets = current;
    writeMailState_(saved.file, state); // Persist events before trying to send.
    if (!state.queue.length) return;
    const ids = new Set(Object.keys(profiles));
    const emails = registeredEmails_(Array.from(ids));
    let remaining = Math.min(20, MailApp.getRemainingDailyQuota());
    const started = Date.now();
    state.failed = state.failed || [];
    let eventsLeft = state.queue.length;
    while (state.queue.length && eventsLeft-- > 0 && remaining > 0 && Date.now() - started < 45000) {
      const event = state.queue[0];
      event.retries = event.retries || {};
      event.failedRecipients = event.failedRecipients || [];
      const recipients = mailRecipients_(event, profiles, emails, backups).filter(function(person) { return !event.retryOnly || event.retryOnly === person.uid; });
      // Do not deliver an old assignment's details to someone who has lost access.
      const live = current[event.ticketId];
      const authorized = recipients.filter(function(person) {
        return event.kind === 'Ticket deleted' || (live && (person.uid === live.requesterId || profiles[person.uid].role === 'IT Admin'
          || (!live.technicianId && backups.indexOf(person.uid) !== -1) || (person.uid === live.technicianId && live.reviewedAt > 0)));
      });
      let complete = true;
      for (let index = 0; index < authorized.length; index++) {
        const recipient = authorized[index];
        const address = recipient.email.toLowerCase();
        if (event.sent.indexOf(address) !== -1 || event.failedRecipients.indexOf(address) !== -1) continue;
        const retry = event.retries[address];
        if (retry && retry.nextAt > Date.now()) { complete = false; continue; }
        if (remaining <= 0) { complete = false; break; }
        remaining--;
        try {
          GmailApp.sendEmail(recipient.email,
            '[Mountain Torq IT Helpdesk] ' + event.kind + ' #' + event.ticketId.slice(-7) + ' — ' + String(event.ticket.subject).replace(/[\r\n]/g, ' ').slice(0, 120),
            mailBody_(event, recipient), { from: MAIL_SENDER, name: 'MT Adly', replyTo: MAIL_SENDER });
          event.sent.push(address); delete event.retries[address];
        } catch (error) {
          const attempts = (retry ? retry.attempts : 0) + 1;
          event.retries[address] = { attempts: attempts, nextAt: Date.now() + Math.min(3600000, 300000 * Math.pow(2, attempts - 1)) };
          if (attempts >= 5) {
            event.failedRecipients.push(address);
            state.failed.push({ ticketId: event.ticketId, recipient: recipient.uid, email: address, failedAt: Date.now(), attempts: attempts,
              error: String(error.message || error).slice(0, 500), event: JSON.parse(JSON.stringify(event)) });
          } else complete = false;
        }
        writeMailState_(saved.file, state);
      }
      state.queue.shift();
      if (!complete) state.queue.push(event);
      writeMailState_(saved.file, state);
    }
  } finally { lock.releaseLock(); }
}

function stopNotifications() {
  ScriptApp.getProjectTriggers().forEach(function(trigger) {
    if (trigger.getHandlerFunction() === 'pollTicketNotifications') ScriptApp.deleteTrigger(trigger);
  });
  PropertiesService.getScriptProperties().setProperty('HELPDESK_MAIL_PAUSED', 'true');
}

function resumeNotifications() {
  PropertiesService.getScriptProperties().deleteProperty('HELPDESK_MAIL_PAUSED');
  setupNotifications();
}


// Editor-only tools. Not exposed through the public web endpoint.
function listFailedNotifications() {
  const failed = loadMailState_().state.failed || [];
  console.log(JSON.stringify(failed.map(function(item) {
    return { ticketId: item.ticketId, recipient: item.email, attempts: item.attempts, failedAt: item.failedAt, error: item.error };
  }), null, 2));
}
function retryFailedNotifications() {
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    const saved = loadMailState_();
    (saved.state.failed || []).forEach(function(item) {
      const event = item.event;
      event.sent = []; event.retries = {}; event.failedRecipients = []; event.retryOnly = item.recipient;
      saved.state.queue.push(event);
    });
    saved.state.failed = []; writeMailState_(saved.file, saved.state);
  } finally { lock.releaseLock(); }
}


