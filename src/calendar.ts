export type CalendarEvent = {
  id: string
  title: string
  startAt: number
  endAt: number
  location: string
  notes: string
  assigneeId: string
  ticketId: string
  status: string
  category: string
  createdBy: string
  createdAt: number
  source: "Helpdesk" | "Google" | "Leave" | "Ticket"
  backupId?: string
  allDay?: boolean
  calendarKey?: "it" | "eizzat"
}
export const canManageHelpdeskCalendar = (role: string) =>
  role === "IT Admin" || role === "IT Technician"
export const canUseCalendar = (role: string) =>
  canManageHelpdeskCalendar(role) || role === "Management"
export const leaveTypes = ["Annual Leave", "Medical Leave", "Emergency Leave", "Off Day", "Other Leave"] as const
export const isRecordedLeave = (event: Pick<CalendarEvent,"source"> & {category?:string}) =>
  event.source === "Helpdesk" && leaveTypes.some(type => type === event.category)
export const eventCalendarLabel = (event: Pick<CalendarEvent,"source"|"calendarKey"> & {category?:string}) => event.source === "Google" ? (event.calendarKey === "eizzat" ? "Eizzat Calendar" : "IT Calendar") : isRecordedLeave(event) ? "Leave" : event.source
export function leaveTimes(start: string, end: string, allDay: boolean) {
  const startAt = parseCalendarTime(allDay ? start + "T00:00" : start)
  const endAt = parseCalendarTime(allDay ? end + "T00:00" : end) + (allDay ? 86400000 : 0)
  return {startAt, endAt}
}
export const canEditEvent = (role: string, uid: string, event: CalendarEvent) =>
  event.source === "Helpdesk" &&
  (role === "IT Admin" ||
    (role === "IT Technician" && event.assigneeId === uid))
export const malaysiaDate = (at: number) =>
  new Date(at + 8 * 3600000).toISOString().slice(0, 10)
export const malaysiaInput = (at: number) =>
  new Date(at + 8 * 3600000).toISOString().slice(0, 16)
export const parseCalendarTime = (value: string) =>
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)
    ? Date.parse(value + ":00+08:00")
    : NaN
export function overlapsDay(
  event: Pick<CalendarEvent, "startAt" | "endAt">,
  day: string,
) {
  const start = Date.parse(day + "T00:00:00+08:00")
  return event.startAt < start + 86400000 && event.endAt > start
}
export function monthDays(month: string) {
  const first = new Date(month + "-01T00:00:00Z")
  const offset = (first.getUTCDay() + 6) % 7
  return Array.from({ length: 42 }, (_, i) =>
    new Date(first.getTime() + (i - offset) * 86400000)
      .toISOString()
      .slice(0, 10),
  )
}

export function matchesCalendarPerson(
  event: Pick<CalendarEvent, "source" | "calendarKey" | "assigneeId">,
  personId: string,
  person?: { name: string; role: string },
) {
  if (personId === "All") return true
  if (event.source !== "Google") return event.assigneeId === personId
  if (!person) return false
  if (event.calendarKey === "eizzat")
    return person.role === "IT Technician" && /\beizzat\b/i.test(person.name)
  return person.role === "IT Admin"
}

