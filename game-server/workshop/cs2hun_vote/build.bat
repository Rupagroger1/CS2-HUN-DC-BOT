@echo off
rem CS2 HUN – a pályaszavazó menü (cs2hun_vote) fordítása: dupla kattintással indítható (a részletek: build.ps1, README.md).
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build.ps1" %*
echo.
pause
