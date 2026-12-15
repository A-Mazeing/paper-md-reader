@echo off
rem Builds the helper, starts it and lets it start with Windows (current user only, no admin rights needed).
taskkill /im reader-fokus-helper.exe /f >nul 2>&1
call "%~dp0build.cmd"
if errorlevel 1 (
  echo Kompilieren fehlgeschlagen.
  pause
  exit /b 1
)
reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v PaperReaderFokus /t REG_SZ /d "\"%~dp0reader-fokus-helper.exe\"" /f >nul
start "" "%~dp0reader-fokus-helper.exe"
echo.
echo Fokus-Helfer installiert und gestartet (Schild-Symbol unten rechts in der Taskleiste).
echo Diesen Ordner nicht verschieben (sonst install.cmd erneut ausfuehren).
pause
