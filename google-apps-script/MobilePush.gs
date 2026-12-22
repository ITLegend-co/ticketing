// Private, independent from the mail queue. See MOBILE-TICKET-ALERTS.md.
// Only editor-installed triggers may read the ticket snapshot and decide who receives a push.
const PHONE_PREFIX = "MT_PHONE_DEVICE_";
const PHONE_STATE = "/privateTicketAlertsV1.json";
const PHONE_EXPIRES = 60 * 86400000;

function phoneSettings_() {
  const props = PropertiesService.getScriptProperties();
  const android = props.getProperty("MT_ANDROID_APP_ID") || "";
  const web = props.getProperty("MT_WEB_PUSH_PUBLIC_KEY") || "";
  const client = props.getProperty("MT_ANDROID_CLIENT_API_KEY") || "";
  return {
    androidAppId: /^1:679746711317:android:[a-fA-F0-9]{8,64}$/.test(android) ? android : "",
    androidClientKey: /^AIza[A-Za-z0-9_-]{35}$/.test(client) ? client : "",
    vapid: /^B[A-Za-z0-9_-]{86}$/.test(web) ? web : ""
  };
}

function phoneActive_(profile) {
  return !!profile && profile.status === "Active" && !profile.mustChangePassword &&
    ["IT Admin","IT Technician","Management","Employee"].includes(profile.role);
}

function phoneDevices_(props,now) {
  const entries = props.getProperties(), devices = {};
  Object.keys(entries).filter(key=>key.startsWith(PHONE_PREFIX)).forEach(key=>{
    const device = JSON.parse(entries[key]);
    if (now-device.checked > PHONE_EXPIRES) props.deleteProperty(key);
    else devices[key.slice(PHONE_PREFIX.length)] = device;
  });
  return devices;
}

function phoneAction_(request) {
  // Do not accept a UID, role, notification recipient or message supplied by the caller.
  if (typeof request.idToken!=="string" || !request.idToken || request.idToken.length>10000) throw Error("Sign in first.");
  const identity = jsonRequest_("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key="+FIREBASE_API_KEY,{
    method:"post",contentType:"application/json",payload:JSON.stringify({idToken:request.idToken})
  });
  const user=identity.users && identity.users[0], uid=user && user.localId;
  if (!uid || user.disabled) throw Error("Sign in again.");
  const profile=jsonRequest_(DATABASE_URL+"/users/"+encodeURIComponent(uid)+".json?auth="+encodeURIComponent(request.idToken));
  if (!phoneActive_(profile)) throw Error("Active Helpdesk access required.");
  const props=PropertiesService.getScriptProperties(), binding=request.binding;
  if (request.action==="phoneConfig") {
    if (props.getProperty("MT_PUSH_ACTIVE")!=="yes") throw Error("IT setup pending.");
    return Object.assign({ok:true},phoneSettings_());
  }
  if (typeof binding!=="string" || !/^[0-9a-f]{32}$/.test(binding)) throw Error("Invalid installation.");
  const lock=LockService.getScriptLock();
  if (!lock.tryLock(6000)) throw Error("Please try again.");
  try {
    const now=Date.now(), devices=phoneDevices_(props,now), existing=devices[binding];
    if (existing && existing.uid!==uid) throw Error("This installation is unavailable.");
    const key=PHONE_PREFIX+binding;
    if (request.action==="phoneRemove") {props.deleteProperty(key);return {ok:true};}
    if (props.getProperty("MT_PUSH_ACTIVE")!=="yes") throw Error("IT setup pending.");
    if (request.action==="phoneTest") {
      if (!existing || now-(existing.lastTest||0)<15000) throw Error("Try again in a moment.");
      existing.lastTest=now;
      props.setProperty(key,JSON.stringify(existing));
      const result=phoneSend_(existing,{binding:binding,ticketId:"test",title:"MT Helpdesk test",eventId:"test:"+now+":0"});
      if (result!=="sent") throw Error("Could not send test.");
      return {ok:true};
    }
    const settings=phoneSettings_();
    if (request.action!=="phoneRegister" || !((request.platform==="android" && settings.androidAppId) ||
        (request.platform==="web" && settings.vapid)) || typeof request.token!=="string" ||
        !/^[A-Za-z0-9:_-]{40,2048}$/.test(request.token)) throw Error("Cannot register this device.");
    // Replace a rotated binding for this user's browser token. Cap registrations per person.
    const mine=Object.keys(devices).filter(k=>devices[k].uid===uid && k!==binding);
    const duplicates=mine.filter(k=>devices[k].token===request.token);
    if (mine.length-duplicates.length>=8) throw Error("Device limit reached.");
    duplicates.forEach(k=>props.deleteProperty(PHONE_PREFIX+k));
    props.setProperty(key,JSON.stringify({uid:uid,platform:request.platform,token:request.token,
      since:existing?existing.since:now,checked:now,lastTest:existing?existing.lastTest||0:0}));
    return {ok:true};
  } finally {lock.releaseLock();}
}

function phoneSnapshot_(tickets) {
  const out={};
  Object.keys(tickets||{}).forEach(id=>{
    if (!/^[a-zA-Z0-9_-]{1,120}$/.test(id)) return;
    const t=tickets[id], notes={};
    if (!t || typeof t!=="object") return;
    Object.keys(t.updates||{}).forEach(k=>{notes[k]=t.updates[k].authorId||"";});
    out[id]={requesterId:t.requesterId||"",technicianId:t.technicianId||"",status:t.status||"",
      priority:t.priority||"",updatedAt:Number(t.updatedAt)||0,updatedBy:t.updatedBy||"",notes:Object.keys(notes).length?notes:null};
  });
  return out;
}

function phoneRecipient_(t,uid,person,backups) {
  if (!t || !phoneActive_(person)) return false;
  if (person.role==="Management" || person.role==="Employee") return t.requesterId===uid;
  return t.technicianId ? t.technicianId===uid : person.role==="IT Admin" || backups.includes(uid);
}

function phoneTitle_(old,t,uid) {
  if (!old) return t.technicianId===uid ? "Ticket assigned to you" : t.requesterId!==uid ? "New support ticket" : "";
  if (old.technicianId!==t.technicianId && t.technicianId===uid) return "Ticket assigned to you";
  if (Object.keys(t.notes||{}).some(k=>!Object.prototype.hasOwnProperty.call(old.notes||{},k) && t.notes[k]!==uid))
    return "New ticket reply";
  if ((old.status!==t.status || old.priority!==t.priority) && t.updatedBy!==uid) return "Ticket updated";
  return "";
}

function phoneChanges_(state,current,devices,profiles,backups,now) {
  const queue=state.queue||[];
  Object.keys(current).forEach(id=>{
    const t=current[id], old=(state.tickets||{})[id];
    Object.keys(devices).forEach(binding=>{
      const device=devices[binding], uid=device.uid;
      if (!phoneRecipient_(t,uid,profiles[uid],backups)) return;
      const title=phoneTitle_(old,t,uid);
      if (!title) return;
      queue.push({binding:binding,uid:uid,ticketId:id,title:title,at:now,
        eventId:[id,t.updatedAt,Object.keys(t.notes||{}).length].join(":")});
    });
  });
  return {tickets:current,queue:queue.filter(item=>{
    const d=devices[item.binding];
    return d && d.uid===item.uid && d.since<=item.at && now-item.at<600000 &&
      phoneRecipient_(current[item.ticketId],item.uid,profiles[item.uid],backups);
  })};
}

function phoneSend_(device,item) {
  // A data-only message gives the receiver a chance to reject a signed-out installation.
  const message={token:device.token,data:{action:"show",binding:item.binding,ticketId:item.ticketId,
    title:item.title,eventId:item.eventId}};
  if (device.platform==="web") message.webpush={headers:{TTL:"300",Urgency:"high"}};
  else message.android={priority:"high",ttl:"300s",restricted_package_name:"com.mountaintorq.helpdesk"};
  try {
    const r=UrlFetchApp.fetch("https://fcm.googleapis.com/v1/projects/"+FIREBASE_PROJECT+"/messages:send",{
      headers:{Authorization:"Bearer "+ScriptApp.getOAuthToken()},method:"post",contentType:"application/json",
      payload:JSON.stringify({message:message}),muteHttpExceptions:true
    });
    const code=r.getResponseCode();
    if (code>=200 && code<300) return "sent";
    const details=(JSON.parse(r.getContentText()).error||{}).details||[];
    if (details.some(d=>d.errorCode==="UNREGISTERED")) return "expired";
    console.warn("Phone notification was not sent. Check Cloud Messaging settings. HTTP "+code);
  } catch (err) { console.warn("Temporary phone notification delivery error."); }
  return "retry";
}

// RTDB omits empty maps and returns keys in a different order. Compare stable values, not JSON order.
function phoneEqual_(prev,current) {
  if (!prev || Object.keys(prev).length!==Object.keys(current).length) return false;
  return Object.keys(current).every(id=>{
    const a=prev[id], b=current[id];
    return a && ["requesterId","technicianId","status","priority","updatedAt","updatedBy"].every(k=>a[k]===b[k])
      && Object.keys(a.notes||{}).length===Object.keys(b.notes||{}).length
      && Object.keys(b.notes||{}).every(k=>(a.notes||{})[k]===b.notes[k]);
  });
}

function savePhoneQueue_(state) {
  // This top-level node is denied to all clients in database.rules.json, including in-app admins.
  ownerJson_(DATABASE_URL+PHONE_STATE,{method:"put",contentType:"application/json",
    payload:JSON.stringify(Object.assign({version:1},state))});
}

// Run once in the script editor. Do not expose this or the worker in doPost.
function setupMobileTicketAlerts() {
  const settings=phoneSettings_();
  if (!settings.androidAppId && !settings.vapid) throw Error("Set MT_ANDROID_APP_ID or MT_WEB_PUSH_PUBLIC_KEY in Script Properties.");
  const lock=LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const props=PropertiesService.getScriptProperties();
    const existing=ownerJson_(DATABASE_URL+PHONE_STATE);
    if (!existing || existing.version!==1 || props.getProperty("MT_PUSH_ACTIVE")!=="yes")
      savePhoneQueue_({tickets:phoneSnapshot_(ownerJson_(DATABASE_URL+"/tickets.json")),queue:[]});
    if (!ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()==="pollMobileTicketAlerts"))
      ScriptApp.newTrigger("pollMobileTicketAlerts").timeBased().everyMinutes(1).create();
    props.setProperty("MT_PUSH_ACTIVE","yes");
  } finally {lock.releaseLock();}
}

function stopMobileTicketAlerts() {
  PropertiesService.getScriptProperties().deleteProperty("MT_PUSH_ACTIVE");
  ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==="pollMobileTicketAlerts")
    .forEach(t=>ScriptApp.deleteTrigger(t));
}

function pollMobileTicketAlerts() {
  const props=PropertiesService.getScriptProperties();
  if (props.getProperty("MT_PUSH_ACTIVE")!=="yes") return;
  const lock=LockService.getScriptLock();
  if (!lock.tryLock(2500)) return;
  try {
    const now=Date.now(), devices=phoneDevices_(props,now);
    const state=ownerJson_(DATABASE_URL+PHONE_STATE);
    const current=phoneSnapshot_(ownerJson_(DATABASE_URL+"/tickets.json"));
    if (!state || state.version!==1 || !Object.keys(devices).length) {
      if (!state || state.version!==1 || (state.queue||[]).length ||
          !phoneEqual_(state.tickets||{},current)) savePhoneQueue_({tickets:current,queue:[]});
      return;
    }
    if (!(state.queue||[]).length && phoneEqual_(state.tickets||{},current)) return;
    const profiles=ownerJson_(DATABASE_URL+"/users.json")||{};
    const coverage=ownerJson_(DATABASE_URL+"/ticketCoverage.json")||{};
    const leaves=Object.values(coverage).some(row=>row.leaveEventId)?ownerJson_(DATABASE_URL+"/calendarEvents.json")||{}:{};
    const backups=activeBackups_(coverage,profiles,Date.now(),leaves);
    const next=phoneChanges_(state,current,devices,profiles,backups,now);
    savePhoneQueue_(next);
    if (!next.queue.length) return;
    const valid=registeredEmails_(Array.from(new Set(next.queue.map(item=>item.uid))));
    let count=0;
    const waiting=[];
    for (const item of next.queue) {
      if (!valid[item.uid] || !devices[item.binding]) continue;
      if (++count>30 || Date.now()-now>20000) {waiting.push(item);continue;}
      const result=phoneSend_(devices[item.binding],item);
      if (result==="expired") {
        props.deleteProperty(PHONE_PREFIX+item.binding);
        delete devices[item.binding];
      } else if (result==="retry") waiting.push(item);
    }
    next.queue=waiting;
    savePhoneQueue_(next);
  } finally {lock.releaseLock();}
}
