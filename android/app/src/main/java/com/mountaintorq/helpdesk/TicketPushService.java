package com.mountaintorq.helpdesk;

import androidx.annotation.NonNull;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public final class TicketPushService extends FirebaseMessagingService {
  @Override public void onMessageReceived(@NonNull RemoteMessage message) {
    Map<String,String> data = message.getData();
    if ("show".equals(data.get("action"))) {
      TicketAlerts.show(this,data.get("binding"),data.get("ticketId"),data.get("eventId"),data.get("title"));
    }
  }
}
