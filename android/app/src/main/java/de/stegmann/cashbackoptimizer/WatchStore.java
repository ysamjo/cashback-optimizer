package de.stegmann.cashbackoptimizer;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

public final class WatchStore {
    private static final String STATE_FILE_NAME = "watch_state.json";
    private static final int MAX_HISTORY = 100;
    private static final int DEFAULT_INTERVAL_HOURS = 3;
    private static final Set<Integer> ALLOWED_INTERVALS = new HashSet<>(Arrays.asList(1, 3, 6, 12, 24));

    // Seeded once from the user's ZimaOS changedetection.io watches.
    private static final List<String> DEFAULT_WATCHLIST = Collections.unmodifiableList(Arrays.asList(
        "Otto", "Ikea", "Lego", "Thalia", "Smyths Toys",
        "Alternate", "Rossmann", "Decathlon", "Müller", "dm", "Amazon"
    ));

    private static final Object LOCK = new Object();

    private WatchStore() {}

    public static final class WatchState {
        public boolean alertsEnabled = true;
        public int intervalHours = DEFAULT_INTERVAL_HOURS;
        public boolean onlyImprovements = false;
        public long lastCheckTime = 0L;
        public String lastCheckStatus = "Noch nicht geprüft";
        public int unreadCount = 0;
        public final List<String> watchlist = new ArrayList<>();
        public final Map<String, ShopChangeDetector.ShopSnapshot> snapshots = new LinkedHashMap<>();
        public final List<ShopChangeDetector.ChangeEvent> history = new ArrayList<>();
    }

    public static final class CheckOutcome {
        public final int watchedCount;
        public final int seededCount;
        public final List<ShopChangeDetector.ChangeEvent> newEvents;
        public final String status;

        public CheckOutcome(int watchedCount, int seededCount, List<ShopChangeDetector.ChangeEvent> newEvents, String status) {
            this.watchedCount = watchedCount;
            this.seededCount = seededCount;
            this.newEvents = newEvents;
            this.status = status;
        }
    }

    public static WatchState getState(Context context) {
        synchronized (LOCK) {
            return loadLocked(context.getApplicationContext());
        }
    }

    public static boolean hasUnseededWatch(Context context) {
        synchronized (LOCK) {
            WatchState state = loadLocked(context.getApplicationContext());
            for (String name : state.watchlist) {
                if (!state.snapshots.containsKey(ShopChangeDetector.unifyTag(name))) {
                    return true;
                }
            }
            return false;
        }
    }

    public static CheckOutcome evaluateHtml(Context context, String html, boolean notifyUser, String statusLabel) {
        Context app = context.getApplicationContext();
        List<ShopChangeDetector.ChangeEvent> newEvents = new ArrayList<>();
        boolean shouldNotify;
        int watchedCount;
        int seededCount = 0;

        synchronized (LOCK) {
            WatchState state = loadLocked(app);
            Set<String> tags = new HashSet<>();
            for (String name : state.watchlist) {
                tags.add(ShopChangeDetector.unifyTag(name));
            }
            watchedCount = tags.size();

            long now = System.currentTimeMillis();
            if (html != null && !html.isEmpty() && !tags.isEmpty()) {
                Map<String, ShopChangeDetector.ShopSnapshot> currentMap =
                    ShopChangeDetector.extractWatchedSnapshots(html, tags);

                for (String shopName : state.watchlist) {
                    String tag = ShopChangeDetector.unifyTag(shopName);
                    ShopChangeDetector.ShopSnapshot curr = currentMap.get(tag);
                    if (curr == null) continue;

                    ShopChangeDetector.ShopSnapshot prev = state.snapshots.get(tag);
                    if (prev == null) {
                        // First time seeing this shop -> silently seed baseline (no push flood).
                        state.snapshots.put(tag, curr);
                        seededCount++;
                        continue;
                    }

                    List<ShopChangeDetector.ChangeItem> changes =
                        ShopChangeDetector.diffSnapshots(prev, curr, state.onlyImprovements);
                    // Always store latest snapshot so suppressed decreases don't hide future rebounds.
                    state.snapshots.put(tag, curr);

                    if (!changes.isEmpty()) {
                        ShopChangeDetector.ChangeEvent event = new ShopChangeDetector.ChangeEvent(
                            UUID.randomUUID().toString(),
                            curr.name,
                            now,
                            changes
                        );
                        newEvents.add(event);
                    }
                }

                if (!newEvents.isEmpty()) {
                    for (int i = newEvents.size() - 1; i >= 0; i--) {
                        state.history.add(0, newEvents.get(i));
                    }
                    while (state.history.size() > MAX_HISTORY) {
                        state.history.remove(state.history.size() - 1);
                    }
                    state.unreadCount += newEvents.size();
                }
            }

            state.lastCheckTime = now;
            if (!newEvents.isEmpty()) {
                state.lastCheckStatus = newEvents.size() == 1
                    ? "1 Shop geändert"
                    : newEvents.size() + " Shops geändert";
            } else if (seededCount > 0) {
                state.lastCheckStatus = seededCount + " Basisstände erfasst";
            } else if (statusLabel != null && !statusLabel.isEmpty()) {
                state.lastCheckStatus = statusLabel;
            }
            shouldNotify = notifyUser && state.alertsEnabled && !newEvents.isEmpty();
            saveLocked(app, state);
        }

        if (shouldNotify) {
            ChangeNotifier.notifyEvents(app, newEvents);
        }
        return new CheckOutcome(watchedCount, seededCount, newEvents, statusLabel);
    }

    public static void recordCheckStatus(Context context, String statusLabel, boolean updateTimestamp) {
        Context app = context.getApplicationContext();
        synchronized (LOCK) {
            WatchState state = loadLocked(app);
            if (updateTimestamp) state.lastCheckTime = System.currentTimeMillis();
            if (statusLabel != null) state.lastCheckStatus = statusLabel;
            saveLocked(app, state);
        }
    }

    public static WatchState toggleWatchShop(Context context, String shopName) {
        Context app = context.getApplicationContext();
        String clean = shopName != null ? shopName.trim() : "";
        if (clean.isEmpty()) return getState(app);

        String targetTag = ShopChangeDetector.unifyTag(clean);
        boolean added = false;
        WatchState state;
        synchronized (LOCK) {
            state = loadLocked(app);
            int existingIdx = -1;
            for (int i = 0; i < state.watchlist.size(); i++) {
                if (ShopChangeDetector.unifyTag(state.watchlist.get(i)).equals(targetTag)) {
                    existingIdx = i;
                    break;
                }
            }
            if (existingIdx >= 0) {
                state.watchlist.remove(existingIdx);
                state.snapshots.remove(targetTag);
            } else {
                state.watchlist.add(clean);
                added = true;
            }
            saveLocked(app, state);
        }

        // Seed baseline immediately from cached HTML outside LOCK (avoids Lock-order inversion).
        if (added) {
            String cachedHtml = CatalogRepository.readCachedHtml(app);
            if (cachedHtml != null) {
                Set<String> single = Collections.singleton(targetTag);
                Map<String, ShopChangeDetector.ShopSnapshot> found =
                    ShopChangeDetector.extractWatchedSnapshots(cachedHtml, single);
                ShopChangeDetector.ShopSnapshot snap = found.get(targetTag);
                if (snap != null) {
                    synchronized (LOCK) {
                        WatchState fresh = loadLocked(app);
                        boolean stillWatched = false;
                        for (String name : fresh.watchlist) {
                            if (ShopChangeDetector.unifyTag(name).equals(targetTag)) {
                                stillWatched = true;
                                break;
                            }
                        }
                        if (stillWatched && !fresh.snapshots.containsKey(targetTag)) {
                            fresh.snapshots.put(targetTag, snap);
                            saveLocked(app, fresh);
                        }
                        return fresh;
                    }
                }
            }
        }
        return getState(app);
    }

    public static WatchState updateSettings(Context context, boolean alertsEnabled, int intervalHours, boolean onlyImprovements) {
        Context app = context.getApplicationContext();
        int safeInterval = ALLOWED_INTERVALS.contains(intervalHours) ? intervalHours : DEFAULT_INTERVAL_HOURS;
        synchronized (LOCK) {
            WatchState state = loadLocked(app);
            state.alertsEnabled = alertsEnabled;
            state.intervalHours = safeInterval;
            state.onlyImprovements = onlyImprovements;
            saveLocked(app, state);
            return state;
        }
    }

    public static WatchState markAllRead(Context context) {
        Context app = context.getApplicationContext();
        synchronized (LOCK) {
            WatchState state = loadLocked(app);
            state.unreadCount = 0;
            saveLocked(app, state);
            return state;
        }
    }

    public static WatchState markSingleRead(Context context, String eventId) {
        Context app = context.getApplicationContext();
        synchronized (LOCK) {
            WatchState state = loadLocked(app);
            if (eventId != null && !eventId.isEmpty() && containsEvent(state, eventId)) {
                if (state.unreadCount > 0) state.unreadCount--;
                saveLocked(app, state);
            }
            return state;
        }
    }

    public static WatchState deleteSingleAlert(Context context, String eventId) {
        Context app = context.getApplicationContext();
        synchronized (LOCK) {
            WatchState state = loadLocked(app);
            if (eventId == null || eventId.isEmpty()) return state;
            boolean removed = false;
            for (int i = 0; i < state.history.size(); i++) {
                if (eventId.equals(state.history.get(i).id)) {
                    state.history.remove(i);
                    removed = true;
                    break;
                }
            }
            if (removed) {
                if (state.unreadCount > 0) state.unreadCount--;
                saveLocked(app, state);
            }
            return state;
        }
    }

    private static boolean containsEvent(WatchState state, String eventId) {
        for (ShopChangeDetector.ChangeEvent event : state.history) {
            if (eventId.equals(event.id)) return true;
        }
        return false;
    }

    public static WatchState clearHistory(Context context) {
        Context app = context.getApplicationContext();
        synchronized (LOCK) {
            WatchState state = loadLocked(app);
            state.history.clear();
            state.unreadCount = 0;
            saveLocked(app, state);
            return state;
        }
    }

    public static String toUiJson(Context context) {
        WatchState state = getState(context);
        return toUiJson(context, state);
    }

    public static String toUiJson(Context context, WatchState state) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("alertsEnabled", state.alertsEnabled);
            obj.put("intervalHours", state.intervalHours);
            obj.put("onlyImprovements", state.onlyImprovements);
            obj.put("lastCheckTime", state.lastCheckTime);
            obj.put("lastCheckStatus", state.lastCheckStatus);
            obj.put("unreadCount", state.unreadCount);
            obj.put("notificationPermissionGranted", ChangeNotifier.hasPermission(context));

            JSONArray watchArr = new JSONArray();
            for (String s : state.watchlist) watchArr.put(s);
            obj.put("watchlist", watchArr);

            JSONArray histArr = new JSONArray();
            for (ShopChangeDetector.ChangeEvent event : state.history) {
                JSONObject eObj = new JSONObject();
                eObj.put("id", event.id);
                eObj.put("shopName", event.shopName);
                eObj.put("timestamp", event.timestamp);
                JSONArray itemsArr = new JSONArray();
                for (ShopChangeDetector.ChangeItem item : event.items) {
                    JSONObject iObj = item.toJson();
                    iObj.put("line", item.formatLine());
                    itemsArr.put(iObj);
                }
                eObj.put("items", itemsArr);
                histArr.put(eObj);
            }
            obj.put("history", histArr);
            return obj.toString();
        } catch (JSONException e) {
            return "{}";
        }
    }

    private static File getStateFile(Context context) {
        return new File(context.getFilesDir(), STATE_FILE_NAME);
    }

    private static WatchState loadLocked(Context context) {
        File file = getStateFile(context);
        if (!file.exists()) {
            WatchState seeded = new WatchState();
            seeded.watchlist.addAll(DEFAULT_WATCHLIST);
            saveLocked(context, seeded);
            return seeded;
        }
        try (FileInputStream in = new FileInputStream(file);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            JSONObject obj = new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8));
            WatchState state = new WatchState();
            state.alertsEnabled = obj.optBoolean("alertsEnabled", true);
            int interval = obj.optInt("intervalHours", DEFAULT_INTERVAL_HOURS);
            state.intervalHours = ALLOWED_INTERVALS.contains(interval) ? interval : DEFAULT_INTERVAL_HOURS;
            state.onlyImprovements = obj.optBoolean("onlyImprovements", false);
            state.lastCheckTime = obj.optLong("lastCheckTime", 0L);
            state.lastCheckStatus = obj.optString("lastCheckStatus", "Noch nicht geprüft");
            state.unreadCount = obj.optInt("unreadCount", 0);

            JSONArray watchArr = obj.optJSONArray("watchlist");
            if (watchArr != null) {
                for (int i = 0; i < watchArr.length(); i++) {
                    String name = watchArr.optString(i, "").trim();
                    if (!name.isEmpty()) state.watchlist.add(name);
                }
            }

            JSONObject snapsObj = obj.optJSONObject("snapshots");
            if (snapsObj != null) {
                Iterator<String> keys = snapsObj.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    JSONObject sObj = snapsObj.optJSONObject(k);
                    if (sObj != null) state.snapshots.put(k, ShopChangeDetector.ShopSnapshot.fromJson(sObj));
                }
            }

            JSONArray histArr = obj.optJSONArray("history");
            if (histArr != null) {
                for (int i = 0; i < histArr.length(); i++) {
                    JSONObject eObj = histArr.optJSONObject(i);
                    if (eObj != null) state.history.add(ShopChangeDetector.ChangeEvent.fromJson(eObj));
                }
            }
            return state;
        } catch (Exception e) {
            WatchState fallback = new WatchState();
            fallback.watchlist.addAll(DEFAULT_WATCHLIST);
            return fallback;
        }
    }

    private static void saveLocked(Context context, WatchState state) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("alertsEnabled", state.alertsEnabled);
            obj.put("intervalHours", state.intervalHours);
            obj.put("onlyImprovements", state.onlyImprovements);
            obj.put("lastCheckTime", state.lastCheckTime);
            obj.put("lastCheckStatus", state.lastCheckStatus);
            obj.put("unreadCount", state.unreadCount);

            JSONArray watchArr = new JSONArray();
            for (String name : state.watchlist) watchArr.put(name);
            obj.put("watchlist", watchArr);

            JSONObject snapsObj = new JSONObject();
            for (Map.Entry<String, ShopChangeDetector.ShopSnapshot> e : state.snapshots.entrySet()) {
                snapsObj.put(e.getKey(), e.getValue().toJson());
            }
            obj.put("snapshots", snapsObj);

            JSONArray histArr = new JSONArray();
            for (ShopChangeDetector.ChangeEvent event : state.history) {
                histArr.put(event.toJson());
            }
            obj.put("history", histArr);

            byte[] bytes = obj.toString().getBytes(StandardCharsets.UTF_8);
            File target = getStateFile(context);
            File tmp = new File(target.getParentFile(), STATE_FILE_NAME + ".tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(bytes);
            }
            if (!tmp.renameTo(target)) {
                try (FileOutputStream out = new FileOutputStream(target)) {
                    out.write(bytes);
                }
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
        } catch (JSONException | IOException ignored) {}
    }
}
