package com.mountaintorq.helpdesk;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.work.*;
import org.json.JSONObject;
import org.json.JSONArray;
import java.util.Iterator;
import java.util.concurrent.TimeUnit;

/** Local reminders only: no Firebase credentials or private event details are stored. */
public final class CalendarReminderWorker extends Worker {
  private static final String CHANNEL="calendar-reminders", TAG="calendar-reminder", PREF="calendar-schedule";
  public CalendarReminderWorker(@NonNull Context context,@NonNull WorkerParameters parameters){super(context,parameters);}
  private static SharedPreferences prefs(Context c){return c.getSharedPreferences(PREF,Context.MODE_PRIVATE);}
  private static JSONObject object(String raw){try{return new JSONObject(raw);}catch(Exception e){return new JSONObject();}}
  private static String workName(String uid,String id){return TAG+":"+uid+":"+id;}
  @SuppressWarnings("ApplySharedPref")
  public static synchronized void sync(Context context,JSONObject request) throws Exception {
    String uid=request.getString("uid"); JSONArray notices=request.getJSONArray("notices");
    if(uid.length()>128||notices.length()>200||(!uid.isEmpty()&&!uid.matches("[a-zA-Z0-9_-]+")))return;
    SharedPreferences p=prefs(context); String oldUid=p.getString("uid","");JSONObject old=object(p.getString("schedule","{}")), next=new JSONObject();long now=System.currentTimeMillis();
    if(!uid.isEmpty())for(int i=0;i<notices.length();i++){
      JSONObject item=notices.getJSONObject(i);String id=item.getString("id");long at=item.getLong("at"),start=item.getLong("startAt");
      if(id.matches("[a-zA-Z0-9_-]{1,512}")&&at<=start&&at>=now-600000&&start>=now-600000&&start<=now+7L*86400000)next.put(id,start+600000);
    }
    // Commit revocation before work is cancelled or enqueued, so a racing worker cannot post a stale notice.
    if(!p.edit().putString("uid",uid).putString("schedule",next.toString()).commit())return;
    WorkManager wm=WorkManager.getInstance(context);NotificationManager nm=context.getSystemService(NotificationManager.class);
    if(!oldUid.equals(uid))for(android.service.notification.StatusBarNotification n:nm.getActiveNotifications())if(n.getTag()!=null&&n.getTag().startsWith(TAG+":"))nm.cancel(n.getTag(),n.getId());
    Iterator<String> keys=old.keys();while(keys.hasNext()){String id=keys.next();if(!oldUid.equals(uid)||!next.has(id)){wm.cancelUniqueWork(workName(oldUid,id));if(!oldUid.equals(uid)||notices.length()==0)nm.cancel(workName(oldUid,id),1);}}
    JSONObject seen=object(p.getString("seen","{}"));JSONObject retained=new JSONObject();Iterator<String> seenKeys=seen.keys();while(seenKeys.hasNext()){String key=seenKeys.next();long ts=seen.optLong(key);if(ts>now-8L*86400000)retained.put(key,ts);}p.edit().putString("seen",retained.toString()).apply();
    if(uid.isEmpty())return;
    for(int i=0;i<notices.length();i++){
      JSONObject item=notices.getJSONObject(i);String id=item.getString("id");if(!next.has(id)||retained.has(workName(uid,id)))continue;
      long at=item.getLong("at");Data data=new Data.Builder().putString("uid",uid).putString("id",id).putLong("at",at).build();
      OneTimeWorkRequest work=new OneTimeWorkRequest.Builder(CalendarReminderWorker.class).setInputData(data).setInitialDelay(Math.max(0,at-now),TimeUnit.MILLISECONDS).addTag(TAG).build();
      wm.enqueueUniqueWork(workName(uid,id),ExistingWorkPolicy.KEEP,work);
    }
  }
  @NonNull @Override public Result doWork(){synchronized(CalendarReminderWorker.class){
    Context c=getApplicationContext();SharedPreferences p=prefs(c);String uid=getInputData().getString("uid"),id=getInputData().getString("id");long now=System.currentTimeMillis();
    if(uid==null||id==null||!uid.equals(p.getString("uid","")))return Result.success();
    if(object(p.getString("schedule","{}")).optLong(id,0)<now)return Result.success();
    String key=workName(uid,id);JSONObject seen=object(p.getString("seen","{}"));if(seen.has(key))return Result.success();
    if(Build.VERSION.SDK_INT>=33&&c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)return Result.success();
    NotificationManager nm=c.getSystemService(NotificationManager.class);if(!nm.areNotificationsEnabled())return Result.success();
    nm.createNotificationChannel(new NotificationChannel(CHANNEL,"IT calendar reminders",NotificationManager.IMPORTANCE_HIGH));
    Intent open=new Intent(c,MainActivity.class).putExtra("calendar",true).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
    PendingIntent pending=PendingIntent.getActivity(c,1,open,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
    Notification notification=new Notification.Builder(c,CHANNEL).setSmallIcon(R.drawable.ic_helpdesk).setContentTitle("IT calendar reminder").setContentText("An upcoming IT event is due. Open Helpdesk to check your schedule.").setContentIntent(pending).setAutoCancel(true).setVisibility(Notification.VISIBILITY_PRIVATE).build();
    try{nm.notify(key,1,notification);seen.put(key,now);p.edit().putString("seen",seen.toString()).apply();}catch(Exception ignored){}
    return Result.success();
  }}
}
