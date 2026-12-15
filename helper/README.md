# Fokus-Helfer für den Paper MD Reader (Windows)

Eine Webseite darf keine Programme sperren. Das übernimmt dieses kleine Programm. Es ist aus dem Helfer der Fokus-App abgeleitet.

- Es läuft im Hintergrund (Schild-Symbol in der Taskleiste) und nimmt nur Befehle vom Reader an (`https://a-mazeing.github.io`).
- Während einer Fokuszeit **minimiert** es gesperrte Programme, sobald sie nach vorne kommen. Es schließt nie etwas, es gehen also keine Daten verloren.
- Unten rechts zeigt es die Restzeit. Nach Ablauf endet die Sperre von selbst, auch wenn der Browser-Tab zu ist.
- Windows selbst (Startmenü, Taskleiste, Task-Manager) und dein Browser bleiben immer erlaubt.

## Installieren

1. Repo als ZIP laden: <https://github.com/A-Mazeing/paper-md-reader/archive/refs/heads/main.zip> und entpacken, z. B. nach `Dokumente\paper-reader-helfer`.
2. Im Ordner `helper` doppelt auf **`install.cmd`** klicken. Das Skript
   - kompiliert den Helfer mit dem C#-Compiler, der in Windows steckt (nichts zu installieren, keine Adminrechte),
   - startet ihn und trägt ihn in den Autostart ein.
3. Im Reader auf **◎ Fokus** klicken. Dort sollte „Helfer läuft“ stehen. Fragt der Browser, ob die Seite auf Geräte im lokalen Netzwerk zugreifen darf, bitte zulassen: Gemeint ist nur dieser Helfer auf deinem PC.

Den Ordner danach nicht verschieben, sonst `install.cmd` erneut ausführen.

**Aktualisieren** (z. B. für die Programm-Icons im Fokus-Dialog): neue ZIP laden, in denselben Ordner entpacken und `install.cmd` erneut ausführen. Das Skript beendet den alten Helfer selbst.

## Entfernen

`uninstall.cmd` beendet den Helfer und nimmt ihn aus dem Autostart. Danach kannst du den Ordner löschen.
