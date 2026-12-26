# Paper MD Reader

Notizen (Markdown) und Paper (PDF) nebeneinander lesen, Zitate automatisch gegen die PDFs prüfen, Paper von Claude zusammenfassen lassen und im Fokusmodus arbeiten.

**Online:** https://a-mazeing.github.io/paper-md-reader/ (Chrome, Edge oder Opera, wegen des Ordnerzugriffs)

## Aufbau

Reine statische Seite ohne Build-Schritt. Die Skripte sind normale `<script defer>`-Dateien, die sich einen globalen Bereich teilen und in dieser Reihenfolge laden:

| Datei | Inhalt |
|---|---|
| `index.html` | Seitengerüst und Dialoge (Fokus, Claude, Hilfe) |
| `css/app.css` | Gestaltung, helles und dunkles Farbschema |
| `js/core.js` | Hilfsfunktionen, Passwortsperre, Ordnerzugriff, PDF-Index, Seitenleiste |
| `js/panes.js` | Spalten: Dateien öffnen, Links in Notizen folgen, Notizen anzeigen |
| `js/pdf.js` | PDF-Ansicht (pdf.js), Markierungen und Notizen im PDF, Markdown-Export |
| `js/quotes.js` | Zitat-Prüfung: Volltextsuche, Auto-Prüfung mit Markern, Hervorheben im PDF |
| `js/checklist.js` | §-Zeichen vor Zitaten, Zitat-Checkliste als Spalte |
| `js/leseliste.js` | Paper als fertig abhaken, Leseliste importieren und als Spalte führen |
| `js/claude.js` | Zusammenfassung über die Claude API, geführter Lesemodus |
| `js/focus.js` | Fokusmodus: Dauer, Intervalle, Programm-Sperre über den Helfer |
| `js/spotify.js` | Spotify-Anmeldung, Playlist-Auswahl, Abspielen, Mini-Player |
| `js/dragdrop.js` | Ziehen & Ablegen: Dateien in Spalten, Ordner aus dem Explorer |
| `js/main.js` | Start der Seite |
| `helper/` | Windows-Helfer für die Programm-Sperre (C#, siehe `helper/README.md`) |

Eine neue Datei kommt vor `js/main.js` in die Liste am Ende von `index.html`. Nach jeder Änderung die Versionsnummer `?v=…` an den Skript- und CSS-Links in `index.html` erhöhen, sonst laden Browser alte Dateien aus dem Zwischenspeicher. Namen von Funktionen dürfen nicht mit Browser-Namen kollidieren (deshalb heißt das Öffnen einer Datei `openFile`, nicht `open`).

## Daten

- Ordner werden nur gelesen; Markierungen und Zusammenfassungen liegen in `.paper-reader-markierungen.json` und `.paper-reader-zusammenfassungen.json` im jeweiligen Ordner, Fertig-Häkchen in `.paper-reader-gelesen.json`, die Leseliste in `.paper-reader-leseliste.json` (linker Ordner) und im Browser.
- API-Key, Spotify-Anmeldung und Einstellungen bleiben im `localStorage` des Browsers.

## Lokal starten

```
python -m http.server 8765
```

dann http://localhost:8765/ öffnen.
