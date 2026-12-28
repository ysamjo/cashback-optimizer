package de.stegmann.cashbackoptimizer;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import java.util.List;

public final class ChangeNotifier {
    public static final String CHANNEL_ID = "shop_changes";
    private static final String GROUP_KEY = "de.stegmann.cashbackoptimizer.SHOP_CHANGES";
    private static final int SUMMARY_NOTIFICATION_ID = 9000;
    private static final int TEST_NOTIFICATION_ID = 9001;
    private static final int ACCENT_COLOR = 0xFFC1A262;

    private ChangeNotifier() {}

    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Cashback-Änderungen",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.setDescription("Benachrichtigt bei neuen oder geänderten Cashback-Raten beobachteter Shops.");
        manager.createNotificationChannel(channel);
    }

    public static boolean hasPermission(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
        return context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
            == PackageManager.PERMISSION_GRANTED;
    }

    public static void notifyEvents(Context context, List<ShopChangeDetector.ChangeEvent> events) {
        if (events == null || events.isEmpty() || !hasPermission(context)) return;
        ensureChannel(context);
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        int postedCount = 0;
        for (ShopChangeDetector.ChangeEvent event : events) {
            if (event.items.isEmpty()) continue;
            ShopChangeDetector.ChangeItem first = event.items.get(0);
            String title = event.items.size() == 1
                ? event.shopName + ": " + first.provider + (first.newRate.isEmpty() ? " entfernt" : " " + first.newRate)
                : event.shopName + ": " + event.items.size() + " Änderungen";

            Notification.InboxStyle style = new Notification.InboxStyle().setBigContentTitle(title);
            int maxLines = Math.min(event.items.size(), 6);
            for (int i = 0; i < maxLines; i++) {
                style.addLine(event.items.get(i).formatLine());
            }
            if (event.items.size() > maxLines) {
                style.setSummaryText("+" + (event.items.size() - maxLines) + " weitere Änderungen");
            }

            int notificationId = 10000 + Math.abs(ShopChangeDetector.unifyTag(event.shopName).hashCode() % 50000);
            PendingIntent contentIntent = buildOpenShopIntent(context, event.shopName, notificationId);
            Notification.Builder builder = new Notification.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notify_cashback)
                .setColor(ACCENT_COLOR)
                .setContentTitle(title)
                .setContentText(first.formatLine())
                .setStyle(style)
                .setContentIntent(contentIntent)
                .setAutoCancel(true)
                .setGroup(GROUP_KEY);

            manager.notify(notificationId, builder.build());
            postedCount++;
        }

        if (postedCount > 1) {
            Intent openAlerts = new Intent(context, MainActivity.class);
            openAlerts.setAction(MainActivity.ACTION_OPEN_ALERTS);
            openAlerts.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent summaryIntent = PendingIntent.getActivity(
                context,
                SUMMARY_NOTIFICATION_ID,
                openAlerts,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            Notification summary = new Notification.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notify_cashback)
                .setColor(ACCENT_COLOR)
                .setContentTitle(postedCount + " beobachtete Shops geändert")
                .setContentText("Tippen, um alle Änderungen anzuzeigen")
                .setContentIntent(summaryIntent)
                .setGroup(GROUP_KEY)
                .setGroupSummary(true)
                .setAutoCancel(true)
                .build();
            manager.notify(SUMMARY_NOTIFICATION_ID, summary);
        }
    }

    public static boolean sendTestNotification(Context context) {
        if (!hasPermission(context)) return false;
        ensureChannel(context);
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return false;

        PendingIntent contentIntent = buildOpenShopIntent(context, "Otto", TEST_NOTIFICATION_ID);
        Notification notification = new Notification.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notify_cashback)
            .setColor(ACCENT_COLOR)
            .setContentTitle("Otto: Test-Benachrichtigung")
            .setContentText("↑ TopCashback (Gutscheine): 8% → 9.8%")
            .setContentIntent(contentIntent)
            .setAutoCancel(true)
            .build();
        manager.notify(TEST_NOTIFICATION_ID, notification);
        return true;
    }

    private static PendingIntent buildOpenShopIntent(Context context, String shopName, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.putExtra(MainActivity.EXTRA_OPEN_SHOP, shopName);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }
}
