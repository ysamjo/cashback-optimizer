# Cashback-Optimizer Suite 1.5.7 (Firefox)

Abgeleitet aus [chrome/](../chrome/) via `npm run sync:clients`. Keine manuelle Bearbeitung in diesem Ordner – Änderungen immer in `chrome/` vornehmen und anschließend `npm run sync:clients` ausführen.

## Temporär testen (Desktop)

1. In Firefox `about:debugging#/runtime/this-firefox` öffnen.
2. **Temporäres Add-on laden…** klicken und `firefox/manifest.json` auswählen.
3. Beim ersten Öffnen oben im Popup im Hinweis-Banner auf **Erlauben** klicken (Firefox MV3 behandelt Host-Berechtigungen standardmäßig als optional).

## Dauerhaft installieren (Desktop & Firefox für Android)

Firefox lädt unsignierte Erweiterungen dauerhaft nur nach Signierung über AMO (auch als *Unlisted* / Eigenverteilung kostenlos möglich). Paket erzeugen:

```bash
npm run package
# erzeugt releases/cashback-optimizer-firefox-1.5.7.xpi
# alternativ mit Mozilla-Tooling:
npx web-ext build --source-dir firefox --artifacts-dir releases
```

Das erzeugte `.xpi` anschließend im Mozilla Add-on Developer Hub signieren (oder per `web-ext sign`).

## Unterschiede zu Chrome

- `background.scripts: ["card-store.js", "background.js"]` statt `service_worker`.
- `browser_specific_settings.gecko` & `gecko_android` (`strict_min_version: 121.0`).
- Automatische Berechtigungs-Rückfrage im Popup, falls `cashback-optimizer.de` noch nicht freigegeben wurde.
