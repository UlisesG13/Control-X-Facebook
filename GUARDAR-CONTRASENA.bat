@echo off
chcp 65001 >nul
cd /d "%~dp0"
set /p CUENTA=Nombre exacto de la cuenta: 
node scripts\fb-password.js set "%CUENTA%"
echo.
pause
