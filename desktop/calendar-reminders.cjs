// Session-bound schedules: the renderer supplies only reminders readable by the active IT account.
module.exports = function calendarScheduler(deliver) {
  let owner='', rows=new Map(); const seen=new Map(), snoozed=new Map();
  const tick=()=>{const now=Date.now();for(const [key,at] of seen)if(at<now-8*86400000){seen.delete(key);snoozed.delete(key);}for(const [id,row] of rows){const key=owner+':'+id, due=snoozed.get(key)??row.at;if(due>now||seen.has(key)||now>row.startAt+600000)continue;seen.set(key,now);deliver({...row,ticketId:id,owner,kind:'calendar'});}};
  const timer=setInterval(tick,1000);timer.unref?.();
  return {sync(uid, items){owner=uid;rows=new Map(items.map(r=>[r.ticketId,r]));tick();},ids(){return new Set(rows.keys());},clear(){owner='';rows.clear();},snooze(id){if(!rows.has(id))return;const key=owner+':'+id;seen.delete(key);snoozed.set(key,Date.now()+300000);},stop(){clearInterval(timer);}};
};
