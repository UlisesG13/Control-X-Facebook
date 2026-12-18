@echo off
chcp 65001 >nul
cd /d "%~dp0"
node scripts\fb-password.js pending
echo.
pause
