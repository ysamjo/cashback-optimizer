package de.stegmann.cashbackoptimizer;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Pure-Java parser and semantic diff engine for cashback-optimizer.de shop cards.
 * Intentionally avoids Android imports so JVM unit tests run without Robolectric.
 */
public final class ShopChangeDetector {
    private static final Pattern SHOP_AREA_OPEN = Pattern.compile(
        "<div\\b[^>]*\\bclass\\s*=\\s*(?:\"[^\"]*(?<![\\w-])shop-area(?![\\w-])[^\"]*\"|'[^']*(?<![\\w-])shop-area(?![\\w-])[^']*'|(?<![\\w-])shop-area(?![\\w-]))[^>]*>",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern SHOP_HEADER = Pattern.compile(
        "<div\\b[^>]*\\bclass\\s*=\\s*(?:\"[^\"]*(?<![\\w-])shop-area-header(?![\\w-])[^\"]*\"|'[^']*(?<![\\w-])shop-area-header(?![\\w-])[^']*'|(?<![\\w-])shop-area-header(?![\\w-]))[^>]*>([\\s\\S]*?)</div>",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern DIV_TOKEN = Pattern.compile(
        "<!--[\\s\\S]*?-->|</?div\\b[^>]*>",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern CLASS_ATTR = Pattern.compile(
        "\\bclass\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern TOOLTIP_SPAN = Pattern.compile(
        "<span\\b[^>]*\\bclass\\s*=\\s*(?:\"[^\"]*(?<![\\w-])tooltip-text(?![\\w-])[^\"]*\"|'[^']*(?<![\\w-])tooltip-text(?![\\w-])[^']*'|(?<![\\w-])tooltip-text(?![\\w-]))[^>]*>[\\s\\S]*?</span>",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern DISCOUNT_BANNER = Pattern.compile(
        "<div\\b[^>]*\\bclass\\s*=\\s*(?:\"[^\"]*(?<![\\w-])discountBanner(?![\\w-])[^\"]*\"|'[^']*(?<![\\w-])discountBanner(?![\\w-])[^']*'|(?<![\\w-])discountBanner(?![\\w-]))[^>]*>([\\s\\S]*?)</div>",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern HTML_COMMENT = Pattern.compile("<!--[\\s\\S]*?-->");
    // Only match real HTML tags (starting with a letter or '/') so unescaped values like "<50%" or "<1%" stay intact.
    private static final Pattern REAL_HTML_TAG = Pattern.compile("</?[a-zA-Z][^>]*>");
    private static final Pattern HTML_ENTITY = Pattern.compile("&(?:#x([0-9a-fA-F]+)|#(\\d+)|([a-zA-Z]+));");
    private static final Pattern PRIMARY_NUMBER = Pattern.compile("(\\d+(?:[.,]\\d+)?)");

    private static final Map<String, String> NAMED_ENTITIES = createNamedEntities();

    private static Map<String, String> createNamedEntities() {
        Map<String, String> map = new HashMap<>();
        map.put("amp", "&");
        map.put("quot", "\"");
        map.put("apos", "'");
        map.put("lt", "<");
        map.put("gt", ">");
        map.put("nbsp", " ");
        map.put("auml", "ä");
        map.put("ouml", "ö");
        map.put("uuml", "ü");
        map.put("Auml", "Ä");
        map.put("Ouml", "Ö");
        map.put("Uuml", "Ü");
        map.put("szlig", "ß");
        map.put("eacute", "é");
        map.put("Eacute", "É");
        map.put("egrave", "è");
        map.put("agrave", "à");
        map.put("ccedil", "ç");
        map.put("ntilde", "ñ");
        map.put("reg", "®");
        map.put("copy", "©");
        map.put("trade", "™");
        map.put("ndash", "–");
        map.put("mdash", "—");
        map.put("euro", "€");
        map.put("deg", "°");
        map.put("times", "×");
        map.put("plusmn", "±");
        return Collections.unmodifiableMap(map);
    }

    private ShopChangeDetector() {}

    public enum ChangeKind {
        INCREASED("↑", 0),
        ADDED("+", 1),
        CHANGED("~", 2),
        DECREASED("↓", 3),
        REMOVED("−", 4);

        public final String symbol;
        public final int sortOrder;

        ChangeKind(String symbol, int sortOrder) {
            this.symbol = symbol;
            this.sortOrder = sortOrder;
        }
    }

    public static final class Entry {
        public final String section;
        public final String provider;
        public final String rate;

        public Entry(String section, String provider, String rate) {
            this.section = section;
            this.provider = provider;
            this.rate = rate;
        }

        public JSONObject toJson() throws JSONException {
            JSONObject obj = new JSONObject();
            obj.put("s", section);
            obj.put("p", provider);
            obj.put("r", rate);
            return obj;
        }

        public static Entry fromJson(JSONObject obj) {
            return new Entry(
                obj.optString("s", ""),
                obj.optString("p", ""),
                obj.optString("r", "")
            );
        }
    }

    public static final class ShopSnapshot {
        public final String name;
        public final String unifiedTag;
        public final Map<String, Entry> entries;

        public ShopSnapshot(String name, String unifiedTag, Map<String, Entry> entries) {
            this.name = name;
            this.unifiedTag = unifiedTag;
            this.entries = Collections.unmodifiableMap(new LinkedHashMap<>(entries));
        }

        public JSONObject toJson() throws JSONException {
            JSONObject obj = new JSONObject();
            obj.put("name", name);
            obj.put("tag", unifiedTag);
            JSONObject entriesObj = new JSONObject();
            for (Map.Entry<String, Entry> e : entries.entrySet()) {
                entriesObj.put(e.getKey(), e.getValue().toJson());
            }
            obj.put("entries", entriesObj);
            return obj;
        }

        public static ShopSnapshot fromJson(JSONObject obj) {
            String name = obj.optString("name", "");
            String tag = obj.optString("tag", unifyTag(name));
            Map<String, Entry> map = new LinkedHashMap<>();
            JSONObject entriesObj = obj.optJSONObject("entries");
            if (entriesObj != null) {
                Iterator<String> keys = entriesObj.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    JSONObject eObj = entriesObj.optJSONObject(k);
                    if (eObj != null) {
                        map.put(k, Entry.fromJson(eObj));
                    }
                }
            }
            return new ShopSnapshot(name, tag, map);
        }
    }

    public static final class ChangeItem {
        public final ChangeKind kind;
        public final String section;
        public final String provider;
        public final String oldRate;
        public final String newRate;

        public ChangeItem(ChangeKind kind, String section, String provider, String oldRate, String newRate) {
            this.kind = kind;
            this.section = section;
            this.provider = provider;
            this.oldRate = oldRate;
            this.newRate = newRate;
        }

        public String formatLine() {
            String sec = section.isEmpty() ? "" : " (" + section + ")";
            if (kind == ChangeKind.ADDED) {
                return "+ " + provider + sec + ": " + newRate;
            }
            if (kind == ChangeKind.REMOVED) {
                return "− " + provider + sec + " (war " + oldRate + ")";
            }
            return kind.symbol + " " + provider + sec + ": " + oldRate + " → " + newRate;
        }

        public JSONObject toJson() throws JSONException {
            JSONObject obj = new JSONObject();
            obj.put("kind", kind.name());
            obj.put("section", section);
            obj.put("provider", provider);
            obj.put("oldRate", oldRate != null ? oldRate : "");
            obj.put("newRate", newRate != null ? newRate : "");
            return obj;
        }

        public static ChangeItem fromJson(JSONObject obj) {
            ChangeKind kind;
            try {
                kind = ChangeKind.valueOf(obj.optString("kind", ChangeKind.CHANGED.name()));
            } catch (IllegalArgumentException e) {
                kind = ChangeKind.CHANGED;
            }
            return new ChangeItem(
                kind,
                obj.optString("section", ""),
                obj.optString("provider", ""),
                obj.optString("oldRate", ""),
                obj.optString("newRate", "")
            );
        }
    }

    public static final class ChangeEvent {
        public final String id;
        public final String shopName;
        public final long timestamp;
        public final List<ChangeItem> items;

        public ChangeEvent(String id, String shopName, long timestamp, List<ChangeItem> items) {
            this.id = id;
            this.shopName = shopName;
            this.timestamp = timestamp;
            this.items = Collections.unmodifiableList(new ArrayList<>(items));
        }

        public JSONObject toJson() throws JSONException {
            JSONObject obj = new JSONObject();
            obj.put("id", id);
            obj.put("shopName", shopName);
            obj.put("timestamp", timestamp);
            JSONArray arr = new JSONArray();
            for (ChangeItem item : items) {
                arr.put(item.toJson());
            }
            obj.put("items", arr);
            return obj;
        }

        public static ChangeEvent fromJson(JSONObject obj) {
            List<ChangeItem> items = new ArrayList<>();
            JSONArray arr = obj.optJSONArray("items");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject itemObj = arr.optJSONObject(i);
                    if (itemObj != null) items.add(ChangeItem.fromJson(itemObj));
                }
            }
            return new ChangeEvent(
                obj.optString("id", ""),
                obj.optString("shopName", ""),
                obj.optLong("timestamp", 0L),
                items
            );
        }
    }

    private static final class RateMetric {
        final boolean hasNumber;
        final double number;
        final String unit;

        RateMetric(boolean hasNumber, double number, String unit) {
            this.hasNumber = hasNumber;
            this.number = number;
            this.unit = unit;
        }
    }

    public static String unifyTag(String text) {
        if (text == null) return "";
        return text.replaceAll("\\s+", "").toUpperCase(Locale.ROOT);
    }

    public static String normalizeKey(String text) {
        if (text == null) return "";
        return text.toLowerCase(Locale.ROOT)
            .replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
            .replaceAll("[^a-z0-9]", "");
    }

    public static String decodeHtml(String value) {
        if (value == null || value.isEmpty()) return "";
        String noComments = HTML_COMMENT.matcher(value).replaceAll("");
        String stripped = REAL_HTML_TAG.matcher(noComments).replaceAll("");
        Matcher m = HTML_ENTITY.matcher(stripped);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            String replacement;
            String hex = m.group(1);
            String dec = m.group(2);
            String name = m.group(3);
            if (hex != null) {
                int cp = safeParseInt(hex, 16);
                replacement = isValidCodePoint(cp) ? new String(Character.toChars(cp)) : "";
            } else if (dec != null) {
                int cp = safeParseInt(dec, 10);
                replacement = isValidCodePoint(cp) ? new String(Character.toChars(cp)) : "";
            } else {
                replacement = NAMED_ENTITIES.containsKey(name) ? NAMED_ENTITIES.get(name) : m.group(0);
            }
            m.appendReplacement(sb, Matcher.quoteReplacement(replacement));
        }
        m.appendTail(sb);
        return sb.toString().replaceAll("\\s+", " ").trim();
    }

    private static int safeParseInt(String s, int radix) {
        try {
            return Integer.parseInt(s, radix);
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    private static boolean isValidCodePoint(int cp) {
        return cp > 0 && cp <= Character.MAX_CODE_POINT;
    }

    public static Map<String, ShopSnapshot> extractWatchedSnapshots(String html, Set<String> watchedUnifiedTags) {
        Map<String, ShopSnapshot> out = new LinkedHashMap<>();
        if (html == null || html.isEmpty()) return out;

        Matcher open = SHOP_AREA_OPEN.matcher(html);
        Matcher token = DIV_TOKEN.matcher(html);
        int searchPos = 0;

        while (open.find(searchPos)) {
            int start = open.start();
            int afterOpen = open.end();
            int end = findBalancedDivEnd(token, afterOpen, html.length());
            if (end <= start) break;
            searchPos = end;

            String blockHtml = html.substring(start, end);
            Matcher header = SHOP_HEADER.matcher(blockHtml);
            if (!header.find()) continue;
            String shopName = decodeHtml(header.group(1));
            if (shopName.isEmpty()) continue;

            String tag = unifyTag(shopName);
            if (watchedUnifiedTags != null && !watchedUnifiedTags.contains(tag)) continue;
            if (out.containsKey(tag)) continue;

            out.put(tag, parseShopBlock(shopName, blockHtml));
        }
        return out;
    }

    public static ShopSnapshot parseShopBlock(String shopName, String blockHtml) {
        Map<String, Entry> entries = new LinkedHashMap<>();
        if (blockHtml == null || blockHtml.isEmpty()) {
            return new ShopSnapshot(shopName, unifyTag(shopName), entries);
        }

        Matcher outerOpen = SHOP_AREA_OPEN.matcher(blockHtml);
        int cursor = outerOpen.find() ? outerOpen.end() : 0;
        int limit = blockHtml.length();
        Matcher token = DIV_TOKEN.matcher(blockHtml);

        String currentSection = "";
        String pendingBannerRate = "";
        String pendingProvider = null;

        while (token.find(cursor)) {
            String raw = token.group(0);
            if (raw.startsWith("<!--")) {
                cursor = token.end();
                continue;
            }
            if (raw.startsWith("</")) {
                // Closing tag of the outer .shop-area
                break;
            }
            if (raw.endsWith("/>")) {
                cursor = token.end();
                continue;
            }

            int childStart = token.end();
            int childEnd = findBalancedDivEnd(token, childStart, limit);
            if (childEnd < childStart) break;
            int innerEnd = blockHtml.lastIndexOf('<', childEnd - 1);
            String innerHtml = innerEnd >= childStart ? blockHtml.substring(childStart, innerEnd) : "";
            String cls = extractClassAttribute(raw);

            if (hasClass(cls, "type-area")) {
                currentSection = decodeHtml(stripTooltips(innerHtml));
                pendingProvider = null;
                pendingBannerRate = "";
            } else if (!"Hinweise".equalsIgnoreCase(currentSection)) {
                if (hasClass(cls, "item-name")) {
                    Matcher banner = DISCOUNT_BANNER.matcher(innerHtml);
                    String bannerRate = "";
                    String providerHtml = innerHtml;
                    if (banner.find()) {
                        bannerRate = decodeHtml(stripTooltips(banner.group(1)));
                        providerHtml = innerHtml.substring(0, banner.start()) + innerHtml.substring(banner.end());
                    }
                    pendingBannerRate = bannerRate;
                    pendingProvider = decodeHtml(stripTooltips(providerHtml));
                } else if (hasClass(cls, "item-value") && pendingProvider != null && !pendingProvider.isEmpty()) {
                    String value = decodeHtml(stripTooltips(innerHtml));
                    String effectiveRate = combineRate(pendingBannerRate, value);
                    String entryKey = currentSection + "|" + normalizeKey(pendingProvider);
                    Entry existing = entries.get(entryKey);
                    if (existing != null && !existing.rate.equals(effectiveRate)) {
                        // Preserve distinct duplicate rows within the same section (rare)
                        int idx = 2;
                        while (entries.containsKey(entryKey + "#" + idx)) idx++;
                        entries.put(entryKey + "#" + idx, new Entry(currentSection, pendingProvider, effectiveRate));
                    } else if (existing == null) {
                        entries.put(entryKey, new Entry(currentSection, pendingProvider, effectiveRate));
                    }
                    pendingProvider = null;
                    pendingBannerRate = "";
                }
            }

            cursor = childEnd;
        }

        return new ShopSnapshot(shopName, unifyTag(shopName), entries);
    }

    public static List<ChangeItem> diffSnapshots(ShopSnapshot previous, ShopSnapshot current, boolean onlyImprovements) {
        List<ChangeItem> changes = new ArrayList<>();
        if (current == null) return changes;
        Map<String, Entry> prevEntries = previous != null ? previous.entries : Collections.emptyMap();

        for (Map.Entry<String, Entry> e : current.entries.entrySet()) {
            String key = e.getKey();
            Entry curr = e.getValue();
            Entry prev = prevEntries.get(key);
            if (prev == null) {
                changes.add(new ChangeItem(ChangeKind.ADDED, curr.section, curr.provider, "", curr.rate));
            } else if (!prev.rate.equals(curr.rate)) {
                ChangeKind kind = classifyRateChange(prev.rate, curr.rate);
                changes.add(new ChangeItem(kind, curr.section, curr.provider, prev.rate, curr.rate));
            }
        }

        for (Map.Entry<String, Entry> e : prevEntries.entrySet()) {
            if (!current.entries.containsKey(e.getKey())) {
                Entry prev = e.getValue();
                changes.add(new ChangeItem(ChangeKind.REMOVED, prev.section, prev.provider, prev.rate, ""));
            }
        }

        if (onlyImprovements) {
            List<ChangeItem> filtered = new ArrayList<>();
            for (ChangeItem item : changes) {
                if (item.kind == ChangeKind.INCREASED || item.kind == ChangeKind.ADDED) {
                    filtered.add(item);
                }
            }
            changes = filtered;
        }

        changes.sort(Comparator
            .comparingInt((ChangeItem item) -> item.kind.sortOrder)
            .thenComparing(item -> item.provider.toLowerCase(Locale.ROOT)));
        return changes;
    }

    private static ChangeKind classifyRateChange(String oldRate, String newRate) {
        RateMetric oldMetric = parseRateMetric(oldRate);
        RateMetric newMetric = parseRateMetric(newRate);

        if (oldMetric.hasNumber && newMetric.hasNumber && !oldMetric.unit.isEmpty() && oldMetric.unit.equals(newMetric.unit)) {
            if (newMetric.number > oldMetric.number + 1e-9) return ChangeKind.INCREASED;
            if (newMetric.number < oldMetric.number - 1e-9) return ChangeKind.DECREASED;
            return ChangeKind.CHANGED;
        }
        if (isZeroOrAvailableOnly(oldRate) && newMetric.hasNumber && newMetric.number > 0) {
            return ChangeKind.INCREASED;
        }
        if (isZeroOrAvailableOnly(newRate) && oldMetric.hasNumber && oldMetric.number > 0) {
            return ChangeKind.DECREASED;
        }
        return ChangeKind.CHANGED;
    }

    private static boolean isZeroOrAvailableOnly(String rate) {
        if (rate == null || rate.trim().isEmpty()) return true;
        String clean = rate.trim().toLowerCase(Locale.ROOT).replace("*", "");
        return clean.equals("verfügbar") || clean.equals("0%") || clean.equals("0.0%") || clean.equals("0€");
    }

    private static RateMetric parseRateMetric(String rate) {
        if (rate == null || rate.isEmpty()) return new RateMetric(false, 0, "");
        String trimmed = rate.trim();
        Matcher numMatcher = PRIMARY_NUMBER.matcher(trimmed);
        if (!numMatcher.find()) {
            return new RateMetric(false, 0, "");
        }
        double value;
        try {
            value = Double.parseDouble(numMatcher.group(1).replace(',', '.'));
        } catch (NumberFormatException e) {
            return new RateMetric(false, 0, "");
        }
        String tail = trimmed.substring(numMatcher.end()).trim();
        String unit = "";
        if (tail.startsWith("%")) {
            unit = "%";
        } else if (tail.startsWith("€") || tail.toLowerCase(Locale.ROOT).startsWith("eur")) {
            unit = "€";
        } else if (tail.contains("-M-") || tail.toLowerCase(Locale.ROOT).contains("meile")) {
            unit = "M";
        }
        return new RateMetric(true, value, unit);
    }

    private static String combineRate(String bannerRate, String value) {
        String b = bannerRate != null ? bannerRate.trim() : "";
        String v = value != null ? value.trim() : "";
        if (b.isEmpty()) return v;
        if (v.isEmpty() || v.toLowerCase(Locale.ROOT).startsWith("verfügbar")) {
            return b;
        }
        if (v.equals(b)) return b;
        return b + " / " + v;
    }

    private static String stripTooltips(String html) {
        if (html == null || html.isEmpty()) return "";
        return TOOLTIP_SPAN.matcher(html).replaceAll("");
    }

    private static int findBalancedDivEnd(Matcher token, int startPos, int limit) {
        token.region(startPos, limit);
        int depth = 1;
        while (token.find()) {
            String raw = token.group(0);
            if (raw.startsWith("<!--")) continue;
            if (raw.startsWith("</")) {
                depth--;
            } else if (!raw.endsWith("/>")) {
                depth++;
            }
            if (depth == 0) return token.end();
        }
        return -1;
    }

    private static String extractClassAttribute(String openingTag) {
        Matcher m = CLASS_ATTR.matcher(openingTag);
        if (!m.find()) return "";
        if (m.group(1) != null) return m.group(1);
        if (m.group(2) != null) return m.group(2);
        return m.group(3) != null ? m.group(3) : "";
    }

    private static boolean hasClass(String classAttr, String target) {
        if (classAttr == null || classAttr.isEmpty()) return false;
        for (String part : classAttr.trim().split("\\s+")) {
            if (part.equals(target)) return true;
        }
        return false;
    }
}
