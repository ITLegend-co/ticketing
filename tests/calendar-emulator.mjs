import assert from "node:assert/strict"
const base = "http://127.0.0.1:9000",
  ns = "demo-mtmonitor-default-rtdb",
  at = Date.now()
async function account(name) {
  const r = await fetch(
    "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-key",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "calendar-" + name + "-" + at + "@example.test",
        password: "Test-only-123!",
        returnSecureToken: true,
      }),
    },
  )
  const v = await r.json()
  assert.ok(v.idToken)
  return { id: v.localId, token: v.idToken }
}
async function db(method, path, body, token, owner = false) {
  return fetch(
    base +
      "/" +
      path +
      ".json?ns=" +
      ns +
      (token ? "&auth=" + encodeURIComponent(token) : ""),
    {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(owner ? { Authorization: "Bearer owner" } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
  )
}
async function expect(p, status, label) {
  const r = await p
  assert.equal(r.status, status, label + ": " + (await r.text()))
}
const admin = await account("admin"),
  a = await account("a"),
  b = await account("b"),
  employee = await account("employee"),
  management = await account("management"),
  suspended = await account("suspended")
const users = Object.fromEntries(
  [
    [admin, "IT Admin"],
    [a, "IT Technician"],
    [b, "IT Technician"],
    [employee, "Employee"],
    [management, "Management"],
    [suspended, "IT Admin"],
  ].map(([u, role]) => [
    u.id,
    {
      name: "Test",
      role,
      status: u === suspended ? "Suspended" : "Active",
      department: "IT",
    },
  ]),
)
await expect(
  db(
    "PUT",
    "",
    { users, calendarFeed: { googleStatus: "Connected" } },
    null,
    true,
  ),
  200,
  "seed",
)
const event = {
  title: "Visit",
  startAt: at,
  endAt: at + 3600000,
  location: "KP",
  notes: "",
  assigneeId: a.id,
  ticketId: "",
  status: "Planned",
  category: "Site visit",
  createdBy: a.id,
  createdAt: at,
  updatedAt: at,
  source: "Helpdesk",
}
await expect(
  db("PUT", "calendarEvents/one", event, a.token),
  200,
  "staff create own",
)
for (const user of [admin, a, b, management])
  for (const path of ["calendarEvents", "calendarFeed"])
    await expect(
      db("GET", path, undefined, user.token),
      200,
      "IT and management read calendar",
    )
for (const user of [employee, suspended, { token: null }]) {
  for (const path of ["calendarEvents", "calendarFeed", "calendarEvents/one"])
    await expect(db("GET", path, undefined, user.token), 401, "non IT denied")
  await expect(
    db(
      "PUT",
      "calendarEvents/bad",
      { ...event, createdBy: user.id || "" },
      user.token,
    ),
    401,
    "non IT write denied",
  )
}
await expect(db("PATCH", "calendarEvents/one", { title: "Management edit" }, management.token),401,"management cannot edit");
await expect(db("PUT", "calendarFeed", { events: {} }, management.token),401,"management cannot write feed");
await expect(
  db("PATCH", "calendarEvents/one", { title: "Updated" }, a.token),
  200,
  "assignee edits",
)
await expect(
  db("PATCH", "calendarEvents/one", { title: "Wrong" }, b.token),
  401,
  "other technician denied",
)
await expect(
  db("DELETE", "calendarEvents/one", undefined, b.token),
  401,
  "other technician cannot delete",
)
await expect(
  db("PATCH", "calendarEvents/one", { assigneeId: b.id }, a.token),
  401,
  "staff cannot reassign",
)
await expect(
  db("PATCH", "calendarEvents/one", { assigneeId: b.id }, admin.token),
  200,
  "admin reassign",
)
await expect(
  db("PATCH", "calendarEvents/one", { title: "Old assignee" }, a.token),
  401,
  "old assignee loses edit",
)
await expect(
  db("PATCH", "calendarEvents/one", { title: "New assignee" }, b.token),
  200,
  "new assignee edits",
)
for (const patch of [
  { endAt: at - 1 },
  { source: "Google" },
  { createdBy: b.id },
  { extra: "bad" },
  { title: "" },
  { assigneeId: employee.id },
  { ticketId: "missing" },
])
  await expect(
    db("PATCH", "calendarEvents/one", patch, admin.token),
    401,
    "invalid data",
  )
await expect(
  db("PUT", "calendarFeed", { events: {} }, admin.token),
  401,
  "feed is server-only",
)
await expect(
  db("GET", "tickets", undefined, b.token),
  401,
  "calendar grants no ticket access",
)
await expect(
  db("GET", "ticketCoverage", undefined, b.token),
  401,
  "calendar grants no coverage authority",
)
await expect(
  db("GET", "users", undefined, b.token),
  401,
  "calendar grants no full directory access",
)
await expect(
  db("DELETE", "calendarEvents/one", undefined, b.token),
  200,
  "assignee delete",
)
console.log(
  "Calendar emulator passed: role boundaries, assignment ownership, schema checks, immutable feed and unchanged ticket access.",
)

const leaveStart = Date.parse("2026-12-14T00:00:00+08:00")
const leave = {...event,title:"Annual Leave",category:"Annual Leave",location:"",allDay:true,startAt:leaveStart,endAt:leaveStart+86400000}
await expect(db("PUT","calendarEvents/leave",leave,a.token),200,"staff records own leave")
await expect(db("PUT","calendarEvents/adminLeave",{...leave,createdBy:admin.id,assigneeId:b.id},admin.token),200,"admin records staff leave")
await expect(db("PATCH","calendarEvents/leave",{category:"Off Day",title:"Off Day"},admin.token),200,"admin edits staff leave")
await expect(db("PATCH","calendarEvents/leave",{title:"Other"},b.token),401,"another staff cannot edit leave")
await expect(db("PATCH","calendarEvents/leave",{title:"Other"},management.token),401,"management cannot edit leave")
await expect(db("PATCH","calendarEvents/leave",{startAt:leaveStart+3600000},admin.token),401,"all-day leave must start at midnight")
await expect(db("PATCH","calendarEvents/leave",{allDay:false,startAt:leaveStart+3600000},admin.token),200,"partial-day leave")
await expect(db("PUT","calendarEvents/badLeave",{...leave,assigneeId:b.id},a.token),401,"staff cannot record someone else's leave")


await expect(db("PATCH","calendarEvents/leave",{backupId:b.id},a.token),200,"staff choose another IT backup");
await expect(db("PATCH","calendarEvents/leave",{backupId:a.id},a.token),401,"self handover denied");
await expect(db("PATCH","calendarEvents/leave",{backupId:employee.id},a.token),401,"non IT handover denied");
