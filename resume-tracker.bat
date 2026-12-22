@echo off
cd /d "%~dp0"
echo Starting Star Cineplex tracker with the saved setup...
node tracker-tui.mjs --resume
echo.
echo Tracker stopped. Press any key to close this window.
pause >nul
