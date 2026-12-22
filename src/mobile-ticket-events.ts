import { desktopChanges, type DesktopTicket } from "./desktop-notifications.ts"

export type PhoneTicket = DesktopTicket & { updatedAt: number }
export type TicketAlert = { ticketId: string; eventId: string; title: string }
export function phoneChanges(
  previous: PhoneTicket[] | null,
  tickets: PhoneTicket[],
  uid: string,
  role: string,
): TicketAlert[] {
  const current = new Map(tickets.map((t) => [t.id, t]))
  return desktopChanges(previous, tickets, uid, role).flatMap(
    ({ ticketId, title }) => {
      const t = current.get(ticketId)
      if (!t || !/^[a-zA-Z0-9_-]{1,120}$/.test(ticketId)) return []
      // Requester replies can add a note without changing updatedAt. Match the server's event ID.
      const eventId = [
        ticketId,
        Number(t.updatedAt) || 0,
        Object.keys(t.updates || {}).length,
      ].join(":")
      return [{ ticketId, eventId, title }]
    },
  )
}
