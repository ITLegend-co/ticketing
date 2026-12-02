import { useEffect, useState } from 'react';
import { onValue, ref } from 'firebase/database';
import { database } from './firebase';
import { coverageActive, type TicketCoverage } from './leave';
export function useTicketCoverage(uid: string, role: string, active: boolean) {
  const [coverage, setCoverage] = useState<TicketCoverage | null>(null), [now, setNow] = useState(Date.now());
  useEffect(() => {
    setCoverage(null);
    if (!uid || role !== 'IT Technician' || !active) return;
    let offset = 0;
    const clock = onValue(ref(database, '.info/serverTimeOffset'), snap => { offset = Number(snap.val()) || 0; setNow(Date.now()+offset); });
    const timer = setInterval(() => setNow(Date.now()+offset), 1000);
    const stop = onValue(ref(database, `ticketCoverage/${uid}`), snap => setCoverage(snap.val()), () => setCoverage(null));
    return () => { clearInterval(timer); clock(); stop(); };
  }, [uid, role, active]);
  return { coverage, backup: active && role === 'IT Technician' && coverage?.backupId === uid && coverageActive(coverage, now) };
}
