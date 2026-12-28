# Cashback Optimizer Monorepo

Eigene Ergänzungen zur Website [cashback-optimizer.de](https://cashback-optimizer.de):
Chrome-Erweiterung, Userscript und Android-App.

## Ordner

- `chrome/` – Chrome-Erweiterung (Manifest V3, Quelle für Firefox & Android-Karten-Engine). Details in `chrome/README.md`.
- `firefox/` – Firefox-Erweiterung (Manifest V3, Desktop & Android; erzeugt mit `npm run sync:clients`). Details in `firefox/README.md`.
- `userscript/` – Tampermonkey-Skript für den direkten Browser-Einsatz.
- `android/` – Android-App (lokale Karten-Engine mit IndexedDB + ETag-Sync, Share-Sheet & Widget).
- `data/` – MCC-Händlertabelle als Quelle für die MCC-Map.
- `tools/` – Sync, Packaging, Maps, Ausschlusslogik, Unit- und Browser-Tests.
- `releases/` – Paketierte Chrome-`.zip`, Firefox-`.xpi` und Android-`.apk` (nicht in Git).

## Prüfen & Paketieren

```bash
npm run verify
npm run package
```

`npm run verify` prüft Versionsstände, MCC- und PAYBACK-Maps, Ausschlusslogik,
Client-Sync (`firefox/` & `android/assets/local/`) sowie die Unit-Tests. Läuft
ohne Netzwerk und ohne Browser, auch in GitHub Actions (`.github/workflows/verify.yml`,
inkl. Android-Gradle-Build).

Maps neu erzeugen (braucht Netzwerk zu cashback-optimizer.de und payback.de):

```bash
npm run sync:clients
npm run generate:mcc
npm run generate:payback
```

## Lizenz und Datenschutz

- Lizenz: siehe [LICENSE](LICENSE). Die Original-Inhalte von cashback-optimizer.de
  (Tobias Loka) stehen unter keiner veröffentlichten Lizenz.
- Datenschutz der Erweiterung: siehe [PRIVACY.md](PRIVACY.md).
