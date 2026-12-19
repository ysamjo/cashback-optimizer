# Datenschutzerklärung – Cashback-Optimizer Extension

Stand: 2026-12-19

Die Erweiterung „Cashback-Optimizer Suite“ verarbeitet Daten nur lokal im
Browser. Es gibt kein Tracking, keine Analyse und keine Weitergabe an Dritte.

## Was gespeichert wird

- **Einstellungen** (aktiv, Anzeige, Firmenkürzel, Ausschlussliste) liegen in
  `chrome.storage.sync`. Chrome synchronisiert sie mit dem eigenen Google-Konto,
  wenn der Nutzer die Synchronisierung aktiviert hat.
- **Shop-Liste** (Shop-Namen von cashback-optimizer.de) und der Zeitpunkt des
  letzten Abrufs liegen in `chrome.storage.local`. Ein Hinweis auf eine
  unvollständige Antwort wird ebenfalls lokal gespeichert.
- Es werden keine Verlaufsdaten, keine Formulardaten und keine Klarnamen
  gespeichert.

## Was übertragen wird

- Beim Abruf der Shop-Liste und beim Nachladen von Links wird
  `https://cashback-optimizer.de/` ohne Anmeldedaten (`credentials: omit`)
  abgerufen. Dabei wird die IP-Adresse wie bei jedem Webseitenbesuch an den
  Server übertragen.
- Es werden keine Daten an andere Server gesendet. Ausgenommene Seiten werden
  nicht abgerufen.

## Berechtigungen

- `storage`: Einstellungen und Shop-Liste speichern.
- `activeTab`: Infos zum aktuell geöffneten Tab lesen, wenn das Popup offen ist.
- `tabs`: Tab-URLs lesen, um das goldene `€`-Badge für erkannte Shops zu setzen.
  Die URLs werden nur im Speicher ausgewertet und nicht gespeichert.
- `contextMenus`: Eintrag „Im Cashback-Optimizer nach … suchen“ anbieten.
- `host_permissions` für `cashback-optimizer.de`: Shop-Liste und Links von der
  Seite laden.

## Kontakt

Fragen oder Wünsche zur Datenverarbeitung: bitte ein Issue im Repository
`github.com/ysamjo/cashback-optimizer` öffnen.
