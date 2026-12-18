@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo ============================================
echo  DETENER TODA LA AUTOMATIZACION
echo ============================================
echo.

echo Enviando senal de parada al puente...
powershell -NoProfile -Command "try { Invoke-RestMethod -Method Post 'http://127.0.0.1:8788/api/stop' -TimeoutSec 8 | Out-Null } catch {}"
powershell -NoProfile -Command "Start-Sleep -Seconds 4"

echo Cerrando puente, runner y vigilante...
powershell -NoProfile -Command "$p=Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'watch-batch\.js|fb-runner\.js|puente\.js' }; foreach($x in $p){ Stop-Process -Id $x.ProcessId -Force -ErrorAction SilentlyContinue }"
powershell -NoProfile -Command "Start-Sleep -Seconds 2"

powershell -NoProfile -Command "Set-Content -Path 'scripts\fb-password-live.json' -Value '{}' -Encoding UTF8"

echo.
echo Verificacion:
powershell -NoProfile -Command "$p=Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'puente\.js|fb-runner\.js|watch-batch\.js' }; if($p){$p | ForEach-Object { Write-Host ('QUEDA PID '+$_.ProcessId) }} else { Write-Host 'Sin procesos de automatizacion.' }; foreach($port in 8787,8788){ if(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue){ Write-Host ('Puerto '+$port+' ABIERTO') } else { Write-Host ('Puerto '+$port+' cerrado') } }"
echo.
pause
