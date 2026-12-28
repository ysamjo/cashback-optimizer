package de.stegmann.cashbackoptimizer;

import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

public final class MainActivity extends ComponentActivity {
    public static final String ACTION_QUICK_SEARCH = "de.stegmann.cashbackoptimizer.ACTION_QUICK_SEARCH";

    private static final String MAIN_URL = "https://cashback-optimizer.de/";
    private static final String LOCAL_HOST = "appassets.androidplatform.net";
    private static final String LOCAL_APP_URL = "https://" + LOCAL_HOST + "/local/app.html";
    private static final String LOCAL_ASSET_PREFIX = "/local/";
    private static final String API_CATALOG_PATH = "/api/catalog.html";

    private static final String PREFS_NAME = "cashback_optimizer_prefs";
    private static final String KEY_CACHED_SHOPS = "cached_shops_json";
    private static final String KEY_CACHED_SHOPS_TIME = "cached_shops_time";
    private static final String KEY_CATALOG_ETAG = "catalog_html_etag";
    private static final String KEY_CATALOG_FETCH_TIME = "catalog_html_fetch_time";
    private static final long DISK_CACHE_FRESH_MS = 10L * 60L * 1000L;
    private static final int MAX_CATALOG_BYTES = 10 * 1024 * 1024;
    private static final int MIN_CATALOG_BYTES = 10 * 1024;

    private static final Set<String> ALLOWED_LOCAL_ASSETS = Collections.unmodifiableSet(
        new LinkedHashSet<>(Arrays.asList("app.html", "app.css", "app.js", "card-store.js", "card-ui.js", "enricher.js"))
    );

    private static final Map<String, String> HOST_OVERRIDES = createHostOverrides();
    private static Map<String, String> createHostOverrides() {
        Map<String, String> map = new LinkedHashMap<>();
        map.put("store.google.com", "Google Store");
        map.put("netto-online.de", "Netto MD");
        map.put("baur.de", "Baur");
        map.put("g-star.com", "G-Star RAW");
        map.put("otto.de", "Otto");
        map.put("rossmann.de", "Rossmann");
        map.put("snipes.com", "SNIPES");
        map.put("store.steampowered.com", "Steam");
        map.put("booking.com", "Booking.com");
        return Collections.unmodifiableMap(map);
    }

    private static final String[] DEFAULT_POPULAR_SHOPS = {
        "About You", "Acer", "Adidas", "AirBnB", "Aldi Reisen", "AliExpress",
        "Amazon", "Apple", "ASOS", "Baby-Walz", "Baur", "Berge & Meer",
        "Billiger-Mietwagen.de", "Booking.com", "Bücher.de", "C&A", "Cyberport",
        "Decathlon", "Deichmann", "Deliveroo", "DocMorris", "Douglas", "Ebay",
        "Eis.de", "Europcar", "Eventim", "Expedia", "Flaconi", "FlixBus",
        "Galeria", "G-Star RAW", "H&M", "Hessnatur", "HolidayCheck", "Home24",
        "Hotels.com", "Ikea", "Lieferando.de", "Lidl", "Media Markt", "Mister Spex",
        "Mytheresa", "Netto MD", "Nike", "Notebooksbilliger", "Otto", "Peek & Cloppenburg",
        "Puma", "ReiseBank", "Rossmann", "Saturn", "Shop Apotheke", "Sixt",
        "SNIPES", "Steam", "Tchibo", "Thalia", "TUI", "Wayfair", "Zalando"
    };

    private final Object catalogLock = new Object();
    private final List<String> allShops = new ArrayList<>();

    private WebView webView;
    private boolean appReady = false;
    private String pendingShop = null;
    private String pendingSearchQuery = null;
    private boolean pendingFocusSearch = false;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        loadCachedShops();
        createWebView();

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (webView == null || !appReady) {
                    finish();
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){ return Boolean(window.AndroidApp && window.AndroidApp.handleBack && window.AndroidApp.handleBack()); })()",
                    value -> {
                        if (!"true".equals(value)) {
                            finish();
                        }
                    }
                );
            }
        });

        webView.loadUrl(LOCAL_APP_URL);
        handleIncomingIntent(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null) return;
        if (ACTION_QUICK_SEARCH.equals(intent.getAction())) {
            dispatchFocusSearch("");
            return;
        }
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            String shared = extractSharedText(intent);
            if (shared != null && !shared.isEmpty()) {
                handleSharedText(shared);
            }
        }
    }

    private String extractSharedText(Intent intent) {
        String type = intent.getType();
        if (type != null && !type.startsWith("text/")) return null;
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (text == null || text.toString().trim().isEmpty()) {
            text = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT);
        }
        return text != null ? text.toString().trim() : null;
    }

    private void handleSharedText(String text) {
        String shop = findShopInText(text);
        if (shop != null) {
            dispatchShowShop(shop);
            return;
        }
        Toast.makeText(this, R.string.share_no_shop, Toast.LENGTH_SHORT).show();
        dispatchFocusSearch(deriveKeyword(text));
    }

    private String findShopInText(String text) {
        java.util.regex.Matcher matcher = android.util.Patterns.WEB_URL.matcher(text);
        if (matcher.find()) {
            Uri uri = Uri.parse(matcher.group());
            String host = uri.getHost();
            if (host != null) {
                String lowerHost = host.toLowerCase();
                for (Map.Entry<String, String> entry : HOST_OVERRIDES.entrySet()) {
                    String domain = entry.getKey();
                    if (lowerHost.equals(domain) || lowerHost.endsWith("." + domain)) {
                        return entry.getValue();
                    }
                }
            }
        }

        String normText = normalize(text);
        String best = null;
        int bestLen = 0;
        synchronized (allShops) {
            for (String shop : allShops) {
                String normShop = normalize(shop);
                if (normShop.length() < 3) continue;
                if (normText.contains(normShop) && normShop.length() > bestLen) {
                    best = shop;
                    bestLen = normShop.length();
                }
            }
        }
        return best;
    }

    private String deriveKeyword(String text) {
        java.util.regex.Matcher matcher = android.util.Patterns.WEB_URL.matcher(text);
        if (matcher.find()) {
            Uri uri = Uri.parse(matcher.group());
            String host = uri.getHost();
            if (host != null) {
                String clean = host.toLowerCase().replaceFirst("^www\\.", "");
                String[] parts = clean.split("\\.");
                return parts.length >= 2 ? parts[parts.length - 2] : parts[0];
            }
        }
        String trimmed = text.trim();
        return trimmed.length() > 60 ? trimmed.substring(0, 60) : trimmed;
    }

    private void dispatchShowShop(String shopName) {
        pendingShop = shopName;
        pendingFocusSearch = false;
        pendingSearchQuery = null;
        flushPendingAction();
    }

    private void dispatchFocusSearch(String query) {
        pendingShop = null;
        pendingFocusSearch = true;
        pendingSearchQuery = query != null ? query : "";
        flushPendingAction();
    }

    private void flushPendingAction() {
        if (!appReady || webView == null) return;
        if (pendingShop != null) {
            String shop = pendingShop;
            pendingShop = null;
            webView.evaluateJavascript(
                "window.AndroidApp && window.AndroidApp.showShop(" + JSONObject.quote(shop) + ");",
                null
            );
            return;
        }
        if (pendingFocusSearch) {
            String query = pendingSearchQuery != null ? pendingSearchQuery : "";
            pendingFocusSearch = false;
            pendingSearchQuery = null;
            webView.evaluateJavascript(
                "window.AndroidApp && window.AndroidApp.focusSearch(" + JSONObject.quote(query) + ");",
                null
            );
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void createWebView() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF111111);

        webView = new WebView(this);
        webView.setBackgroundColor(0xFF213044);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            settings.setAlgorithmicDarkeningAllowed(false);
        }

        CookieManager.getInstance().setAcceptCookie(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false);

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");

        webView.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null || !"https".equalsIgnoreCase(uri.getScheme()) || !LOCAL_HOST.equalsIgnoreCase(uri.getHost())) {
                    return super.shouldInterceptRequest(view, request);
                }
                String path = uri.getPath();
                if (API_CATALOG_PATH.equals(path)) {
                    boolean force = "1".equals(uri.getQueryParameter("force"));
                    return handleCatalogRequest(force);
                }
                if (path != null && path.startsWith(LOCAL_ASSET_PREFIX)) {
                    String name = path.substring(LOCAL_ASSET_PREFIX.length());
                    return serveLocalAsset(name);
                }
                return textResponse(404, "Not Found", "Not Found");
            }

            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri != null && "https".equalsIgnoreCase(uri.getScheme()) && LOCAL_HOST.equalsIgnoreCase(uri.getHost())) {
                    return false;
                }
                openExternally(uri);
                return true;
            }
        });

        root.addView(webView, new FrameLayout.LayoutParams(-1, -1));

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                int topInset = insets.getInsets(WindowInsets.Type.statusBars()).top;
                int bottomInset = insets.getInsets(WindowInsets.Type.navigationBars() | WindowInsets.Type.ime()).bottom;
                int leftInset = insets.getInsets(WindowInsets.Type.displayCutout()).left;
                int rightInset = insets.getInsets(WindowInsets.Type.displayCutout()).right;
                view.setPadding(leftInset, topInset, rightInset, bottomInset);
                return WindowInsets.CONSUMED;
            });
        }

        setContentView(root);
    }

    private WebResourceResponse serveLocalAsset(String fileName) {
        if (fileName == null || !ALLOWED_LOCAL_ASSETS.contains(fileName)) {
            return textResponse(404, "Not Found", "Not Found");
        }
        try {
            InputStream stream = getAssets().open("local/" + fileName);
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            return new WebResourceResponse(mimeTypeFor(fileName), "UTF-8", 200, "OK", headers, stream);
        } catch (IOException e) {
            return textResponse(404, "Not Found", "Missing asset");
        }
    }

    private WebResourceResponse handleCatalogRequest(boolean force) {
        synchronized (catalogLock) {
            File cacheFile = new File(getCacheDir(), "catalog.html");
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            long lastFetch = prefs.getLong(KEY_CATALOG_FETCH_TIME, 0L);
            String etag = prefs.getString(KEY_CATALOG_ETAG, null);

            if (!force && cacheFile.exists() && (System.currentTimeMillis() - lastFetch) < DISK_CACHE_FRESH_MS) {
                return streamCacheFile(cacheFile, false, false);
            }

            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(MAIN_URL).openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(10_000);
                conn.setReadTimeout(15_000);
                conn.setInstanceFollowRedirects(true);
                conn.setRequestProperty("User-Agent", "CashbackOptimizerAndroid/" + getAppVersionName());
                if (!force && etag != null && !etag.isEmpty() && cacheFile.exists()) {
                    conn.setRequestProperty("If-None-Match", etag);
                }

                int code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_NOT_MODIFIED && cacheFile.exists()) {
                    prefs.edit().putLong(KEY_CATALOG_FETCH_TIME, System.currentTimeMillis()).apply();
                    return streamCacheFile(cacheFile, true, false);
                }

                if (code >= 200 && code < 300) {
                    byte[] bytes = readBounded(conn.getInputStream(), MAX_CATALOG_BYTES);
                    String bodyCheck = bytes.length >= MIN_CATALOG_BYTES
                        ? new String(bytes, StandardCharsets.UTF_8)
                        : "";
                    if (bodyCheck.contains("shop-area-header")) {
                        File tmp = new File(getCacheDir(), "catalog.html.tmp");
                        try (FileOutputStream out = new FileOutputStream(tmp)) {
                            out.write(bytes);
                        }
                        if (!tmp.renameTo(cacheFile)) {
                            try (FileOutputStream out = new FileOutputStream(cacheFile)) {
                                out.write(bytes);
                            }
                            //noinspection ResultOfMethodCallIgnored
                            tmp.delete();
                        }
                        String newEtag = conn.getHeaderField("ETag");
                        SharedPreferences.Editor editor = prefs.edit()
                            .putLong(KEY_CATALOG_FETCH_TIME, System.currentTimeMillis());
                        if (newEtag != null && !newEtag.isEmpty()) {
                            editor.putString(KEY_CATALOG_ETAG, newEtag);
                        } else {
                            editor.remove(KEY_CATALOG_ETAG);
                        }
                        editor.apply();
                        Map<String, String> headers = new HashMap<>();
                        headers.put("Cache-Control", "no-store");
                        return new WebResourceResponse(
                            "text/html",
                            "UTF-8",
                            200,
                            "OK",
                            headers,
                            new ByteArrayInputStream(bytes)
                        );
                    }
                }
            } catch (Exception ignored) {
                // Offline oder Netzwerkfehler -> Fallback auf vorhandenen Disk-Cache
            } finally {
                if (conn != null) conn.disconnect();
            }

            if (cacheFile.exists()) {
                return streamCacheFile(cacheFile, false, true);
            }
            return textResponse(503, "Service Unavailable", "Offline");
        }
    }

    private WebResourceResponse streamCacheFile(File cacheFile, boolean notModified, boolean offline) {
        try {
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            if (notModified) headers.put("X-Catalog-Not-Modified", "1");
            if (offline) headers.put("X-Catalog-Offline", "1");
            return new WebResourceResponse("text/html", "UTF-8", 200, "OK", headers, new FileInputStream(cacheFile));
        } catch (IOException e) {
            return textResponse(503, "Service Unavailable", "Cache read error");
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

    private static WebResourceResponse textResponse(int code, String reason, String body) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse(
            "text/plain",
            "UTF-8",
            code,
            reason,
            headers,
            new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8))
        );
    }

    private static String mimeTypeFor(String name) {
        if (name.endsWith(".html")) return "text/html";
        if (name.endsWith(".css")) return "text/css";
        if (name.endsWith(".js")) return "application/javascript";
        return "application/octet-stream";
    }

    private final class AndroidBridge {
        @JavascriptInterface public void onAppReady() {
            runOnUiThread(() -> {
                appReady = true;
                flushPendingAction();
            });
        }

        @JavascriptInterface public void onCatalogSynced(String shopsJson) {
            if (shopsJson == null || shopsJson.length() < 4) return;
            try {
                JSONArray arr = new JSONArray(shopsJson);
                if (arr.length() == 0) return;
                LinkedHashSet<String> set = new LinkedHashSet<>();
                for (int i = 0; i < arr.length(); i++) {
                    String name = arr.optString(i);
                    if (!name.isEmpty()) set.add(name);
                }
                synchronized (allShops) {
                    allShops.clear();
                    allShops.addAll(set);
                }
                getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                    .edit()
                    .putString(KEY_CACHED_SHOPS, new JSONArray(set).toString())
                    .putLong(KEY_CACHED_SHOPS_TIME, System.currentTimeMillis())
                    .apply();
            } catch (Exception ignored) {}
        }

        @JavascriptInterface public void openExternalUrl(String url) {
            if (url == null) return;
            Uri uri = Uri.parse(url);
            String scheme = uri.getScheme();
            if (!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme)) return;
            runOnUiThread(() -> openExternally(uri));
        }

        @JavascriptInterface public void showKeyboard() {
            runOnUiThread(() -> {
                if (webView == null) return;
                webView.requestFocus();
                InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
                if (imm != null) imm.showSoftInput(webView, InputMethodManager.SHOW_IMPLICIT);
            });
        }
    }

    private static String normalize(String s) {
        if (s == null) return "";
        return s.toLowerCase()
            .replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
            .replaceAll("[^a-z0-9]", "");
    }

    private void loadCachedShops() {
        synchronized (allShops) {
            allShops.clear();
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String json = prefs.getString(KEY_CACHED_SHOPS, null);
            if (json != null) {
                try {
                    JSONArray arr = new JSONArray(json);
                    for (int i = 0; i < arr.length(); i++) {
                        String name = arr.optString(i);
                        if (!name.isEmpty()) allShops.add(name);
                    }
                } catch (Exception ignored) {}
            }
            if (allShops.isEmpty()) {
                allShops.addAll(Arrays.asList(DEFAULT_POPULAR_SHOPS));
            }
        }
    }

    private String getAppVersionName() {
        try {
            String name = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            return (name != null && !name.isEmpty()) ? name : "1.5";
        } catch (Exception e) {
            return "1.5";
        }
    }

    private void openExternally(Uri uri) {
        if (uri == null) return;
        String scheme = uri.getScheme();
        if (!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme)) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, R.string.no_browser, Toast.LENGTH_SHORT).show();
        }
    }

    @Override protected void onDestroy() {
        if (webView != null) {
            webView.removeJavascriptInterface("AndroidBridge");
            if (webView.getParent() instanceof FrameLayout) {
                ((FrameLayout) webView.getParent()).removeView(webView);
            }
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
