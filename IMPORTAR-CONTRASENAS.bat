@echo off
chcp 65001 >nul
cd /d "%~dp0"
if "%~1"=="" (
  set /p ARCHIVO=Ruta del archivo TXT: 
) else (
  set "ARCHIVO=%~1"
)
node scripts\fb-password.js import "%ARCHIVO%"
echo.
pause
