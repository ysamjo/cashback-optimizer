# Cashback-Optimizer Suite 1.6.0

Chrome öffnen: `chrome://extensions` → Entwicklermodus → **Entpackte Erweiterung laden** → diesen Ordner auswählen.

Das goldene Erweiterungssymbol in der Chrome-Toolbar anheften. Ein Klick darauf erkennt den aktuellen Shop und rendert die passenden Shop- und Gutschein-Karten direkt aus dem lokalen IndexedDB-Cache – inklusive Link-Anreicherung, MCC-Hinweis, Klappfunktion und direkt eingeblendeter Gutschein-Karten per Klick auf Rabatt-Bubbles. Ist für die aktuelle Seite kein Shop erkannt (kein `€`-Symbol an der Erweiterung), ist der Cursor beim Öffnen des Menüs automatisch im **Suchfeld** fokussiert, sodass sofort getippt werden kann. Über die integrierte **Schnellsuche** im Popup können alle 1.300+ unterstützten Shops und Gutscheine direkt durchsucht und aufgerufen werden. Das Zahnrad öffnet die Einstellungen.

Markiert man auf einer beliebigen Webseite Text (z. B. einen Shop-Namen), lässt sich per **Rechtsklick → „Im Cashback-Optimizer nach … suchen“** direkt ein neuer Tab mit dem passenden Filter öffnen.

Ein goldenes `€`-Badge am Symbol zeigt an, dass für den aktuellen Shop Cashback gefunden wurde. Die Einstellungen listen alle standardmäßig ausgeschlossenen Seiten auf.

Unter **Shop-Liste** in den Einstellungen stehen die Anzahl der geladenen Shops und das Alter der Liste. Wird ein Shop nicht erkannt, dort **Neu laden** drücken und die Shopseite aktualisieren. Hintergrund-Prüfungen nutzen `ETag`/`304 Not Modified`, sodass unveränderte Listen nicht erneut heruntergeladen werden. Wird ein Host nicht erkannt, lädt die Erweiterung die Liste zusätzlich selbst einmal frisch nach (höchstens alle 10 Minuten, persistent im lokalen Speicher gesperrt), damit neue Shops nicht bis zum Ablauf des 24-Stunden-Caches fehlen.

Unter **Anzeige** kann alternativ das bisherige Popup unten rechts auf der Webseite aktiviert werden.

Das bisherige Tampermonkey-Script deaktivieren, damit die Funktionen nicht doppelt ausgeführt werden. Nach Einstellungsänderungen offene Shopseiten neu laden.

Version 1.6.0: Android-App enthält jetzt eine integrierte Änderungs-Erkennung (`JobScheduler`, `ETag`/`304`, semantischer Raten-Diff ohne Tooltip-/Hinweise-Rauschen) mit Watchlist (11 vorbefüllte Shops), Änderungsverlauf, Glocke auf Shop-Karten, konfigurierbarem Intervall, „Nur Verbesserungen“-Filter und direkten Push-Benachrichtigungen.

Version 1.5.7: Gemeinsames `card-ui.js`-Modul (entfernt ~400 Zeilen Duplikate zwischen Browser-Popup und Android-App), persistente Revalidierungs-Sperrzeit und `ETag`/`304`-Caching im Service Worker, direkter Firefox-Berechtigungs-Banner beim Erststart, `node --test`-Unit-Tests, Android-Build in CI, Release-Packaging (`npm run package`), aktualisierte `PRIVACY.md` sowie Entfernung toter Android-Altlasten (`userscript.js` u. a.).

Version 1.5.6: Firefox-MV3-Erweiterung (`firefox/`, automatisch aus `chrome/` per `npm run sync:clients` erzeugt, Desktop & Firefox für Android) sowie Umstellung der Android-App auf dieselbe lokale IndexedDB-Karten-Engine (inkl. ETag-Caching, Offline-Modus, Touch-Tooltips, Gutscheinsuche und sofortigem Share-Sheet-/Widget-Start).

Version 1.5.5: Das Toolbar-Popup rendert die passenden Shop- und Gutschein-Karten direkt aus lokal gecachtem HTML (IndexedDB mit Stale-While-Revalidate) statt die komplette 1,6-MB-Seite pro Klick neu in einen Iframe zu laden — inklusive Link-Anreicherung, MCC-Hinweis, Klappfunktion und verknüpften Gutschein-Karten. Zusätzlich wurde ein Cache-Key-Mismatch in `content.js` sowie das `prehide`/`scrollToFilter`-Timing behoben.

Version 1.5.4: Ausschlüsse prüfen Domain und Pfad an der Host-Grenze (ein Eintrag wie `mydealz.de` trifft nicht mehr `notmydealz.de`). Antwortet die Shop-Seite mit deutlich weniger Shops als zuletzt, bleibt der alte Stand aktiv und die Einstellungen zeigen einen Hinweis. Userscript und Android-Asset sind auf derselben Version.

Version 1.5.3: Der Link-Enricher startet auf cashback-optimizer.de bereits am Ende des DOM-Aufbaus, speichert Shop-Namen pro Bereich zwischen und fügt Links in Zeitbudget-Batches ein. Die Android-App injiziert das Userscript beim ersten sichtbaren Seitenaufbau.

Version 1.5.2: Der MCC-Hinweis wählt die Textfarbe passend zum Header-Hintergrund (dunkel auf Gold, hell auf dunklen Headern).

Version 1.5.1: Der MCC-Hinweis sitzt rechtsbündig im Shop-Header, ist mit 9 px kleiner und nutzt ein dunkleres Braun für besseren Kontrast auf dem goldenen Header.

Version 1.5.0: Auf cashback-optimizer.de zeigt der Shop-Header den MCC-Code als kleinen Hinweis (z. B. eBay `MCC 5311`), sofern in `data/mcc-merchants.tsv` vorhanden. Bei Mehrfacheinträgen gewinnt der Online-Eintrag; exakte Namen haben Vorrang vor Aliasen. Pflege: `node tools/mcc-map.mjs` erzeugt die Map, `--report` zeigt Treffer/Lücken, `--check` vergleicht die drei Clients.

Version 1.4.9: Die Payback-Zeile verlinkt direkt auf den passenden PAYBACK-Shop (Shop-ID, z. B. 1&1 `lp731048`). Ohne eindeutige Zuordnung (Boohoo, Check24, Edeka) greift eine DuckDuckGo-Suche auf `site:payback.de/shop`, damit keine falsche Marke (z. B. boohooMAN) verlinkt wird. Die eBay-Erkennung schließt nur noch Anmelde-, Warenkorb- und Checkout-Subdomains aus.

Die PAYBACK-Zuordnung wird mit `node tools/payback-shop-ids.mjs` neu erzeugt. `--check` vergleicht die Map in Erweiterung, Userscript und Android-Asset; `--verify` prüft alle eingebetteten `lp…`-IDs gegen payback.de.

Version 1.4.7: Dynamische Link-Ergänzungen verarbeiten nur geänderte Überschriften, gebündelt in maximal 50 Elementen pro Browser-Frame.

Performance-/Regressionsprüfung (Ego Lite): `ego-browser nodejs < tools/verify-link-performance.mjs` aus dem Repository. Der Test vergleicht den Linker mit Commit `24bfc70` auf einer isolierten Testseite mit 1.300 Anbieterüberschriften. Bei zehn fremden DOM-Änderungen sinkt die Zahl erneut geprüfter Überschriften von 13.010 auf 0; dies ist eine Aufwandsmessung, keine Messung der gesamten Ladezeit. Geprüft werden außerdem neue Container, Text-Ersetzungen, entfernte Knoten und doppelte Links in Erweiterung, Userscript und Android-Asset.

## Entwicklung

`npm run verify` prüft ohne Netzwerk und ohne Browser: gleiche Versionsstände, MCC- und PAYBACK-Maps, Ausschlusslogik, Client-Sync (`firefox/` & `android/app/src/main/assets/local/`) sowie Unit-Tests. GitHub Actions führt das (inkl. Android-Build) bei jedem Push und Pull Request aus.

- `npm run generate:mcc` ersetzt die MCC-Map in `chrome/content.js` und `userscript/` aus `data/mcc-merchants.tsv` (anschließend `npm run sync:clients` ausführen).
- `npm run generate:payback` ersetzt die PAYBACK-IDs in `chrome/content.js` und `userscript/` (anschließend `npm run sync:clients` ausführen).
- `npm run package` erstellt Chrome-`.zip` und Firefox-`.xpi` (mit `--with-android` auch das Android-APK) in `releases/`.
- Browser-Tests: `ego-browser nodejs < tools/verify-extension.mjs` und `ego-browser nodejs < tools/verify-link-performance.mjs`.

## Datenschutz und Lizenz

- Datenschutzerklärung: [PRIVACY.md](../PRIVACY.md)
- Lizenzstatus: [LICENSE](../LICENSE) (eigene Ergänzungen, Rechte an den Original-Inhalten bei Tobias Loka).
