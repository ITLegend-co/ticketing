import {reminderSettings, saveReminderSettings} from "./use-calendar-reminders";
import { useEffect, useRef, useState, type FormEvent } from "react"
import { onValue, push, ref } from "firebase/database"
import { auth, database, firebaseConfig } from "./firebase"
import { sendOnline } from "./send-online"
import { bounded } from "./save-reply"
import {
  canUseCalendar,
  canManageHelpdeskCalendar,
  eventCalendarLabel,
  leaveTypes,
  isRecordedLeave,
  leaveTimes,
  matchesCalendarPerson,
  canEditEvent,
  malaysiaDate,
  malaysiaInput,
  parseCalendarTime,
  monthDays,
  overlapsDay,
  type CalendarEvent,
} from "./calendar"
import { displayName } from "./display-name"
import "./calendar.css"
type Person = { id: string; name: string; role: string; status: string }
type Ticket = { id: string; subject: string }
type Feed = {
  events?: Record<string, Omit<CalendarEvent, "id">>
  team?: Record<string, { name: string; role?: string }>
  syncedAt?: number
  googleStatus?: string
  googleSyncedAt?: number
  googleCalendars?: Record<string,{status:string; syncedAt:number}>
  windowStart?: number
  windowEnd?: number
}
const coverageTitle = (event: CalendarEvent) => event.source === "Leave" ? event.title.replace(/^(.+) — leave coverage$/, (_, name) => `${displayName(name)} — leave coverage`) : event.title
const coverageNotes = (event: CalendarEvent) => event.source === "Leave" ? event.notes.replace(/^Backup: (.+)$/, (_, name) => `Backup: ${displayName(name)}`) : event.notes
const time = (at: number) =>
  new Date(at).toLocaleString("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    dateStyle: "medium",
    timeStyle: "short",
  })
export default function ITCalendar({
  uid,
  name,
  role,
  users,
  tickets,
  openTicket,
}: {
  uid: string
  name: string
  role: string
  users: Person[]
  tickets: Ticket[]
  openTicket: (id: string) => void
}) {
  const [reminders,setReminders] = useState(()=>reminderSettings(uid))
  function changeReminders(next:typeof reminders) { setReminders(next); saveReminderSettings(uid,next) }
  const draftId = useRef("")
  const [events, setEvents] = useState<CalendarEvent[]>([]),
    [feed, setFeed] = useState<Feed>({}),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false)
  const [month, setMonth] = useState(malaysiaDate(Date.now()).slice(0, 7)),
    [day, setDay] = useState(malaysiaDate(Date.now())),
    [filter, setFilter] = useState("All"),
    [person, setPerson] = useState("All")
  const [leaveMode, setLeaveMode] = useState(false)
  const [allDayLeave, setAllDayLeave] = useState(true)
  const [editing, setEditing] = useState<CalendarEvent | null>(null),
    [creating, setCreating] = useState(false),
    [selected, setSelected] = useState<CalendarEvent | null>(null),
    [loaded, setLoaded] = useState(false)
  useEffect(() => {
    if (!canUseCalendar(role)) return
    const a = onValue(
      ref(database, "calendarEvents"),
      (snap) => {
        setEvents(
          Object.entries(snap.val() || {}).map(([id, value]) => ({
            ...value as Omit<CalendarEvent, "id">,
            id,
          })),
        )
        setLoaded(true)
      },
      () => {
        setEvents([])
        setError(
          "Calendar access is unavailable. Ask IT Admin to check the calendar database rules.",
        )
      },
    )
    const b = onValue(
      ref(database, "calendarFeed"),
      (snap) => setFeed(snap.val() || {}),
      () => {
        setFeed({})
        setError(
          "The shared calendar feed is unavailable. Ask IT Admin to check access.",
        )
      },
    )
    return () => {
      a()
      b()
    }
  }, [uid, role])
  if (!canUseCalendar(role)) return null
  const team = Object.fromEntries([
    ...(canManageHelpdeskCalendar(role) ? [[uid, {name,role}] as const] : []),
    ...Object.entries(feed.team || {}),
    ...users
      .filter((p) => p.status === "Active" && canManageHelpdeskCalendar(p.role))
      .map((p) => [p.id, { name: p.name,role:p.role }] as const),
  ])
  const selectedProfile = users.find(p => p.id === person) || (person === uid ? {name, role} : undefined)
    || (team[person] ? {name:team[person].name, role:team[person].role || (displayName(team[person].name) === "MT Adly" ? "IT Admin" : "IT Technician")} : undefined)
  const all = [
    ...events,
    ...Object.entries(feed.events || {}).map(([id, v]) => ({ ...v, id })),
  ]
  const visible = all
    .filter(
      (e) =>
        (filter === "All" || eventCalendarLabel(e) === filter) &&
        matchesCalendarPerson(e, person, selectedProfile),
    )
    .sort((a, b) => a.startAt - b.startAt)
  const agenda = visible.filter((e) => overlapsDay(e, day))
  async function write(id: string, payload: object | null) {
    if (!navigator.onLine) throw Error("Go online to save calendar changes.")
    const account = auth.currentUser
    if (!account || account.uid !== uid) throw Error("Sign in again.")
    const token = await bounded(account.getIdToken())
    if (auth.currentUser?.uid !== uid) throw Error("Your account changed.")
    await sendOnline(
      `${firebaseConfig.databaseURL}/calendarEvents.json?auth=${encodeURIComponent(token)}`,
      { [id]: payload },
      navigator.onLine,
      fetch,
      "PATCH",
    )
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError("")
    setBusy(true)
    try {
      const data = new FormData(e.currentTarget),
        {startAt, endAt} = leaveTimes(String(data.get("start")), String(data.get("end")), leaveMode && allDayLeave)
      if (
        !Number.isFinite(startAt) ||
        !Number.isFinite(endAt) ||
        endAt <= startAt
      )
        throw Error("End time must be after start time.")
      const category = String(data.get("category"))
      const assigneeId = role === "IT Admin" ? String(data.get("assignee")) : uid
      const backupId = leaveMode ? String(data.get("backup") || "") : ""
      if (backupId && (backupId === assigneeId || !team[backupId])) throw Error("Choose a different active IT person for handover.")
      const title = leaveMode ? category : String(data.get("title")).trim()
      if (!title) throw Error("Enter an event title.")
      const id =
        editing?.id ||
        (draftId.current ||= push(ref(database, "calendarEvents")).key!)
      await write(id, {
        title,
        startAt,
        endAt,
        location: leaveMode ? "" : String(data.get("location") || ""),
        notes: String(data.get("notes") || ""),
        assigneeId,
        ticketId: leaveMode ? "" : String(data.get("ticket") || ""),
        status: leaveMode ? "Planned" : String(data.get("status")),
        category,
        ...(leaveMode ? {allDay: allDayLeave, ...(backupId ? {backupId} : {})} : {}),
        createdBy: editing?.createdBy || uid,
        createdAt: editing?.createdAt || Date.now(),
        updatedAt: Date.now(),
        source: "Helpdesk",
      })
      if (leaveMode) {
        setFilter("Leave")
        setPerson(assigneeId)
        setDay(malaysiaDate(startAt))
        setMonth(malaysiaDate(startAt).slice(0, 7))
      }
      setCreating(false)
      setEditing(null)
      setSelected(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save event.")
    } finally {
      setBusy(false)
    }
  }
  function move(n: number) {
    const d = new Date(month + "-01T00:00:00Z")
    d.setUTCMonth(d.getUTCMonth() + n)
    const m = d.toISOString().slice(0, 7)
    setMonth(m)
    setDay(m + "-01")
  }
  const stale = !!feed.syncedAt && Date.now() - feed.syncedAt > 20 * 60000
  return (
    <div className="it-calendar">
      {error && (
        <p role="alert" className="auth-message error">
          {error}
        </p>
      )}
      <section className="panel calendar-toolbar">
        <div>
          <h2>IT team calendars</h2>
          <p>All times are Malaysia time (UTC+8).</p>
          <p>
            {feed.syncedAt
              ? `Team feed updated ${time(feed.syncedAt)}${
                  stale ? " — updates may be delayed" : ""
                }`
              : "Google sync and shared leave feed are awaiting setup."}
          </p>
          <p>
            IT Calendar: {feed.googleCalendars?.it?.status || feed.googleStatus || "Not connected"}
            {feed.googleSyncedAt
              ? ` · Last success ${time(feed.googleSyncedAt)}`
              : ""}
          </p>
          <p>Eizzat Calendar: {feed.googleCalendars?.eizzat?.status || "Not connected"}{feed.googleCalendars?.eizzat?.syncedAt ? ` · Last success ${time(feed.googleCalendars.eizzat.syncedAt)}` : ""}</p>
          {feed.windowStart && feed.windowEnd && (
            <p>
              Google window: {malaysiaDate(feed.windowStart)} to{" "}
              {malaysiaDate(feed.windowEnd - 1)}
            </p>
          )}
        </div>
        {canManageHelpdeskCalendar(role) && <div className="calendar-toolbar-actions"><button
          className="primary-btn"
          onClick={() => {
            draftId.current = ""
            setEditing(null)
            setLeaveMode(false)
            setCreating(true)
          }}
        >
          Add Helpdesk event
        </button><button className="secondary-btn" onClick={() => {
          draftId.current = ""
          setEditing(null)
          setLeaveMode(true)
          setAllDayLeave(true)
          setCreating(true)
          setError("")
        }}>Apply Leave</button></div>}
      </section>
      <section className="panel calendar-toolbar">
        <div><h3>Reminders on this device</h3><label><input type="checkbox" checked={reminders.enabled} onChange={e=>changeReminders({...reminders,enabled:e.target.checked})}/> Calendar reminders</label><p><label>Notify <select value={reminders.minutes} onChange={e=>changeReminders({...reminders,minutes:Number(e.target.value)})}>{[0,5,15,30,60,1440].map(n=><option key={n} value={n}>{n===0?'At start':n===1440?'1 day before':`${n} minutes before`}</option>)}</select></label></p><label><input type="checkbox" checked={reminders.shared} onChange={e=>changeReminders({...reminders,shared:e.target.checked})}/> Include IT Calendar and Eizzat Calendar reminders</label><p>Timed events only. Keep the app synced. Android schedules local notifications; background changes require reopening the app. Browser/iPhone reminders require the app open.</p></div>
      </section>
      <section className="panel calendar-body">
        <div className="calendar-controls">
          <button
            className="secondary-btn"
            aria-label="Previous month"
            onClick={() => move(-1)}
          >
            ‹
          </button>
          <input
            aria-label="Month"
            type="month"
            value={month}
            onChange={(e) => {
              if (e.target.value) {
                setMonth(e.target.value)
                setDay(e.target.value + "-01")
              }
            }}
          />
          <button
            className="secondary-btn"
            aria-label="Next month"
            onClick={() => move(1)}
          >
            ›
          </button>
          <button
            className="secondary-btn"
            onClick={() => {
              const d = malaysiaDate(Date.now())
              setMonth(d.slice(0, 7))
              setDay(d)
            }}
          >
            Today
          </button>
          <select
            aria-label="Event source"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            {["All", "IT Calendar", "Eizzat Calendar", "Helpdesk", "Leave", "Ticket"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <select
            aria-label="Assigned person"
            value={person}
            onChange={(e) => { setPerson(e.target.value); setFilter("All") }}
          >
            <option value="All">All people</option>
            {Object.entries(team).map(([id, p]) => (
              <option key={id} value={id}>
                {displayName(p.name)}
              </option>
            ))}
          </select>
        </div>
        <div className="calendar-grid">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
            <strong className="calendar-weekday" key={d}>
              {d}
            </strong>
          ))}
          {monthDays(month).map((d) => {
            const matches = visible.filter((e) => overlapsDay(e, d))
            return (
              <button
                key={d}
                className={`calendar-day ${d === day ? "chosen" : ""} ${
                  d.slice(0, 7) !== month ? "muted" : ""
                }`}
                aria-label={`${d}, ${matches.length} events`}
                aria-pressed={d === day}
                onClick={() => setDay(d)}
              >
                <b>{Number(d.slice(-2))}</b>
                {matches.slice(0, 2).map((e) => (
                  <span
                    className={`calendar-chip source-${isRecordedLeave(e) ? "Leave" : e.source}${e.calendarKey === "eizzat" ? " eizzat-calendar" : ""}`}
                    key={e.id}
                  >
                    {e.source === "Google" ? `${eventCalendarLabel(e)} · ` : isRecordedLeave(e) ? `${displayName(team[e.assigneeId]?.name || "IT team member")} · ` : ""}{coverageTitle(e)}
                  </span>
                ))}
                {matches.length > 2 && (
                  <small>+{matches.length - 2} more</small>
                )}
              </button>
            )
          })}
        </div>
        <h3 className="calendar-agenda-title">Schedule · {day}</h3>
        {!loaded ? (
          <p>Loading calendar…</p>
        ) : !agenda.length ? (
          <p>No events on this day.</p>
        ) : (
          agenda.map((e) => (
            <button
              className="calendar-event"
              key={e.id}
              onClick={() => setSelected(e)}
            >
              <span className={`calendar-chip source-${isRecordedLeave(e) ? "Leave" : e.source}${e.calendarKey === "eizzat" ? " eizzat-calendar" : ""}`}>
                {eventCalendarLabel(e)}
              </span>
              <strong>{coverageTitle(e)}</strong>
              <span>
                {e.allDay ? "All day" : `${time(e.startAt)} – ${time(e.endAt)}`}{" "}
                · {isRecordedLeave(e) ? "Recorded" : e.status}
              </span>
              <span>
                {e.location}
                {e.assigneeId
                  ? ` · ${displayName(team[e.assigneeId]?.name || "IT team member")}`
                  : ""}
              </span>
            </button>
          ))
        )}
      </section>
      {selected && !creating && (
        <div
          className="modal-layer"
          role="dialog"
          aria-modal="true"
          aria-label="Calendar event"
        >
          <section className="panel calendar-dialog">
            <h2>{coverageTitle(selected)}</h2>
            <p>
              {eventCalendarLabel(selected)} · {isRecordedLeave(selected) ? "Recorded" : selected.status} · {selected.category}
            </p>
            <p>
              {selected.allDay ? "All day · " : ""}
              {selected.allDay ? `${malaysiaDate(selected.startAt)} – ${malaysiaDate(selected.endAt - 1)}` : `${time(selected.startAt)} – ${time(selected.endAt)}`}
            </p>
            {isRecordedLeave(selected) && <><p>On leave: {displayName(team[selected.assigneeId]?.name || "IT team member")}</p><p>Handover: {selected.backupId ? displayName(team[selected.backupId]?.name || "IT team member") : "Not scheduled"}</p></>}
            <p>{selected.location}</p>
            <p className="calendar-notes">{coverageNotes(selected)}</p>
            {selected.ticketId &&
              (tickets.some((t) => t.id === selected.ticketId) ? (
                <button
                  className="secondary-btn"
                  onClick={() => openTicket(selected.ticketId)}
                >
                  Open linked ticket
                </button>
              ) : (
                <p>
                  Linked ticket: {selected.ticketId} (not available to this
                  account).
                </p>
              ))}
            {selected.source === "Google" && (
              <p>Read-only in Helpdesk. {selected.calendarKey === "eizzat" ? "Eizzat manages this calendar in Google Calendar." : "IT Admin manages this calendar in Google Calendar."}</p>
            )}
            {selected.source === "Leave" && (
              <p>
                Managed through Leave &amp; Handover. Feed updates approximately
                every 5 minutes.
              </p>
            )}
            <div className="calendar-actions">
              {canEditEvent(role, uid, selected) && (
                <>
                  <button
                    className="primary-btn"
                    onClick={() => {
                      setEditing(selected)
                      setLeaveMode(isRecordedLeave(selected))
                      setAllDayLeave(!!selected.allDay)
                      setCreating(true)
                    }}
                  >
                    {isRecordedLeave(selected) ? "Edit leave" : "Edit event"}
                  </button>
                  <button
                    className="secondary-btn"
                    disabled={busy}
                    onClick={async () => {
                      if (!window.confirm("Delete this Helpdesk event?")) return
                      setBusy(true)
                      try {
                        await write(selected.id, null)
                        setSelected(null)
                      } catch (e) {
                        setError(String(e))
                      } finally {
                        setBusy(false)
                      }
                    }}
                  >
                    Delete
                  </button>
                </>
              )}
              <button
                className="secondary-btn"
                onClick={() => setSelected(null)}
              >
                Close
              </button>
            </div>
          </section>
        </div>
      )}
      {creating && (
        <div
          className="modal-layer"
          role="dialog"
          aria-modal="true"
          aria-label={leaveMode ? (editing ? "Edit leave" : "Apply leave") : editing ? "Edit event" : "Add event"}
        >
          <form className="panel calendar-dialog" onSubmit={save}>
            <h2>{leaveMode ? (editing ? "Edit leave" : "Apply leave") : editing ? "Edit event" : "Add event"}</h2>
            {error && (
              <p role="alert" className="auth-message error">
                {error}
              </p>
            )}
            <p>{leaveMode ? "Recorded immediately for IT scheduling only; official HR approval is separate. Choose a backup to hand over unresolved tickets at the start of leave (within about five minutes); they stay with the backup. Visible to IT staff and Management." : "Visible to IT staff and Management. This event is saved in Helpdesk only."}</p>
            <fieldset disabled={busy} className="calendar-form">
              {!leaveMode && <label>
                Title
                <input
                  name="title"
                  required
                  maxLength={160}
                  defaultValue={editing?.title}
                />
              </label>}
              <label>
                {leaveMode ? "Leave type" : "Category"}
                <select
                  name="category"
                  defaultValue={editing?.category || (leaveMode ? leaveTypes[0] : "IT task")}
                >
                  {(leaveMode ? leaveTypes : ["IT task", "Site visit", "Ticket appointment"]).map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              {leaveMode && <label>Duration<select value={allDayLeave ? "full" : "partial"} onChange={e => setAllDayLeave(e.target.value === "full")}><option value="full">Full day(s)</option><option value="partial">Partial day</option></select></label>}
              <label>
                Starts (Malaysia time)
                <input
                  type={leaveMode && allDayLeave ? "date" : "datetime-local"}
                  key={leaveMode && allDayLeave ? "date" : "time"}
                  name="start"
                  required
                  defaultValue={
                    leaveMode && allDayLeave ? (editing ? malaysiaDate(editing.startAt) : day) : editing ? malaysiaInput(editing.startAt) : day + "T09:00"
                  }
                />
              </label>
              <label>
                {leaveMode && allDayLeave ? "Last day of leave (inclusive)" : "Ends (Malaysia time)"}
                <input
                  type={leaveMode && allDayLeave ? "date" : "datetime-local"}
                  key={leaveMode && allDayLeave ? "date" : "time"}
                  name="end"
                  required
                  defaultValue={
                    leaveMode && allDayLeave ? (editing ? malaysiaDate(editing.endAt - 1) : day) : editing ? malaysiaInput(editing.endAt) : day + "T10:00"
                  }
                />
              </label>
              <label>
                {leaveMode ? "Person on leave" : "Assigned to"}
                <select
                  name="assignee"
                  defaultValue={editing?.assigneeId || uid}
                  disabled={role !== "IT Admin"}
                >
                  {Object.entries(team).map(([id, p]) => (
                    <option key={id} value={id}>
                      {displayName(p.name)}
                    </option>
                  ))}
                </select>
              </label>
              {leaveMode && <label>Hand over tickets to<select name="backup" defaultValue={editing?.backupId || ""}><option value="">No automatic handover</option>{Object.entries(team).map(([id,p]) => <option key={id} value={id}>{displayName(p.name)}</option>)}</select></label>}
              {!leaveMode && <>
              <label>
                Status
                <select
                  name="status"
                  defaultValue={editing?.status || "Planned"}
                >
                  {["Planned", "In Progress", "Completed", "Cancelled"].map(
                    (v) => (
                      <option key={v}>{v}</option>
                    ),
                  )}
                </select>
              </label>
              <label>
                Location
                <input
                  name="location"
                  maxLength={160}
                  defaultValue={editing?.location}
                />
              </label>
              <label>
                Linked ticket (optional)
                <select name="ticket" defaultValue={editing?.ticketId || ""}>
                  <option value="">No linked ticket</option>
                  {editing?.ticketId &&
                    !tickets.some((t) => t.id === editing.ticketId) && (
                      <option value={editing.ticketId}>
                        {editing.ticketId}
                      </option>
                    )}
                  {tickets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.subject} · {t.id.slice(-7)}
                    </option>
                  ))}
                </select>
              </label>
              </>}
              <label>
                {leaveMode ? "Notes (optional; avoid private medical details)" : "Notes"}
                <textarea
                  name="notes"
                  maxLength={2000}
                  defaultValue={editing?.notes}
                />
              </label>
              <div className="calendar-actions">
                <button className="primary-btn" type="submit">
                  {busy ? "Saving…" : leaveMode ? "Save leave" : "Save event"}
                </button>
                <button
                  className="secondary-btn"
                  type="button"
                  onClick={() => {
                    setCreating(false)
                    setEditing(null)
                  }}
                >
                  Cancel
                </button>
              </div>
            </fieldset>
          </form>
        </div>
      )}
    </div>
  )
}

