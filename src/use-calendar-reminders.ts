import {useEffect, useState} from 'react';
import {onValue, ref} from 'firebase/database';
import {database} from './firebase';
import {calendarReminders, reminderChoices, type Reminder} from './calendar-reminders';
import {canUseCalendar, type CalendarEvent} from './calendar';

declare global { interface Window {
  MTCalendar?: {postMessage: (data:string)=>void};
  mtCalendar?: {sync:(uid:string, notices:Reminder[])=>void; onOpen:(callback:()=>void)=>()=>void};
}}
export function reminderSettings(uid:string) {
  try {const v=JSON.parse(localStorage.getItem(`mt-calendar-reminders-v2:${uid}`)||'{}');return {minutes:reminderChoices.includes(v.minutes)?Number(v.minutes):15, enabled:v.enabled!==false, shared:v.shared!==false};} catch {return {minutes:15,enabled:true,shared:true};}
}
export function saveReminderSettings(uid:string, settings:ReturnType<typeof reminderSettings>) {
  localStorage.setItem(`mt-calendar-reminders-v2:${uid}`,JSON.stringify(settings));window.dispatchEvent(new Event('mt-calendar-settings'));
}
export function useCalendarReminders(uid:string, role:string, active:boolean, ready:boolean) {
  const [notice,setNotice]=useState<Reminder|null>(null);
  useEffect(()=>{if(!ready)return;setNotice(null);
    const allowed=active&&canUseCalendar(role)&&!!uid;
    function sync(rows:Reminder[]) {window.mtCalendar?.sync(allowed?uid:'',rows);window.MTCalendar?.postMessage(JSON.stringify({uid:allowed?uid:'',notices:rows.map(({id,at,startAt})=>({id,at,startAt}))}));}
    if(!allowed){sync([]);return;}
    let local:CalendarEvent[]=[], feed:CalendarEvent[]=[], localReady=false, feedReady=false, alive=true;
    let previous='', googleFreshUntil:Record<string,number>={};
    function refresh(){if(!alive||!localReady||!feedReady)return;const settings=reminderSettings(uid);const now=Date.now();const rows=settings.enabled?calendarReminders([...local,...feed.filter(e=>e.source!=='Google'||now<(googleFreshUntil[e.calendarKey||'it']||0))],uid,settings.minutes,now,settings.shared):[];
      const signature=JSON.stringify(rows);if(signature!==previous){previous=signature;sync(rows);}
      if(window.mtCalendar||window.MTCalendar)return;
      for(const item of rows){if(item.at>now)continue;const key=`mt-calendar-seen:${uid}:${item.id}`;try{if(localStorage.getItem(key))continue;localStorage.setItem(key,String(now));}catch{continue;}setNotice(item);break;}
    }
    const values=(v:Record<string,Omit<CalendarEvent,'id'>>)=>Object.entries(v||{}).map(([id,e])=>({...e,id}));
    const a=onValue(ref(database,'calendarEvents'),s=>{local=values(s.val());localReady=true;refresh();},()=>{local=[];localReady=true;refresh();});
    const b=onValue(ref(database,'calendarFeed'),s=>{const v=s.val()||{};googleFreshUntil={it:v.googleStatus==='Connected'?Number(v.googleSyncedAt)+1200000:0};for(const [key,c] of Object.entries(v.googleCalendars||{}) as [string,{status:string;syncedAt:number}][])googleFreshUntil[key]=c.status==='Connected'?Number(c.syncedAt)+1200000:0;feed=values(v.events);feedReady=true;refresh();},()=>{feed=[];feedReady=true;refresh();});
    const timer=setInterval(refresh,15000);window.addEventListener('mt-calendar-settings',refresh);window.addEventListener('focus',refresh);
    return ()=>{alive=false;a();b();clearInterval(timer);window.removeEventListener('mt-calendar-settings',refresh);window.removeEventListener('focus',refresh);sync([]);};
  },[uid,role,active,ready]);
  return {notice,dismiss:()=>setNotice(null)};
}
