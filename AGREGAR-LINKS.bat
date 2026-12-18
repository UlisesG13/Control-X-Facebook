@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo ============================================
echo  AGREGAR LINKS A LA COLA DE FACEBOOK
echo ============================================
echo.
set /p "LINKS=Pega los links separados por espacio: "
if "%LINKS%"=="" (
  echo No escribiste links.
  pause
  exit /b 1
)

node scripts\fb-add-links.js %LINKS%
if errorlevel 1 (
  echo.
  echo No se pudieron agregar todos los links. Revisa el mensaje de arriba.
  pause
  exit /b 1
)

echo.
echo Los links quedaron en la cola.
echo - Si el lote no esta corriendo: usa INICIAR-LOTE.bat
echo - Si ya esta corriendo: tomara la cola en el siguiente ciclo
echo.
pause
