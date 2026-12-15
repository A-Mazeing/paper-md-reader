@echo off
taskkill /im reader-fokus-helper.exe /f >nul 2>&1
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v PaperReaderFokus /f >nul 2>&1
echo Fokus-Helfer entfernt.
pause
