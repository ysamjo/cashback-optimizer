package de.stegmann.cashbackoptimizer;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Handles the notification action buttons "Ignorieren" and the swipe-away delete intent. */
public final class NotificationActionReceiver extends BroadcastReceiver {
    public static final String ACTION_IGNORE = "de.stegmann.cashbackoptimizer.ACTION_IGNORE_NOTIFICATION";
    public static final String ACTION_DISMISS = "de.stegmann.cashbackoptimizer.ACTION_DISMISS_NOTIFICATION";
    public static final String EXTRA_NOTIFICATION_ID = "notification_id";
    public static final String EXTRA_EVENT_ID = "event_id";

    @Override public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (!ACTION_IGNORE.equals(action) && !ACTION_DISMISS.equals(action)) return;

        Context app = context.getApplicationContext();
        int notificationId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, -1);
        if (notificationId >= 0) {
            NotificationManager manager = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) manager.cancel(notificationId);
        }

        String eventId = intent.getStringExtra(EXTRA_EVENT_ID);
        if (eventId != null && !eventId.isEmpty()) {
            WatchStore.markSingleRead(app, eventId);
        }
        MainActivity.pushWatchStateToUiStatic();
    }
}
