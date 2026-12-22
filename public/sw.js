// Build prepends the hashed version and exact static asset list.
const CACHE = 'mt-helpdesk-shell-' + SHELL_VERSION;
const ROOT = new URL('./', self.registration.scope).href;
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL_FILES.map(path => new URL(path, ROOT).href));
  // Activate on the next launch; never replace code underneath an unsent form.
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  await Promise.all((await caches.keys()).filter(k => k.startsWith('mt-helpdesk-shell-') && k !== CACHE).map(k => caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== new URL(ROOT).origin || !url.href.startsWith(ROOT)) return;
  // Firebase, Apps Script, authentication and ticket/photo responses never enter this cache.
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(async () => (await caches.open(CACHE)).match(ROOT).then(r => r || Response.error())));
  } else if (SHELL_FILES.some(path => new URL(path, ROOT).href === url.href)) {
    event.respondWith((async () => (await (await caches.open(CACHE)).match(event.request)) || fetch(event.request))());
  }
});

// Only opaque device bindings and event IDs are persisted here, never ticket contents or auth tokens.
const PHONE_CACHE = "mt-ticket-device-v1";
const PHONE_KEY = new URL("ticket-notification-state", ROOT).href;
const TITLES = ["New support ticket", "Ticket assigned to you", "New ticket reply", "Ticket updated", "MT Helpdesk test"];
let phoneWork = Promise.resolve();
function serializeAlert(action) {
  const job = phoneWork.then(action);
  phoneWork = job.catch(() => {});
  return job;
}
async function ticketAlert(data, local) {
  if (!data || !/^[a-f0-9]{32}$/.test(data.binding)) return false;
  const cache = await caches.open(PHONE_CACHE);
  const saved = await cache.match(PHONE_KEY);
  const state = saved && await saved.json();
  if (local && data.action === "bind" && state?.binding === data.binding) return true;
  if (local && (data.action === "bind" || data.action === "clear")) {
    if (data.action === "clear" && state?.binding !== data.binding) return false;
    if (data.action === "clear") await cache.delete(PHONE_KEY);
    else await cache.put(PHONE_KEY, new Response(JSON.stringify({binding:data.binding, seen:[]})));
    const notes = await self.registration.getNotifications();
    notes.filter(n=>n.tag.startsWith("mt-ticket:")).forEach(n=>n.close());
    return true;
  }
  if (data.action !== "show" || state?.binding !== data.binding || !TITLES.includes(data.title) ||
      !/^[a-zA-Z0-9_-]{1,120}$/.test(data.ticketId) || !/^[a-zA-Z0-9_-]{1,120}:\d{1,16}:\d{1,9}$/.test(data.eventId) ||
      !data.eventId.startsWith(data.ticketId+":")) return false;
  if (state.seen.includes(data.eventId)) return true;
  const test = data.ticketId === "test";
  await self.registration.showNotification(data.title,{
    body:test ? "Ticket notifications are working." : "Open MT Helpdesk to view the ticket.",
    tag:"mt-ticket:"+data.ticketId, icon:new URL("apple-touch-icon.png",ROOT).href,
    data:{type:"mt-ticket",ticketId:data.ticketId,binding:data.binding}
  });
  state.seen = [...state.seen.slice(-127),data.eventId];
  await cache.put(PHONE_KEY,new Response(JSON.stringify(state)));
  return true;
}
self.addEventListener("message",event=>{
  if (event.data?.type!=="mt-ticket" || !event.source?.url?.startsWith(ROOT)) return;
  event.waitUntil(serializeAlert(()=>ticketAlert(event.data,true))
    .then(ok=>event.ports[0]?.postMessage({ok}),()=>event.ports[0]?.postMessage({ok:false})));
});
self.addEventListener("push",event=>{
  // FCM HTTP v1 data-only message; never use an untrusted URL, body or account from a push.
  event.waitUntil(serializeAlert(()=>ticketAlert(event.data?.json()?.data,false)));
});
self.addEventListener("notificationclick",event=>{
  const data=event.notification.data;
  if(data?.type!=="mt-ticket")return;
  event.notification.close();
  event.waitUntil((async()=>{
    const cache=await caches.open(PHONE_CACHE);
    const current=await cache.match(PHONE_KEY);
    if(!current || (await current.json()).binding!==data.binding)return;
    const url=new URL(ROOT);
    if(data.ticketId!=="test" && /^[a-zA-Z0-9_-]{1,120}$/.test(data.ticketId))url.searchParams.set("ticket",data.ticketId);
    const pages=await self.clients.matchAll({type:"window"});
    const app=pages.find(c=>c.url.startsWith(ROOT) && !new URL(c.url).pathname.endsWith(".html"));
    if (!app) return self.clients.openWindow(url.href);
    await app.focus();
    if(url.search) app.postMessage({...data,type:"mt-open-ticket"});
  })());
});
