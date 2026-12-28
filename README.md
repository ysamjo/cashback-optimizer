# Cashback-Optimizer Suite

Eigene Ergänzungen zur Website [cashback-optimizer.de](https://cashback-optimizer.de) als **Chrome-Erweiterung**, **Firefox-Erweiterung** (Desktop & Android), **Android-App** und **Userscript**.

## Funktionen

- **Sofortiges Karten-Rendering:** Alle Shop- und Gutschein-Karten werden lokal in `IndexedDB` zwischengespeichert und per `ETag`/`304 Not Modified` (Stale-While-Revalidate) aktualisiert – ohne 1,6-MB-Seitenreload pro Klick und in der Android-App auch offline nutzbar.
- **Erkennung & Suche:** Goldenes `€`-Badge auf erkannten Shopseiten, Schnellsuche über 1.300+ Shops **und** Gutscheine sowie direktes Einblenden verknüpfter Gutschein-Karten per Klick auf Rabatt-Bubbles.
- **Link-Anreicherung & MCC:** Direkte **PAYBACK**-Shop-Links (`451` gemappte Shops), Firmenkürzel-Unterstützung (Corporate Benefits, `benefits.me`, `meinebenefits.de`) und **MCC-Hinweis** im Shop-Header (`65` Händler).
- **Android-Extras:** Integrierte **Änderungs-Erkennung mit Push-Benachrichtigungen** (Watchlist mit 11 vorbefüllten Shops, semantischer Raten-Diff ohne Tooltip-Rauschen, „Nur Verbesserungen“-Filter, konfigurierbares Prüfintervall per `JobScheduler`, Test-Push), Share-Sheet-Shop-Erkennung (Links & Text), Homescreen-Schnellsuche-Widget, Touch-Tooltips und saubere Zurück-Navigation.

## Ordner & Architektur

- `chrome/` – Chrome-Erweiterung (Manifest V3) und **Single Source of Truth** für `card-store.js`, `card-ui.js` und `content.js` (`enricher.js`). Details in [chrome/README.md](chrome/README.md).
- `firefox/` – Firefox-Erweiterung (Manifest V3, Desktop & Firefox für Android), automatisch aus `chrome/` synchronisiert. Details in [firefox/README.md](firefox/README.md).
- `android/` – Native Android-App mit lokaler Karten-Engine im WebView (`appassets.androidplatform.net`), `ETag`-Disk-Cache, Hintergrund-Änderungs-Erkennung mit Push (`JobScheduler`), Share-Sheet und Widget.
- `userscript/` – Tampermonkey-Skript für den direkten Browser-Einsatz.
- `data/` – MCC-Händlertabelle (`mcc-merchants.tsv`).
- `tools/` – Client-Sync, Release-Packaging, MCC-/PAYBACK-Generatoren, Ausschluss-, Unit- und Browser-Tests.
- `releases/` – Lokale Release-Pakete (`.zip`, `.xpi`, `.apk`; per `.gitignore` ausgeschlossen).

## Installation

- **Chrome:** `chrome://extensions` → Entwicklermodus → **Entpackte Erweiterung laden** → `chrome/` wählen.
- **Firefox (Test):** `about:debugging#/runtime/this-firefox` → **Temporäres Add-on laden…** → `firefox/manifest.json` wählen (dauerhaft: signiertes `.xpi`, siehe [firefox/README.md](firefox/README.md)).
- **Android:** `cd android && ./gradlew assembleDebug` und per `adb install -r android/app/build/outputs/apk/debug/app-debug.apk` installieren.
- **Userscript:** `userscript/cashback-optimizer.user.js` in Tampermonkey installieren.

## Entwicklung, Prüfen & Paketieren

```bash
npm run verify                    # Versionen, Maps, Ausschlüsse, Sync & Unit-Tests
npm run sync:clients              # chrome/ → firefox/ & android/app/src/main/assets/local/
npm run package                   # Chrome-.zip & Firefox-.xpi in releases/
npm run package -- --with-android # zusätzlich Android-Debug-APK bauen & kopieren
```

`npm run verify` läuft ohne Netzwerk und ohne Browser, auch in GitHub Actions
(`.github/workflows/verify.yml`, zusätzlich mit Android-Gradle-Build).

Maps aktualisieren (benötigt Netzwerk zu cashback-optimizer.de und payback.de;
anschließend `npm run sync:clients` ausführen):

```bash
npm run generate:mcc
npm run generate:payback
```

## Lizenz und Datenschutz

- Lizenz: siehe [LICENSE](LICENSE). Die Original-Inhalte von cashback-optimizer.de (Tobias Loka) stehen unter keiner veröffentlichten Lizenz.
- Datenschutz (Browser-Erweiterungen & Android-App): siehe [PRIVACY.md](PRIVACY.md).
