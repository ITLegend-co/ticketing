import test from "node:test"
import assert from "node:assert/strict"
import vm from "node:vm"
import { readFileSync } from "node:fs"
import { phoneChanges } from "../src/mobile-ticket-events.ts"

const read = (path) =>
  readFileSync(new URL("../" + path, import.meta.url), "utf8")
const code = ["Code.gs", "Notifications.gs", "MobilePush.gs"]
  .map((f) => read("google-apps-script/" + f))
  .join("\n")
const worker = vm.createContext({})
vm.runInContext(code, worker)
const uid = "admin",
  binding = "a".repeat(32),
  token = "b".repeat(139)
const profiles = Object.fromEntries(
  Object.entries({
    admin: "IT Admin",
    backup: "IT Technician",
    tech: "IT Technician",
    other: "IT Technician",
    manager: "Management",
    employee: "Employee",
  }).map(([id, role]) => [id, { role, status: "Active" }]),
)
const base = {
  id: "one",
  subject: "Private printer issue",
  requesterId: "employee",
  technicianId: "",
  status: "Open",
  priority: "Unreviewed",
  updatedAt: 100,
}
const assigned = {
  ...base,
  technicianId: "tech",
  priority: "High",
  updatedAt: 200,
  updatedBy: "admin",
}
const reply = {
  ...assigned,
  updates: {
    n: { text: "Private note", authorId: "employee", createdAt: 300 },
  },
}
const snapshot = (t) => worker.phoneSnapshot_(t ? { one: t } : null)
const devices = Object.fromEntries(
  Object.keys(profiles).map((uid) => [uid, { uid, since: 0 }]),
)

test("phone and sender match desktop roles for requests, assignments, replies, priority and status", () => {
  for (const [before, after, expected] of [
    [null, base, ["admin", "backup"]],
    [base, assigned, ["employee", "tech"]],
    [assigned, reply, ["tech"]],
    [
      reply,
      { ...reply, updatedBy: "tech", status: "Resolved", updatedAt: 400 },
      ["employee"],
    ],
    [
      assigned,
      { ...assigned, technicianId: "other", updatedAt: 401 },
      ["other"],
    ],
    [
      assigned,
      { ...assigned, priority: "Low", updatedBy: "admin", updatedAt: 402 },
      ["employee", "tech"],
    ],
    [assigned, assigned, []],
  ]) {
    const queue = worker.phoneChanges_(
      { tickets: snapshot(before) },
      snapshot(after),
      devices,
      profiles,
      ["backup"],
      123,
    ).queue
    assert.deepEqual(Array.from(queue, (q) => q.uid).sort(), expected)
    for (const [user, profile] of Object.entries(profiles)) {
      const alerts = phoneChanges(
        before ? [before] : [],
        [after],
        user,
        user === "backup" ? "Ticket Backup" : profile.role,
      )
      const sent = queue.find((q) => q.uid === user)
      assert.equal(alerts.length, sent ? 1 : 0)
      if (sent) {
        assert.equal(alerts[0].eventId, sent.eventId)
        assert.equal(alerts[0].title, sent.title)
        assert.doesNotMatch(JSON.stringify([alerts, sent]), /Private|printer/)
      }
    }
  }
  assert.deepEqual(phoneChanges(null, [base], uid, "IT Admin"), [])
  assert.equal(
    worker.phoneRecipient_(
      { ...base, requesterId: "manager" },
      "manager",
      profiles.manager,
      [],
    ),
    true,
  )
})

test("retry drops revoked, expired, reassigned, deleted, paused and no-longer-covered work", () => {
  const current = snapshot(base)
  const next = worker.phoneChanges_(
    {},
    current,
    devices,
    profiles,
    ["backup"],
    100,
  )
  assert.equal(next.queue.length, 2)
  const check = (tickets, people, installations = devices, now = 200) =>
    worker.phoneChanges_(next, tickets, installations, people, [], now).queue
  assert.equal(check(current, profiles).length, 1)
  assert.equal(check(current, profiles, {}).length, 0)
  assert.equal(check(current, profiles, devices, 600100).length, 0)
  assert.equal(
    check(current, {
      ...profiles,
      admin: { ...profiles.admin, status: "Suspended" },
    }).length,
    0,
  )
  assert.equal(
    check(current, {
      ...profiles,
      admin: { ...profiles.admin, mustChangePassword: true },
    }).length,
    0,
  )
  assert.equal(check({}, profiles).length, 0)
  assert.equal(
    check(snapshot(assigned), profiles).some((q) => q.uid === "admin"),
    false,
  )
})

function sender() {
  const settings = new Map([
    ["MT_ANDROID_APP_ID", "1:679746711317:android:0123456789abcdef"],
  ])
  const props = {
    getProperties: () => Object.fromEntries(settings),
    getProperty: (key) => settings.get(key),
    setProperty: (key, v) => settings.set(key, v),
    deleteProperty: (k) => settings.delete(k),
  }
  const log = [],
    triggers = [],
    state = { account: uid, tickets: { one: base }, result: 200 }
  const ctx = vm.createContext({
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        waitLock() {},
        releaseLock() {},
      }),
    },
    PropertiesService: { getScriptProperties: () => props },
    ScriptApp: {
      getOAuthToken: () => "owner",
      getProjectTriggers: () => triggers,
      newTrigger: (name) => ({
        timeBased() {
          return this
        },
        everyMinutes() {
          return this
        },
        create() {
          triggers.push({ getHandlerFunction: () => name })
        },
      }),
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        assert.match(
          url,
          /^https:\/\/fcm.googleapis.com\/v1\/projects\/ticketing-a8461\/messages:send$/,
        )
        log.push(JSON.parse(opts.payload).message)
        return {
          getResponseCode: () => state.result,
          getContentText: () =>
            JSON.stringify({
              error: { details: [{ errorCode: "UNREGISTERED" }] },
            }),
        }
      },
    },
  })
  vm.runInContext(code, ctx)
  ctx.jsonRequest_ = (url) =>
    url.includes("identitytoolkit")
      ? { users: [{ localId: state.account }] }
      : profiles[state.account]
  ctx.registeredEmails_ = () => ({ admin: true, tech: true, employee: true })
  ctx.ownerJson_ = (url, opts) => {
    if (url.endsWith("/tickets.json")) return state.tickets
    if (url.endsWith("/users.json")) return profiles
    if (url.endsWith("/ticketCoverage.json")) return {}
    assert.ok(url.endsWith("/privateTicketAlertsV1.json"))
    if (opts) state.saved = JSON.parse(opts.payload)
    return state.saved
  }
  const request = (action, extra = {}) =>
    ctx.phoneAction_({
      idToken: "valid",
      binding,
      token,
      platform: "android",
      action,
      ...extra,
    })
  return { ctx, state, request, log, triggers }
}

test("sender starts quietly, uses the verified account and cannot target someone else", () => {
  const { ctx, state, request, log, triggers } = sender()
  assert.throws(() => request("phoneRegister"))
  ctx.setupMobileTicketAlerts()
  ctx.setupMobileTicketAlerts()
  assert.equal(triggers.length, 1)
  request("phoneRegister", { uid: "other" })
  ctx.pollMobileTicketAlerts()
  assert.equal(log.length, 0)
  state.account = "other"
  for (const action of ["phoneRegister", "phoneTest", "phoneRemove"])
    assert.throws(() => request(action))
  state.account = "admin"
  request("phoneTest", { ticketId: "other", title: "Injected" })
  assert.equal(log[0].data.title, "MT Helpdesk test")
  assert.throws(() => request("phoneTest"))
  state.tickets.two = { ...base, id: "two" }
  ctx.pollMobileTicketAlerts()
  ctx.pollMobileTicketAlerts()
  assert.equal(log.length, 2)
  assert.equal(log[1].data.title, "New support ticket")
  assert.equal(
    log[1].android.restricted_package_name,
    "com.mountaintorq.helpdesk",
  )
  assert.doesNotMatch(JSON.stringify(log[1]), /Private|printer|employee|admin/)
  request("phoneRemove")
  state.tickets.three = { ...base, id: "three" }
  ctx.pollMobileTicketAlerts()
  assert.equal(log.length, 2)
})

test("FCM web sends only a data payload with a short TTL; invalid device is removed", () => {
  const { ctx, state, request, log } = sender()
  ctx.PropertiesService.getScriptProperties().setProperty(
    "MT_WEB_PUSH_PUBLIC_KEY",
    "B" + "a".repeat(86),
  )
  ctx.setupMobileTicketAlerts()
  request("phoneRegister", { platform: "web" })
  state.result = 404
  state.tickets.two = { ...base, id: "two" }
  ctx.pollMobileTicketAlerts()
  assert.equal(log[0].webpush.headers.TTL, "300")
  assert.equal(log[0].notification, undefined)
  assert.throws(() => request("phoneTest"))
})

test("web delivery merges local and push, routes only to Helpdesk, clears on sign-out", async () => {
  const handlers = {},
    cache = new Map(),
    shown = [],
    opened = []
  const root = "https://example.test/ticketing/"
  const ctx = vm.createContext({
    URL,
    Response,
    SHELL_VERSION: "one",
    SHELL_FILES: [],
    self: {
      addEventListener: (name, fn) => (handlers[name] = fn),
      registration: {
        scope: root,
        showNotification: async (title, o) =>
          shown.push({
            title,
            ...o,
            close() {
              this.closed = true
            },
          }),
        getNotifications: async () => shown,
      },
      clients: {
        matchAll: async () => [],
        openWindow: async (url) => opened.push(url),
      },
    },
    caches: {
      open: async () => ({
        put: (k, v) => cache.set(k, v),
        match: (k) => cache.get(k)?.clone(),
        delete: (k) => cache.delete(k),
      }),
    },
  })
  vm.runInContext(read("public/sw.js"), ctx)
  const event = async (name, fields) => {
    let task
    handlers[name]({ ...fields, waitUntil: (p) => (task = p) })
    await task
  }
  const local = (action, extra = {}) =>
    event("message", {
      source: { url: root },
      ports: [],
      data: { type: "mt-ticket", binding, action, ...extra },
    })
  const entry = {
    action: "show",
    binding,
    ticketId: "one",
    eventId: "one:123:0",
    title: "New support ticket",
  }
  const push = (values = {}) =>
    event("push", { data: { json: () => ({ data: { ...entry, ...values } }) } })
  await push()
  assert.equal(shown.length, 0)
  await local("bind")
  await Promise.all([local("show", entry), push()])
  assert.equal(shown.length, 1)
  await push({ eventId: "one:124:0", title: "Private details" })
  await push({ eventId: "one:124:0", binding: "c".repeat(32) })
  await push({ ticketId: "../", eventId: "../:123:0" })
  assert.equal(shown.length, 1)
  await event("notificationclick", { notification: shown[0] })
  assert.deepEqual(opened, [root + "?ticket=one"])
  await local("clear")
  await push({ eventId: "one:125:0" })
  await event("notificationclick", { notification: shown[0] })
  assert.equal(shown.length, 1)
  assert.equal(opened.length, 1)
})

test("disabled, temporary password and signed-out devices cannot receive account updates", () => {
  const { ctx, request, state } = sender()
  ctx.setupMobileTicketAlerts()
  state.account = "unknown"
  assert.throws(() => request("phoneRegister"))
  assert.equal(
    ctx.phoneActive_({ ...profiles.admin, mustChangePassword: true }),
    false,
  )
  assert.equal(
    ctx.phoneActive_({ ...profiles.admin, status: "Suspended" }),
    false,
  )
  assert.throws(() => request("phoneRegister", { binding: "../../private" }))
  const rules = JSON.parse(read("database.rules.json")).rules
  assert.equal(rules[".read"], false)
  assert.equal(rules[".write"], false)
  assert.equal(rules.privateTicketAlertsV1, undefined)
})
