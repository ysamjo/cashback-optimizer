package de.stegmann.cashbackoptimizer;

import android.content.Context;
import android.content.SharedPreferences;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public final class CatalogRepository {
    public static final String MAIN_URL = "https://cashback-optimizer.de/";
    private static final String PREFS_NAME = "cashback_optimizer_prefs";
    private static final String KEY_CATALOG_ETAG = "catalog_html_etag";
    private static final String KEY_CATALOG_FETCH_TIME = "catalog_html_fetch_time";
    private static final String CACHE_FILE_NAME = "catalog.html";
    private static final long DISK_CACHE_FRESH_MS = 10L * 60L * 1000L;
    private static final int MAX_CATALOG_BYTES = 10 * 1024 * 1024;
    private static final int MIN_CATALOG_BYTES = 10 * 1024;

    private static final Object CATALOG_LOCK = new Object();

    private CatalogRepository() {}

    public enum Status {
        UPDATED,
        NOT_MODIFIED,
        FRESH_CACHE,
        OFFLINE_CACHE,
        ERROR
    }

    public static final class FetchResult {
        public final Status status;
        public final byte[] bytes;
        public final File cacheFile;

        public FetchResult(Status status, byte[] bytes, File cacheFile) {
            this.status = status;
            this.bytes = bytes;
            this.cacheFile = cacheFile;
        }

        public boolean isNotModified() {
            return status == Status.NOT_MODIFIED;
        }

        public boolean isOffline() {
            return status == Status.OFFLINE_CACHE;
        }

        public boolean hasContent() {
            return bytes != null || (cacheFile != null && cacheFile.exists());
        }

        public String readHtml() {
            if (bytes != null) {
                return new String(bytes, StandardCharsets.UTF_8);
            }
            if (cacheFile != null && cacheFile.exists()) {
                return readFileUtf8(cacheFile);
            }
            return null;
        }
    }

    public static File getCacheFile(Context context) {
        return new File(context.getCacheDir(), CACHE_FILE_NAME);
    }

    public static String readCachedHtml(Context context) {
        synchronized (CATALOG_LOCK) {
            File cacheFile = getCacheFile(context);
            return cacheFile.exists() ? readFileUtf8(cacheFile) : null;
        }
    }

    public static FetchResult fetchCatalog(Context context, boolean force, boolean respectDiskFreshWindow) {
        Context app = context.getApplicationContext();
        synchronized (CATALOG_LOCK) {
            File cacheFile = getCacheFile(app);
            SharedPreferences prefs = app.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            long lastFetch = prefs.getLong(KEY_CATALOG_FETCH_TIME, 0L);
            String etag = prefs.getString(KEY_CATALOG_ETAG, null);

            if (respectDiskFreshWindow && !force && cacheFile.exists()
                && (System.currentTimeMillis() - lastFetch) < DISK_CACHE_FRESH_MS) {
                return new FetchResult(Status.FRESH_CACHE, null, cacheFile);
            }

            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(MAIN_URL).openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(10_000);
                conn.setReadTimeout(15_000);
                conn.setInstanceFollowRedirects(true);
                conn.setRequestProperty("User-Agent", "CashbackOptimizerAndroid/" + getAppVersionName(app));
                if (!force && etag != null && !etag.isEmpty() && cacheFile.exists()) {
                    conn.setRequestProperty("If-None-Match", etag);
                }

                int code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_NOT_MODIFIED && cacheFile.exists()) {
                    prefs.edit().putLong(KEY_CATALOG_FETCH_TIME, System.currentTimeMillis()).apply();
                    return new FetchResult(Status.NOT_MODIFIED, null, cacheFile);
                }

                if (code >= 200 && code < 300) {
                    byte[] bytes = readBounded(conn.getInputStream(), MAX_CATALOG_BYTES);
                    String bodyCheck = bytes.length >= MIN_CATALOG_BYTES
                        ? new String(bytes, StandardCharsets.UTF_8)
                        : "";
                    if (bodyCheck.contains("shop-area-header")) {
                        writeAtomic(cacheFile, bytes);
                        String newEtag = conn.getHeaderField("ETag");
                        SharedPreferences.Editor editor = prefs.edit()
                            .putLong(KEY_CATALOG_FETCH_TIME, System.currentTimeMillis());
                        if (newEtag != null && !newEtag.isEmpty()) {
                            editor.putString(KEY_CATALOG_ETAG, newEtag);
                        } else {
                            editor.remove(KEY_CATALOG_ETAG);
                        }
                        editor.apply();
                        return new FetchResult(Status.UPDATED, bytes, cacheFile);
                    }
                }
            } catch (Exception ignored) {
                // Offline oder Netzwerkfehler -> Fallback auf vorhandenen Disk-Cache
            } finally {
                if (conn != null) conn.disconnect();
            }

            if (cacheFile.exists()) {
                return new FetchResult(Status.OFFLINE_CACHE, null, cacheFile);
            }
            return new FetchResult(Status.ERROR, null, null);
        }
    }

    private static String getAppVersionName(Context context) {
        try {
            String name = context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
            return (name != null && !name.isEmpty()) ? name : "1.6.0";
        } catch (Exception e) {
            return "1.6.0";
        }
    }

    private static void writeAtomic(File target, byte[] bytes) throws IOException {
        File tmp = new File(target.getParentFile(), target.getName() + ".tmp");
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
    }

    private static byte[] readBounded(InputStream in, int maxBytes) throws IOException {
        try (InputStream input = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int total = 0;
            int n;
            while ((n = input.read(buf)) != -1) {
                total += n;
                if (total > maxBytes) throw new IOException("Catalog exceeds size limit");
                out.write(buf, 0, n);
            }
            return out.toByteArray();
        }
    }

    private static String readFileUtf8(File file) {
        try (FileInputStream in = new FileInputStream(file)) {
            return new String(readBounded(in, MAX_CATALOG_BYTES), StandardCharsets.UTF_8);
        } catch (IOException e) {
            return null;
        }
    }
}
