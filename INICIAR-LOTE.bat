@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "CHECK=0"
if /i "%~1"=="--check" set "CHECK=1"

echo ============================================
echo  INICIAR LOTE FACEBOOK
echo  Sin limite de Likes: todas las cuentas
echo ============================================
echo.

echo Verificando que no haya un lote activo...
powershell -NoProfile -Command "$p=Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'puente\.js|fb-runner\.js|watch-batch\.js|fb-monitor' }; if($p){$p | ForEach-Object { Write-Host ('PID '+$_.ProcessId+' '+$_.CommandLine) }; exit 1}"
if errorlevel 1 (
  echo.
  echo Ya hay un lote activo. Ejecuta DETENER-TODO.bat primero.
  pause
  exit /b 1
)

echo Verificando la cola...
node -e "const fs=require('fs');const q=JSON.parse(fs.readFileSync('scripts/fb-queue.json','utf8'));if(!q.length){console.error('La cola esta vacia.');process.exit(1)};console.log('Publicaciones en cola: '+q.length);"
if errorlevel 1 (
  echo.
  echo La cola esta vacia o no se pudo leer.
  pause
  exit /b 1
)

if "%CHECK%"=="1" (
  echo.
  echo CHEQUEO OK: no hay lote activo y la cola tiene publicaciones.
  pause
  exit /b 0
)

echo Sincronizando el lote actual...
node -e "const fs=require('fs');fs.copyFileSync('scripts/fb-queue.json','scripts/fb-batch-current.json');"
del /q "scripts\fb-ledger.json" "scripts\fb-ledger.csv" 2>nul
powershell -NoProfile -Command "Set-Content -Path 'scripts\fb-password-live.json' -Value '{}' -Encoding UTF8"

set "CX_ROLE=facebook"
set "CX_DEVICES_FILE=devices-facebook.json"
set "CX_MAX_SLOTS=20"
set "CX_BASE=http://127.0.0.1:8788"
set "CX_FB_GOAL=0"
set "CX_FB_FINAL_GOAL=0"
set "CX_FB_ROUNDS=8"
set "CX_FB_DEVICES=1-20"
set "CX_FB_CONC=20"
set "CX_FB_PER_DEVICE=-1"
set "CX_FB_PACE=0-0"
set "CX_FB_MAX_BATCH=50"
set "CX_FB_PASSWORD_WAIT_MS=60000"
set "CX_FB_WAIT_HOURS=12"
set "CX_WATCH_GOAL=0"
set "CX_FB_SKIP_PASSWORD="
set "CX_FB_CANARY="
set "CX_FB_ONLY_FILE="

echo Abriendo el puente...
start "Puente Facebook" cmd /k "node puente.js --no-open"

echo Esperando el puente en el puerto 8788...
powershell -NoProfile -Command "$ok=$false; for($i=0;$i -lt 45;$i++){ if(Get-NetTCPConnection -LocalPort 8788 -State Listen -ErrorAction SilentlyContinue){$ok=$true;break}; Start-Sleep -Seconds 1 }; if(-not $ok){exit 1}"
if errorlevel 1 (
  echo.
  echo El puente no abrio el puerto 8788. Revisa la ventana "Puente Facebook".
  pause
  exit /b 1
)

echo Abriendo runner, vigilante, monitor y watchdog ADB...
start "Runner Facebook" cmd /k "node scripts\fb-runner.js"
start "Vigilante Facebook" cmd /k "node scripts\watch-batch.js"
start "Monitor Facebook" cmd /k "node scripts\fb-monitor.js --sleep=100 --max-min=75"
start "Watchdog ADB" cmd /k "powershell -NoProfile -ExecutionPolicy Bypass -File scripts\adb-watchdog.ps1"

echo.
echo LOTE INICIADO (todas las cuentas, sin limite de Likes).
echo Ventanas abiertas: Puente, Runner, Vigilante, Monitor y Watchdog ADB.
echo Para detener todo: DETENER-TODO.bat
echo.
pause
