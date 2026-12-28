# Datenschutzerklärung – Cashback-Optimizer Suite

Stand: 2026-12-29

Die Cashback-Optimizer Suite (Chrome-Erweiterung, Firefox-Erweiterung und
Android-App) verarbeitet Daten ausschließlich lokal auf dem jeweiligen Gerät.
Es gibt kein Tracking, keine Analyse und keine Weitergabe an Dritte.

## Was lokal gespeichert wird

- **Einstellungen** (aktiv, Anzeige, Firmenkürzel, Ausschlussliste) liegen in
  den Browser-Erweiterungen in `chrome.storage.sync` (synchronisiert über das
  eigene Browser-Konto, sofern aktiviert). In der Android-App liegen
  Einstellungen und Suchverlauf lokal in `localStorage` bzw.
  `SharedPreferences`.
- **Shop- und Gutschein-Karten** von `cashback-optimizer.de` liegen lokal in
  `IndexedDB` (`cb_optimizer_cards_db`). Zusätzlich werden Metadaten wie
  Shop-Namen, Cache-Zeitpunkt, `ETag`, Revalidierungs-Sperrzeit
  (`cb_optimizer_last_revalidate`) und ggf. ein Hinweis auf eine unvollständige
  Antwort in `chrome.storage.local` gespeichert.
- **Android-Disk-Cache & Watchlist:** Die App legt die abgerufene HTML-Katalogseite unter `cacheDir/catalog.html` (inkl. `ETag`) sowie die Watchlist, Basisstände und den Änderungsverlauf lokal unter `filesDir/watch_state.json` ab, um offline nutzbar zu sein und Shop-Änderungen per `304 Not Modified` / semantischem Diff zu erkennen.
- Über das Android-**Share-Sheet** geteilter Text (Links/Titel) wird nur im
  Speicher zur lokalen Shop-Erkennung ausgewertet und nicht übertragen.
- Es werden keine Verlaufsdaten, keine Formulardaten, keine Cookies und keine
  Klarnamen gespeichert.

## Was übertragen wird

- Zum Aktualisieren der Shop- und Gutschein-Liste wird ausschließlich
  `https://cashback-optimizer.de/` ohne Anmeldedaten (`credentials: omit` bzw.
  deaktivierte Cookies in der Android-App) abgerufen, ggf. mit einem
  `If-None-Match`-Header (`ETag`). Dabei wird die IP-Adresse wie bei jedem
  Webseitenbesuch an den Server übertragen.
- Es werden keine Daten an andere Server gesendet. Ausgenommene Seiten werden
  nicht abgerufen.

## Berechtigungen

- `storage`: Einstellungen, Shop-Liste und Cache-Metadaten speichern.
- `activeTab`: Infos zum aktuell geöffneten Tab lesen, wenn das Popup offen ist.
- `tabs`: Tab-URLs lesen, um das goldene `€`-Badge für erkannte Shops zu setzen.
  Die URLs werden nur im Speicher ausgewertet und nicht gespeichert.
- `contextMenus`: Eintrag „Im Cashback-Optimizer nach … suchen“ anbieten.
- Host-Berechtigung für `cashback-optimizer.de`: Shop- und Gutschein-Karten von
  der Seite laden (in Firefox MV3 optional und einmalig per Klick freizugeben).
- Android `INTERNET`: Katalogdaten von `cashback-optimizer.de` abrufen.
- Android `POST_NOTIFICATIONS` & `RECEIVE_BOOT_COMPLETED`: Lokale Push-Benachrichtigungen bei Änderungen beobachteter Shops sowie Fortsetzen der geplanten Hintergrundprüfung nach einem Neustart.

## Kontakt

Fragen oder Wünsche zur Datenverarbeitung: bitte ein Issue im Repository
`github.com/ysamjo/cashback-optimizer` öffnen.
