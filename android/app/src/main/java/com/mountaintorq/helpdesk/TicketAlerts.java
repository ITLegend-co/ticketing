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
import android.net.Uri;
import android.os.Build;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.messaging.FirebaseMessaging;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.Set;

final class TicketAlerts {
  private static final String TAG="mt-ticket:", CHANNEL="ticket-activity";
  private static final String SENDER="679746711317";
  private static final Set<String> TITLES=new LinkedHashSet<>(Arrays.asList(
    "New support ticket","Ticket assigned to you","New ticket reply","Ticket updated","MT Helpdesk test"));

  private static SharedPreferences prefs(Context c) {
    return c.getSharedPreferences("mt-ticket-delivery",Context.MODE_PRIVATE);
  }

  static void restore(Context c) {
    SharedPreferences p=prefs(c);
    if (p.contains("binding") && p.contains("appId")) {
      try { initialize(c,p.getString("appId",""),p.getString("apiKey","")); }
      catch (RuntimeException ignored) { /* The web client will offer reconnect. */ }
    }
  }

  static boolean allowed(Context c) {
    if (Build.VERSION.SDK_INT>=33 && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED) return false;
    NotificationManager nm=c.getSystemService(NotificationManager.class);
    nm.createNotificationChannel(new NotificationChannel(CHANNEL,"Ticket activity",NotificationManager.IMPORTANCE_HIGH));
    return nm.areNotificationsEnabled() && nm.getNotificationChannel(CHANNEL).getImportance()!=NotificationManager.IMPORTANCE_NONE;
  }

  static boolean bound(Context c,String binding) {
    return binding!=null && binding.matches("[a-f0-9]{32}") && binding.equals(prefs(c).getString("binding",""));
  }

  static synchronized boolean bind(Context c,String binding) {
    if (!allowed(c) || !binding.matches("[a-f0-9]{32}")) return false;
    if (!bound(c,binding)) {
      cancel(c);
      return prefs(c).edit().clear().putString("binding",binding).commit();
    }
    return true;
  }

  private static void cancel(Context c) {
    NotificationManager nm=c.getSystemService(NotificationManager.class);
    for (android.service.notification.StatusBarNotification n:nm.getActiveNotifications()) {
      if (n.getTag()!=null && n.getTag().startsWith(TAG)) nm.cancel(n.getTag(),n.getId());
    }
  }

  static synchronized boolean clear(Context c,String binding) {
    if (!bound(c,binding)) return false;
    boolean cleared=prefs(c).edit().clear().commit();
    cancel(c);
    if (!FirebaseApp.getApps(c).isEmpty()) FirebaseMessaging.getInstance().setAutoInitEnabled(false);
    return cleared;
  }

  private static void initialize(Context c,String appId,String apiKey) {
    if (!appId.matches("1:"+SENDER+":android:[a-fA-F0-9]{8,64}") || !apiKey.matches("AIza[A-Za-z0-9_-]{35}"))
      throw new IllegalArgumentException("Invalid Firebase project settings");
    if (FirebaseApp.getApps(c).isEmpty()) {
      FirebaseOptions options=new FirebaseOptions.Builder().setProjectId("ticketing-a8461")
        .setGcmSenderId(SENDER).setApplicationId(appId).setApiKey(apiKey).build();
      FirebaseApp.initializeApp(c,options);
    }
    if (!appId.equals(FirebaseApp.getInstance().getOptions().getApplicationId()))
      throw new IllegalStateException("Restart after changing the Firebase app");
  }

  // Only public Firebase client settings are persisted. No service-account keys or user passwords.
  static synchronized FirebaseMessaging connect(Context c,String binding,String appId,String apiKey) {
    if (!bound(c,binding) || !allowed(c)) throw new IllegalStateException("Device not enabled");
    initialize(c,appId,apiKey);
    prefs(c).edit().putString("appId",appId).putString("apiKey",apiKey).apply();
    FirebaseMessaging messaging=FirebaseMessaging.getInstance();
    messaging.setAutoInitEnabled(true);
    return messaging;
  }

  static synchronized boolean show(Context c,String binding,String ticket,String event,String title) {
    if (!bound(c,binding) || ticket==null || !ticket.matches("[a-zA-Z0-9_-]{1,120}") ||
        event==null || !event.matches("[a-zA-Z0-9_-]{1,120}:[0-9]{1,16}:[0-9]{1,9}") ||
        !event.startsWith(ticket+":") || !TITLES.contains(title) || !allowed(c)) return false;
    Set<String> seen=new LinkedHashSet<>(Arrays.asList(prefs(c).getString("seen","").split(",")));
    if (seen.contains(event)) return true;
    boolean test="test".equals(ticket);
    Intent intent=new Intent(c,MainActivity.class).setAction("com.mountaintorq.helpdesk.TICKET")
      .setData(Uri.parse("mthelpdesk://ticket/"+ticket))
      .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP)
      .putExtra("ticketBinding",binding);
    if (!test) intent.putExtra("ticket",ticket);
    PendingIntent open=PendingIntent.getActivity(c,0,intent,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
    Notification notification=new Notification.Builder(c,CHANNEL).setSmallIcon(R.drawable.ic_helpdesk)
      .setContentTitle(title).setContentText(test?"Ticket notifications are working.":"Open MT Helpdesk to view the ticket.")
      .setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(open).setAutoCancel(true).build();
    if (Build.VERSION.SDK_INT>=33 && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED) return false;
    try {
      c.getSystemService(NotificationManager.class).notify(TAG+ticket,1,notification);
      seen.add(event);
      while(seen.size()>128) seen.remove(seen.iterator().next());
      prefs(c).edit().putString("seen",String.join(",",seen)).apply();
      return true;
    } catch (RuntimeException e) { return false; }
  }
}
