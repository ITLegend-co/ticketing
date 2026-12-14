export type TicketCoverage = { adminId: string; adminName: string; backupId: string; backupName: string; startAt: number; endAt: number; enabled: boolean; createdBy: string; createdAt: number; leaveEventId?: string };
export function coverageActive(coverage: TicketCoverage | null | undefined, now = Date.now()) {
  return !!coverage && coverage.enabled && Number.isFinite(coverage.startAt) && Number.isFinite(coverage.endAt) && coverage.startAt <= now && now < coverage.endAt;
}
export function canReviewTicket(role: string, uid: string, ticket: { technicianId: string }, backup = false) {
  return role === 'IT Admin' || (role === 'IT Technician' && backup && (!ticket.technicianId || ticket.technicianId === uid));
}
export function malaysiaTimestamp(value: string) {
  return Date.parse(value + ':00+08:00');
}
export function handoverPatch(tickets: { id: string; technicianId: string; technician: string; status: string; reviewedAt?: number; priority: string }[], target: { id: string; name: string }, actor: { id: string; name: string }, reason: string, newId: () => string) {
  if (!reason.trim() || reason.length > 2000) throw new Error('Enter a handover note (up to 2,000 characters).');
  if (!tickets.length || tickets.length > 50) throw new Error('Select between 1 and 50 tickets.');
  const patch: Record<string, unknown> = {};
  for (const ticket of tickets) {
    if (ticket.status === 'Resolved' || !ticket.reviewedAt || !ticket.technicianId || ticket.technicianId === target.id) throw new Error('Select reviewed, unresolved tickets assigned to a different IT person.');
    const id = newId(), at = { '.sv': 'timestamp' };
    patch[`tickets/${ticket.id}/technicianId`] = target.id;
    patch[`tickets/${ticket.id}/technician`] = target.name;
    patch[`tickets/${ticket.id}/reviewedAt`] = at;
    patch[`tickets/${ticket.id}/reviewedBy`] = actor.id;
    patch[`tickets/${ticket.id}/updatedAt`] = at;
    patch[`tickets/${ticket.id}/updatedBy`] = actor.id;
    patch[`tickets/${ticket.id}/updates/${id}`] = { text: `Ticket handover: ${ticket.technician} → ${target.name}\n${reason.trim()}`, author: actor.name, authorId: actor.id, createdAt: at };
    patch[`ticketHandovers/${id}`] = { ticketId: ticket.id, fromId: ticket.technicianId, toId: target.id, by: actor.id, at, note: reason.trim() };
  }
  return patch;
}

