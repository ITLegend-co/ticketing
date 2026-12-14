import assert from "node:assert/strict"
import { displayName } from "../src/display-name.ts"
import { test } from "node:test"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import {
  canUseCalendar,
  leaveTimes,
  eventCalendarLabel,
  isRecordedLeave,
  matchesCalendarPerson,
  canEditEvent,
  parseCalendarTime,
  overlapsDay,
  monthDays,
} from "../src/calendar.ts"
test("Staff and management calendar reads; assigned event edits", () => {
  for (const role of ["Employee", ""])
    assert.equal(canUseCalendar(role), false)
  for (const role of ["IT Admin", "IT Technician", "Management"])
    assert.equal(canUseCalendar(role), true)
  assert.equal(
    canEditEvent("IT Technician", "a", { source: "Helpdesk", assigneeId: "b" }),
    false,
  )
  assert.equal(
    canEditEvent("IT Technician", "a", { source: "Helpdesk", assigneeId: "a" }),
    true,
  )
  assert.equal(canEditEvent("Management", "a", { source: "Helpdesk", assigneeId: "a" }), false)
  assert.equal(canEditEvent("IT Admin", "a", { source: "Google" }), false)
  assert.equal(canEditEvent("IT Admin", "a", { source: "Leave" }), false)
})
test("Malaysia dates and exclusive multi-day end", () => {
  assert.equal(
    parseCalendarTime("2026-12-10T09:00"),
    Date.parse("2026-12-10T01:00:00Z"),
  )
  const event = {
    startAt: parseCalendarTime("2026-12-10T23:00"),
    endAt: parseCalendarTime("2026-12-12T00:00"),
  }
  assert.ok(overlapsDay(event, "2026-12-11"))
  assert.ok(!overlapsDay(event, "2026-12-12"))
  assert.equal(monthDays("2026-12").length, 42)
  assert.equal(monthDays("2026-12")[0], "2026-11-30")
})
const code = readFileSync(
  new URL("../google-apps-script/Calendar.gs", import.meta.url),
  "utf8",
)
function worker(responses, previous = {}, calendarId = "team", eizzatId = "") {
  let written
  const urls = []
  const ctx = vm.createContext({
    DATABASE_URL: "https://database",
    Date,
    Number,
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: (key) => key === "EIZZAT_CALENDAR_ID" ? eizzatId : calendarId }),
    },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
    },
    ownerJson_: (url, options) => {
      urls.push(url)
      if (options) {
        written = JSON.parse(options.payload)
        return null
      }
      if (url.includes("/users.json"))
        return {
          admin: { name: "Admin", role: "IT Admin", status: "Active" },
          employee: { name: "Other", role: "Employee", status: "Active" },
        }
      if (url.includes("/ticketCoverage.json") || url.includes("/calendarEvents.json") || url.includes("/tickets.json")) return {}
      if (url.includes("/calendarFeed.json")) return previous
      const next = responses.shift()
      if (next instanceof Error) throw next
      return next
    },
  })
  vm.runInContext(code, ctx)
  return {
    ctx,
    urls,
    run: () => {
      ctx.syncITCalendar()
      return written
    },
  }
}
const event = (id = "one") => ({
  id,
  summary: "Site visit",
  start: { dateTime: "2026-12-10T09:00:00+08:00" },
  end: { dateTime: "2026-12-10T10:00:00+08:00" },
})
test("complete paginated snapshot, recurrence instances, cancellation and deletion", () => {
  const w = worker(
    [
      { items: [event("series_1")], nextPageToken: "p2" },
      { items: [event("series_2"), { id: "cancelled", status: "cancelled" }] },
    ],
    { events: { "google-deleted": { source: "Google" } } },
  )
  const result = w.run()
  assert.equal(Object.keys(result.events).length, 2)
  assert.ok(result.events["google-series_2"])
  assert.ok(!result.events["google-deleted"])
  assert.ok(w.urls.some((u) => u.includes("pageToken=p2")))
  assert.deepEqual(Object.keys(result.team), ["admin"])
})
test("failed page keeps prior snapshot, never partial results", () => {
  const previous = {
    calendarId: "team",
    events: { old: { source: "Google", title: "Keep" } },
    googleSyncedAt: 123,
  }
  const result = worker(
    [{ items: [event()], nextPageToken: "p2" }, new Error("offline")],
    previous,
  ).run()
  assert.ok(result.events.old)
  assert.ok(!result.events["google-one"])
  assert.equal(result.googleSyncedAt, 123)
  assert.match(result.googleStatus, /failed/)
})
test("calendar change does not retain old calendar data; disconnect removes Google events", () => {
  const previous = {
    calendarId: "personal",
    events: { old: { source: "Google" } },
  }
  assert.deepEqual(
    Object.keys(worker([new Error("fail")], previous).run().events),
    [],
  )
  assert.equal(worker([], previous, "").run().googleStatus, "Not connected")
})
test("all-day dates use Malaysia midnight and an exclusive end", () => {
  const w = worker([])
  const e = w.ctx.calendarEntry_({
    start: { date: "2026-12-10" },
    end: { date: "2026-12-12" },
  })
  assert.equal(e.startAt, Date.parse("2026-12-09T16:00:00Z"))
  assert.equal(e.endAt - e.startAt, 2 * 86400000)
  assert.equal(e.allDay, true)
})

test("two calendars with identical event IDs remain distinct and failures isolated", () => {
  const first=worker([{items:[event()]},{items:[event()]}],{},"team","eizzat").run();
  assert.equal(first.events["google-one"].calendarKey,"it");
  assert.equal(first.events["eizzat-google-one"].calendarKey,"eizzat");
  assert.equal(first.googleCalendars.eizzat.status,"Connected");
  const next=worker([{items:[]},new Error("offline")],first,"team","eizzat").run();
  assert.ok(!next.events["google-one"]);
  assert.ok(next.events["eizzat-google-one"]);
  assert.equal(next.googleCalendars.it.status,"Connected");
  assert.match(next.googleCalendars.eizzat.status,/failed/);
});

test("People filter includes the corresponding Google Calendar and assigned events", () => {
  const entries = [
    { source: "Google", calendarKey: "it", assigneeId: "" },
    { source: "Google", calendarKey: "eizzat", assigneeId: "" },
    { source: "Helpdesk", assigneeId: "admin" },
    { source: "Helpdesk", assigneeId: "tech" },
    { source: "Leave", assigneeId: "tech" },
    { source: "Google", assigneeId: "" },
  ]
  const matches = (id, profile) => entries.map(e => matchesCalendarPerson(e,id,profile))
  assert.deepEqual(matches("All"), [true,true,true,true,true,true])
  assert.deepEqual(matches("admin",{name:"IT Verification",role:"IT Admin"}), [true,false,true,false,false,true])
  assert.deepEqual(matches("tech",{name:"MT Eizzat",role:"IT Technician"}), [false,true,false,true,true,false])
  assert.deepEqual(matches("other",{name:"Other",role:"IT Technician"}), [false,false,false,false,false,false])
})

test("Recorded leave is filterable, editable under existing ownership, and uses inclusive dates", () => {
  const event = {source:"Helpdesk",category:"Annual Leave",assigneeId:"staff"}
  assert.equal(eventCalendarLabel(event),"Leave")
  assert.equal(isRecordedLeave(event),true)
  assert.equal(canEditEvent("IT Admin","admin",event),true)
  assert.equal(canEditEvent("IT Technician","staff",event),true)
  assert.equal(canEditEvent("IT Technician","other",event),false)
  assert.equal(canEditEvent("Management","manager",event),false)
  assert.equal(matchesCalendarPerson(event,"staff"),true)
  assert.equal(matchesCalendarPerson(event,"admin"),false)
  const full = leaveTimes("2026-12-14","2026-12-15",true)
  assert.equal(full.startAt,Date.parse("2026-12-13T16:00Z"))
  assert.equal(full.endAt-full.startAt,2*86400000)
  assert.equal(overlapsDay(full,"2026-12-15"),true)
  assert.equal(overlapsDay(full,"2026-12-16"),false)
  const partial = leaveTimes("2026-12-14T09:00","2026-12-14T12:00",false)
  assert.equal(partial.endAt-partial.startAt,3*3600000)
})

test("Use the admin account display name without changing the role or other users", () => {
  assert.equal(displayName("IT Verification"), "MT Adly")
  assert.equal(displayName("IT Admin"), "MT Adly")
  assert.equal(displayName("MT Adly"), "MT Adly")
  assert.equal(displayName("Eizzat"), "Eizzat")
  assert.equal(canUseCalendar("IT Admin"), true)
  assert.equal(canUseCalendar("MT Adly"), false)
})


test("Automatic handover only during leave, to available active staff, retaining dates and history", () => {
  const ctx=worker([]).ctx
  const profiles={admin:{name:"Admin",status:"Active",role:"IT Admin"},staff:{name:"Eizzat",status:"Active",role:"IT Technician"}}
  const leave={source:"Helpdesk",category:"Annual Leave",status:"Planned",assigneeId:"admin",backupId:"staff",createdBy:"admin",startAt:100,endAt:500}
  const t={technicianId:"admin",technician:"Admin",status:"Pending",reviewedAt:1,priority:"High",scheduledStart:200,deadline:300,updates:{old:{text:"old"}}}
  assert.equal(Object.keys(ctx.calendarHandoverPlan_({a:leave},profiles,99)).length,0)
  assert.equal(ctx.calendarHandoverPlan_({a:leave},profiles,100).admin.id,"a")
  assert.equal(Object.keys(ctx.calendarHandoverPlan_({a:leave},profiles,500)).length,0)
  assert.equal(Object.keys(ctx.calendarHandoverPlan_({a:leave,b:{...leave,assigneeId:"staff",backupId:"admin"}},profiles,200)).length,0)
  const next=ctx.calendarTransferTicket_(t,"a",leave,profiles,200)
  assert.equal(next.technicianId,"staff")
  assert.equal(next.deadline,300)
  assert.equal(next.priority,"High")
  assert.equal(next.updates.old.text,"old")
  assert.ok(next.updates["auto-leave-a"])
  assert.equal(ctx.calendarTransferTicket_({...next,technicianId:"admin"},"a",leave,profiles,201),undefined)
  assert.equal(ctx.calendarTransferTicket_({...t,status:"Resolved"},"a",leave,profiles,200),undefined)
  assert.equal(ctx.calendarTransferTicket_({...t,technicianId:"staff"},"a",leave,profiles,200),undefined)
  assert.equal(ctx.calendarLinkedCoverage_({enabled:true,endAt:400}, "a",leave,profiles,200),undefined)
  const coverage=ctx.calendarLinkedCoverage_(null,"a",leave,profiles,200)
  assert.equal(coverage.leaveEventId,"a")
  assert.equal(coverage.backupId,"staff")
  const entries=ctx.calendarTicketEvents_({"abc1234567":{...next,subject:"Private request"}},profiles,0,1000)
  assert.equal(Object.keys(entries).length,2)
  assert.equal(entries["ticket-abc1234567-deadline"].startAt,300)
  assert.equal(entries["ticket-abc1234567-deadline"].assigneeId,"staff")
  assert.ok(!JSON.stringify(entries).includes("Private request"))
})
