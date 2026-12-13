import type { CalendarEvent } from './calendar';
export const reminderChoices = [0, 5, 15, 30, 60, 1440] as const;
export type Reminder = { id: string; at: number; startAt: number; title: string; body: string };
export function calendarReminders(events: CalendarEvent[], uid: string, minutes: number, now: number, shared: boolean): Reminder[] {
  if (!uid || !reminderChoices.includes(minutes as typeof reminderChoices[number])) return [];
  return events.filter(e => e.status !== 'Cancelled' && e.status !== 'Completed' && !e.allDay && e.startAt >= now - 600000 && e.startAt <= now + 7 * 86400000 && (e.assigneeId === uid || (shared && e.source === 'Google' && !e.assigneeId)))
    .map(e => ({id: `${e.source}-${e.id}-${e.startAt}-${minutes}`, at: e.startAt - minutes * 60000, startAt: e.startAt, title: e.source === 'Google' ? (e.calendarKey === 'eizzat' ? 'Eizzat Calendar reminder' : 'IT Calendar reminder') : 'Calendar reminder', body: `${e.title} · ${new Date(e.startAt).toLocaleString('en-MY', {timeZone:'Asia/Kuala_Lumpur'})}${e.location ? ' · '+e.location : ''}`}))
    .filter(e => e.at >= now - 600000).sort((a,b)=>a.at-b.at).slice(0,200);
}
