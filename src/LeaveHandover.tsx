import { displayName } from "./display-name";
import { useEffect, useState, type FormEvent } from 'react';
import { onValue, push, ref } from 'firebase/database';
import { auth, database, firebaseConfig } from './firebase';
import { sendOnline } from './send-online';
import { bounded } from './save-reply';
import { coverageActive, handoverPatch, malaysiaTimestamp, type TicketCoverage } from './leave';
import { wakeTicketNotifications } from './drive';
import './leave.css';
type Person = { id: string; name: string; role: string; status: string };
type Ticket = { id: string; subject: string; technicianId: string; technician: string; status: string; reviewedAt?: number; priority: string };
export default function LeaveHandover({ uid, users, tickets }: { uid: string; users: Person[]; tickets: Ticket[] }) {
  const [rows, setRows] = useState<Record<string, TicketCoverage>>({}), [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const [source, setSource] = useState(uid), [target, setTarget] = useState(''), [selected, setSelected] = useState<string[]>([]);
  const admins = users.filter(p => p.role === 'IT Admin' && p.status === 'Active');
  const people = users.filter(p => ['IT Admin','IT Technician'].includes(p.role) && p.status === 'Active');
  const choices = tickets.filter(t => t.technicianId === source && t.status !== 'Resolved' && !!t.reviewedAt);
  useEffect(() => onValue(ref(database, 'ticketCoverage'), snap => {setRows(snap.val() || {});setError('');}, () => setError('Leave coverage is unavailable. Publish the updated Firebase rules before using this feature.')), []);
  async function write(path: string, payload: object) {
    if (!navigator.onLine) throw new Error('No internet connection. Changes were not queued.');
    const user = auth.currentUser;
    if (!user || user.uid !== uid) throw new Error('Sign in again.');
    const token = await bounded(user.getIdToken());
    if (auth.currentUser?.uid !== uid) throw new Error('Your account changed.');
    await sendOnline(`${firebaseConfig.databaseURL}/${path}.json?auth=${encodeURIComponent(token)}`, payload, navigator.onLine, fetch, 'PATCH');
  }
  async function schedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget, data = new FormData(form);
    setBusy(true); setError(''); setMessage('');
    try {
      const admin = admins.find(p => p.id === data.get('admin')), backup = people.find(p => p.id === data.get('backup') && p.role === 'IT Technician');
      const startAt = malaysiaTimestamp(String(data.get('start'))), endAt = malaysiaTimestamp(String(data.get('end')));
      if (!admin || !backup || !Number.isFinite(startAt) || !Number.isFinite(endAt) || endAt <= startAt || endAt <= Date.now()) throw new Error('Choose an administrator, a backup IT technician and a valid leave period.');
      if (rows[backup.id]?.enabled && rows[backup.id].endAt > Date.now()) throw new Error('This technician already has scheduled coverage. End that coverage before replacing it.');
      await write('ticketCoverage', { [backup.id]: { adminId: admin.id, adminName: admin.name, backupId: backup.id, backupName: backup.name, startAt, endAt, enabled: true, createdBy: uid, createdAt: { '.sv':'timestamp' } } });
      setMessage('Backup coverage scheduled. New unassigned tickets will appear in the backup’s queue during this period.');form.reset();
    } catch(e) {setError(e instanceof Error ? e.message : 'Could not save coverage.');} finally {setBusy(false);}
  }
  async function transfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();const data = new FormData(event.currentTarget);setBusy(true);setError('');setMessage('');
    try {
      const person = people.find(p => p.id === target), actor = admins.find(p => p.id === uid);
      if (!person || !actor) throw new Error('Choose an available IT person.');
      const current = selected.map(id => choices.find(t => t.id === id));
      if (current.some(t => !t)) throw new Error('A selected ticket changed. Review the list and select it again.');
      const patch = handoverPatch(current as Ticket[], person, actor, String(data.get('note')), () => push(ref(database,'ticketHandovers')).key!);
      await write('', patch);
      for (const ticket of current) wakeTicketNotifications(ticket!.id);
      setSelected([]);setMessage('Selected tickets handed over. The handover note and audit record were saved together.');
    } catch(e) {setError(e instanceof Error ? e.message : 'Could not hand over tickets.');} finally {setBusy(false);}
  }
  const displayTime = (n: number) => new Date(n).toLocaleString('en-MY',{timeZone:'Asia/Kuala_Lumpur'});
  return <div className="leave-panels">
    {error && <p className="auth-message error" role="alert">{error}</p>}{message && <p className="auth-message success" role="status">{message}</p>}
    <section className="panel leave-panel"><h2>Leave coverage</h2><p>Manual coverage gives access to new, unassigned tickets. To automatically transfer unresolved tickets, use Apply Leave in Calendar and select a backup. Temporary review access ends automatically.</p>
      <form onSubmit={schedule}><fieldset disabled={busy} className="leave-fields"><label>Administrator on leave<select name="admin" defaultValue={uid} required>{admins.map(p=><option key={p.id} value={p.id}>{displayName(p.name)}</option>)}</select></label><label>Backup IT technician<select name="backup" required defaultValue=""><option value="" disabled>Choose backup</option>{people.filter(p=>p.role==='IT Technician').map(p=><option key={p.id} value={p.id}>{displayName(p.name)}</option>)}</select></label><label>Starts (Malaysia time)<input name="start" type="datetime-local" required/></label><label>Ends (Malaysia time)<input name="end" type="datetime-local" required/></label><button className="primary-btn">Schedule coverage</button></fieldset></form>
      <ul className="coverage-list">{Object.entries(rows).map(([id,row])=><li key={id}><strong>{displayName(row.adminName)} · Backup: {displayName(row.backupName)}</strong><p>{row.leaveEventId ? "Calendar leave · " : ""}{displayTime(row.startAt)} – {displayTime(row.endAt)} · {!row.enabled ? 'Ended' : coverageActive(row) ? 'Active' : row.endAt<=Date.now() ? 'Expired' : 'Scheduled'}</p>{row.enabled && row.endAt>Date.now() && !row.leaveEventId && <button className="secondary-btn" disabled={busy} onClick={async()=>{setBusy(true);try{await write(`ticketCoverage/${id}`,{enabled:false});setMessage('Coverage ended. Assigned tickets remain with their IT person.');}catch(e){setError(String(e));}finally{setBusy(false);}}}>End coverage</button>}</li>)}</ul>
    </section>
    <section className="panel leave-panel"><h2>Hand over selected tickets</h2><p>Transfers take effect immediately. Include what is pending and what the receiving IT person should do next. Up to 50 tickets per handover.</p>
      <form onSubmit={transfer}><fieldset disabled={busy} className="leave-fields"><label>Currently assigned to<select value={source} onChange={e=>{setSource(e.target.value);setSelected([]);}}>{people.map(p=><option key={p.id} value={p.id}>{displayName(p.name)}</option>)}</select></label><label>Hand over to<select required value={target} onChange={e=>setTarget(e.target.value)}><option value="" disabled>Choose IT person</option>{people.filter(p=>p.id!==source).map(p=><option key={p.id} value={p.id}>{displayName(p.name)}</option>)}</select></label>
      <div className="handover-tickets">{choices.length ? choices.map(t=><label key={t.id}><input type="checkbox" checked={selected.includes(t.id)} onChange={e=>setSelected(ids=>e.target.checked?[...ids,t.id]:ids.filter(id=>id!==t.id))}/><span>#{t.id.slice(-7)} · {t.subject} · {t.status}</span></label>):<p>No reviewed, unresolved tickets for this person.</p>}</div><label className="leave-wide">Handover note<textarea name="note" required maxLength={2000} placeholder="What has been done, what is pending, and the next action"/></label><button className="primary-btn" disabled={!selected.length || !target}>Hand over {selected.length} ticket(s)</button></fieldset></form>
    </section>
  </div>;
}

