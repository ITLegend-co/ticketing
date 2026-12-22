package com.mountaintorq.helpdesk;

import android.app.Application;

/** Restore the user-enabled configuration before FCM handles a cold-start delivery. */
public final class HelpdeskApplication extends Application {
  @Override public void onCreate() {
    super.onCreate();
    TicketAlerts.restore(this);
  }
}
