package de.stegmann.cashbackoptimizer;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;

import java.util.List;

public final class ChangeNotifier {
    public static final String CHANNEL_ID = "shop_changes";
    public static final String CHANNEL_ID_HIGH = "shop_changes_high";
    private static final String GROUP_KEY = "de.stegmann.cashbackoptimizer.SHOP_CHANGES";
    private static final int SUMMARY_NOTIFICATION_ID = 9000;
    private static final int TEST_NOTIFICATION_ID = 9001;
    private static final int ACCENT_COLOR = 0xFFC1A262;
    private static final long[] VIBRATE_PATTERN = {0, 200, 100, 200};

    private ChangeNotifier() {}

    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        NotificationChannel defaultChannel = new NotificationChannel(
            CHANNEL_ID,
            "Cashback-Änderungen",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        defaultChannel.setDescription("Benachrichtigt bei neuen oder geänderten Cashback-Raten beobachteter Shops.");
        defaultChannel.enableVibration(true);
        defaultChannel.setVibrationPattern(VIBRATE_PATTERN);
        defaultChannel.enableLights(true);
        defaultChannel.setLightColor(ACCENT_COLOR);
        defaultChannel.setSound(
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build()
        );
        manager.createNotificationChannel(defaultChannel);

        NotificationChannel highChannel = new NotificationChannel(
            CHANNEL_ID_HIGH,
            "Wichtige Änderungen",
            NotificationManager.IMPORTANCE_HIGH
        );
        highChannel.setDescription("Benachrichtigt sofort bei höheren Cashback-Raten oder neuen Anbietern.");
        highChannel.enableVibration(true);
        highChannel.setVibrationPattern(VIBRATE_PATTERN);
        highChannel.enableLights(true);
        highChannel.setLightColor(ACCENT_COLOR);
        highChannel.setSound(
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build()
        );
        manager.createNotificationChannel(highChannel);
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
        int highPriorityCount = 0;
        for (ShopChangeDetector.ChangeEvent event : events) {
            if (event.items.isEmpty()) continue;
            ShopChangeDetector.ChangeItem first = event.items.get(0);
            boolean isImprovement = isImprovement(first);
            String title = event.items.size() == 1
                ? event.shopName + ": " + first.provider + (first.newRate.isEmpty() ? " entfernt" : " " + first.newRate)
                : event.shopName + ": " + event.items.size() + " Änderungen";

            Notification.BigTextStyle style = new Notification.BigTextStyle()
                .setBigContentTitle(title);
            int maxLines = Math.min(event.items.size(), 6);
            StringBuilder bigText = new StringBuilder(title);
            for (int i = 0; i < maxLines; i++) {
                style.addLine(event.items.get(i).formatLine());
                bigText.append("\n").append(event.items.get(i).formatLine());
            }
            if (event.items.size() > maxLines) {
                style.setSummaryText("+" + (event.items.size() - maxLines) + " weitere Änderungen");
                bigText.append("\n+").append(event.items.size() - maxLines).append(" weitere Änderungen");
            }
            style.bigText(bigText.toString());

            int notificationId = 10000 + Math.abs(ShopChangeDetector.unifyTag(event.shopName).hashCode() % 50000);
            PendingIntent contentIntent = buildOpenShopIntent(context, event.shopName, notificationId);
            PendingIntent dismissIntent = buildDismissIntent(context, notificationId, event.id);
            PendingIntent ignoreIntent = buildIgnoreIntent(context, notificationId, event.id);

            Notification.Builder builder = new Notification.Builder(context, isImprovement ? CHANNEL_ID_HIGH : CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notify_cashback)
                .setColor(ACCENT_COLOR)
                .setContentTitle(title)
                .setContentText(first.formatLine())
                .setStyle(style)
                .setContentIntent(contentIntent)
                .setDeleteIntent(dismissIntent)
                .setAutoCancel(true)
                .setWhen(System.currentTimeMillis())
                .setVibrate(VIBRATE_PATTERN)
                .setGroup(GROUP_KEY)
                .setOnlyAlertOnce(true)
                .setPeople(new Person[] {
                    new Person.Builder().setName(event.shopName).setImportant(true).build()
                });

            Intent openAlerts = new Intent(context, MainActivity.class);
            openAlerts.setAction(MainActivity.ACTION_OPEN_ALERTS);
            openAlerts.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent showAlertsIntent = PendingIntent.getActivity(
                context,
                50000 + notificationId,
                openAlerts,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            builder.addAction(R.drawable.ic_notify_cashback, "Öffnen", contentIntent);
            builder.addAction(R.drawable.ic_notify_cashback, "Alle anzeigen", showAlertsIntent);
            builder.addAction(R.drawable.ic_notify_cashback, "Ignorieren", ignoreIntent);

            manager.notify(notificationId, builder.build());
            postedCount++;
            if (isImprovement) highPriorityCount++;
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
            String summaryTitle = postedCount + " beobachtete Shops geändert";
            if (highPriorityCount > 0) {
                summaryTitle += " (" + highPriorityCount + " wichtige)";
            }
            Notification summary = new Notification.Builder(context, highPriorityCount > 0 ? CHANNEL_ID_HIGH : CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notify_cashback)
                .setColor(ACCENT_COLOR)
                .setContentTitle(summaryTitle)
                .setContentText("Tippen, um alle Änderungen anzuzeigen")
                .setContentIntent(summaryIntent)
                .setDeleteIntent(buildDismissIntent(context, SUMMARY_NOTIFICATION_ID, null))
                .addAction(
                    R.drawable.ic_notify_cashback,
                    "Alle anzeigen",
                    summaryIntent
                )
                .addAction(
                    R.drawable.ic_notify_cashback,
                    "Ignorieren",
                    buildIgnoreIntent(context, SUMMARY_NOTIFICATION_ID, null)
                )
                .setGroup(GROUP_KEY)
                .setGroupSummary(true)
                .setAutoCancel(true)
                .setWhen(System.currentTimeMillis())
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
        Intent openAlerts = new Intent(context, MainActivity.class);
        openAlerts.setAction(MainActivity.ACTION_OPEN_ALERTS);
        openAlerts.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent showAlertsIntent = PendingIntent.getActivity(
            context,
            50001,
            openAlerts,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Notification notification = new Notification.Builder(context, CHANNEL_ID_HIGH)
            .setSmallIcon(R.drawable.ic_notify_cashback)
            .setColor(ACCENT_COLOR)
            .setContentTitle("Otto: Test-Benachrichtigung")
            .setContentText("↑ TopCashback (Gutscheine): 8% → 9.8%")
            .setContentIntent(contentIntent)
            .setPeople(new Person[] { new Person.Builder().setName("Otto").setImportant(true).build() })
            .addAction(R.drawable.ic_notify_cashback, "Öffnen", contentIntent)
            .addAction(R.drawable.ic_notify_cashback, "Alle anzeigen", showAlertsIntent)
            .addAction(
                R.drawable.ic_notify_cashback,
                "Ignorieren",
                buildIgnoreIntent(context, TEST_NOTIFICATION_ID, null)
            )
            .setAutoCancel(true)
            .setWhen(System.currentTimeMillis())
            .setVibrate(VIBRATE_PATTERN)
            .build();
        manager.notify(TEST_NOTIFICATION_ID, notification);
        return true;
    }

    private static boolean isImprovement(ShopChangeDetector.ChangeItem item) {
        return item.kind == ShopChangeDetector.ChangeKind.INCREASED
            || item.kind == ShopChangeDetector.ChangeKind.ADDED;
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

    private static PendingIntent buildDismissIntent(Context context, int notificationId, String eventId) {
        return buildBroadcastIntent(context, NotificationActionReceiver.ACTION_DISMISS, notificationId, eventId, 70000);
    }

    private static PendingIntent buildIgnoreIntent(Context context, int notificationId, String eventId) {
        return buildBroadcastIntent(context, NotificationActionReceiver.ACTION_IGNORE, notificationId, eventId, 60000);
    }

    private static PendingIntent buildBroadcastIntent(
        Context context,
        String action,
        int notificationId,
        String eventId,
        int requestOffset
    ) {
        Intent intent = new Intent(context, NotificationActionReceiver.class);
        intent.setAction(action);
        intent.putExtra(NotificationActionReceiver.EXTRA_NOTIFICATION_ID, notificationId);
        if (eventId != null && !eventId.isEmpty()) {
            intent.putExtra(NotificationActionReceiver.EXTRA_EVENT_ID, eventId);
        }
        return PendingIntent.getBroadcast(
            context,
            requestOffset + notificationId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }
}
