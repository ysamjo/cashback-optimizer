package de.stegmann.cashbackoptimizer;

import org.junit.Test;

import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

public class ShopChangeDetectorTest {

    private static final String SAMPLE_OLD =
        "<div class=\"shops\">" +
        "  <div class=\"shop-area\">" +
        "    <div class=\"shop-area-header filter-tag\">Otto</div>" +
        "    <div class=\"type-area\">Rabatt</div>" +
        "    <div class=\"item-name\">Unidays</div>" +
        "    <div class=\"item-value\">verfügbar</div>" +
        "    <div class=\"type-area\">Gutscheine</div>" +
        "    <div class=\"item-name\">TopCashback</div>" +
        "    <div class=\"item-value\">8%</div>" +
        "    <div class=\"item-name\"><div class=discountBanner onclick=\"displayAndScroll('BestChoice Aktion')\">5%</div>BestChoice Aktion</div>" +
        "    <div class=\"item-value\"><div class=\"hover-text\">verfügbar<span class=\"tooltip-text\" id=\"right\">Gutscheinwerte: 5€-100€</span></div></div>" +
        "    <div class=\"type-area\">Cashback</div>" +
        "    <div class=\"item-name\">Shoop</div>" +
        "    <div class=\"item-value\">4.5%</div>" +
        "    <div class=\"type-area\">Hinweise</div>" +
        "    <div class=\"item-span\">Alter Hinweistext ohne Raten.</div>" +
        "  </div>" +
        "  <div class=\"shop-area\">" +
        "    <div class=\"shop-area-header filter-tag\">Amazon</div>" +
        "    <div class=\"type-area\">Rabatt</div>" +
        "    <div class=\"item-name\">Studentbeans</div>" +
        "    <div class=\"item-value\"><50%</div>" +
        "    <div class=\"type-area\">Gutscheine</div>" +
        "    <div class=\"item-name\"><div class=discountBanner onclick=\"displayAndScroll('Wunschgutschein')\"><1%</div>Wunschgutschein</div>" +
        "    <div class=\"item-value\"><div class=\"hover-text\">verfügbar*<span class=\"tooltip-text\" id=\"right\">Gutscheinwerte: 5€-100€</span></div></div>" +
        "    <div class=\"type-area\">Cashback</div>" +
        "    <div class=\"item-name\">Dealwise (ING)</div>" +
        "    <div class=\"item-value\"><12%</div>" +
        "  </div>" +
        "</div>";

    @Test
    public void parsesUnquotedDiscountBannerAndUnescapedLessThan() {
        Set<String> watched = new HashSet<>(Arrays.asList("OTTO", "AMAZON"));
        Map<String, ShopChangeDetector.ShopSnapshot> snaps =
            ShopChangeDetector.extractWatchedSnapshots(SAMPLE_OLD, watched);

        assertEquals(2, snaps.size());
        ShopChangeDetector.ShopSnapshot otto = snaps.get("OTTO");
        assertNotNull(otto);
        assertEquals("5%", otto.entries.get("Gutscheine|bestchoiceaktion").rate);
        assertEquals("8%", otto.entries.get("Gutscheine|topcashback").rate);

        ShopChangeDetector.ShopSnapshot amazon = snaps.get("AMAZON");
        assertNotNull(amazon);
        assertEquals("<50%", amazon.entries.get("Rabatt|studentbeans").rate);
        assertEquals("<1%", amazon.entries.get("Gutscheine|wunschgutschein").rate);
        assertEquals("<12%", amazon.entries.get("Cashback|dealwiseing").rate);
    }

    @Test
    public void ignoresTooltipAndHinweiseNoiseAndReordering() {
        String noisy =
            "<div class=\"shop-area\">" +
            "  <div class=\"shop-area-header filter-tag\">Otto</div>" +
            "  <div class=\"type-area\">Cashback</div>" +
            "  <div class=\"item-name\">Shoop</div>" +
            "  <div class=\"item-value\">4.5%</div>" +
            "  <div class=\"type-area\">Gutscheine</div>" +
            "  <div class=\"item-name\"><div class=discountBanner onclick=\"displayAndScroll('BestChoice Aktion')\">5%</div>BestChoice Aktion</div>" +
            "  <div class=\"item-value\"><div class=\"hover-text\">verfügbar<span class=\"tooltip-text\">Gutscheinwerte: 5€-500€ (NEU!)</span></div></div>" +
            "  <div class=\"item-name\">TopCashback</div>" +
            "  <div class=\"item-value\">8%</div>" +
            "  <div class=\"type-area\">Rabatt</div>" +
            "  <div class=\"item-name\">Unidays</div>" +
            "  <div class=\"item-value\">verfügbar</div>" +
            "  <div class=\"type-area\">Hinweise</div>" +
            "  <div class=\"item-span\">Komplett neuer Hinweistext!</div>" +
            "</div>";

        ShopChangeDetector.ShopSnapshot prev =
            ShopChangeDetector.extractWatchedSnapshots(SAMPLE_OLD, Set.of("OTTO")).get("OTTO");
        ShopChangeDetector.ShopSnapshot curr =
            ShopChangeDetector.extractWatchedSnapshots(noisy, Set.of("OTTO")).get("OTTO");

        List<ShopChangeDetector.ChangeItem> diff = ShopChangeDetector.diffSnapshots(prev, curr, false);
        assertTrue("Expected no diff on tooltip/hinweise/reorder noise, got: " + diff.size(), diff.isEmpty());
    }

    @Test
    public void classifiesIncreaseDecreaseAddedRemovedAndCrossUnit() {
        String updated =
            "<div class=\"shop-area\">" +
            "  <div class=\"shop-area-header filter-tag\">Otto</div>" +
            "  <div class=\"type-area\">Gutscheine</div>" +
            "  <div class=\"item-name\">TopCashback</div>" +
            "  <div class=\"item-value\">9.8%</div>" +
            "  <div class=\"item-name\"><div class=discountBanner onclick=\"displayAndScroll('BestChoice Aktion')\">3%</div>BestChoice Aktion</div>" +
            "  <div class=\"item-value\">verfügbar</div>" +
            "  <div class=\"item-name\">iGraal</div>" +
            "  <div class=\"item-value\">6%</div>" +
            "  <div class=\"type-area\">Cashback</div>" +
            "  <div class=\"item-name\">Shoop</div>" +
            "  <div class=\"item-value\">15€</div>" +
            "</div>";

        ShopChangeDetector.ShopSnapshot prev =
            ShopChangeDetector.extractWatchedSnapshots(SAMPLE_OLD, Set.of("OTTO")).get("OTTO");
        ShopChangeDetector.ShopSnapshot curr =
            ShopChangeDetector.extractWatchedSnapshots(updated, Set.of("OTTO")).get("OTTO");

        List<ShopChangeDetector.ChangeItem> all = ShopChangeDetector.diffSnapshots(prev, curr, false);
        assertEquals(5, all.size());
        assertEquals(ShopChangeDetector.ChangeKind.INCREASED, all.get(0).kind);
        assertEquals("TopCashback", all.get(0).provider);
        assertEquals(ShopChangeDetector.ChangeKind.ADDED, all.get(1).kind);
        assertEquals("iGraal", all.get(1).provider);
        assertEquals(ShopChangeDetector.ChangeKind.CHANGED, all.get(2).kind);
        assertEquals("Shoop", all.get(2).provider);
        assertEquals(ShopChangeDetector.ChangeKind.DECREASED, all.get(3).kind);
        assertEquals("BestChoice Aktion", all.get(3).provider);
        assertEquals(ShopChangeDetector.ChangeKind.REMOVED, all.get(4).kind);
        assertEquals("Unidays", all.get(4).provider);

        List<ShopChangeDetector.ChangeItem> onlyBetter = ShopChangeDetector.diffSnapshots(prev, curr, true);
        assertEquals(2, onlyBetter.size());
        assertEquals("↑ TopCashback (Gutscheine): 8% → 9.8%", onlyBetter.get(0).formatLine());
        assertEquals("+ iGraal (Gutscheine): 6%", onlyBetter.get(1).formatLine());
    }

    @Test
    public void jsonRoundTripPreservesSnapshotAndEvent() throws Exception {
        ShopChangeDetector.ShopSnapshot snap =
            ShopChangeDetector.extractWatchedSnapshots(SAMPLE_OLD, Set.of("AMAZON")).get("AMAZON");
        ShopChangeDetector.ShopSnapshot restored = ShopChangeDetector.ShopSnapshot.fromJson(snap.toJson());
        assertEquals(snap.name, restored.name);
        assertEquals(snap.entries.size(), restored.entries.size());
        assertEquals("<1%", restored.entries.get("Gutscheine|wunschgutschein").rate);

        ShopChangeDetector.ChangeEvent event = new ShopChangeDetector.ChangeEvent(
            "evt-1",
            "Otto",
            123456L,
            List.of(new ShopChangeDetector.ChangeItem(
                ShopChangeDetector.ChangeKind.INCREASED, "Gutscheine", "TopCashback", "8%", "9.8%"
            ))
        );
        ShopChangeDetector.ChangeEvent eventCopy = ShopChangeDetector.ChangeEvent.fromJson(event.toJson());
        assertEquals("evt-1", eventCopy.id);
        assertEquals("Otto", eventCopy.shopName);
        assertEquals(123456L, eventCopy.timestamp);
        assertEquals(1, eventCopy.items.size());
        assertEquals("↑ TopCashback (Gutscheine): 8% → 9.8%", eventCopy.items.get(0).formatLine());
    }

    @Test
    public void decodeHtmlHandlesSinglePassAndUmlauts() {
        assertEquals("&lt;test&gt; Müller & Söhne", ShopChangeDetector.decodeHtml("&amp;lt;test&amp;gt; M&uuml;ller &amp; S&ouml;hne"));
        assertEquals("<50%", ShopChangeDetector.decodeHtml("<50%"));
        assertEquals("€ 10", ShopChangeDetector.decodeHtml("&euro;&nbsp;10"));
    }
}
