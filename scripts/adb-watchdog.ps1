# Watchdog ADB: cada N segundos revisa los endpoints y reconecta los que esten offline.
# Uso:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\adb-watchdog.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\adb-watchdog.ps1 -Minutes 80 -Ids 192.168.1.72:5555,192.168.1.73:5555
# Si no se pasa -Ids, vigila los equipos que esten conectados en `adb devices` al arrancar.
# Log: scripts\fb-adb-watchdog.log (solo escribe cuando reconecta o al terminar).
param(
  [int]$Minutes = 80,
  [int]$EverySeconds = 20,
  [string[]]$Ids = @(),
  [string]$Out = (Join-Path $PSScriptRoot 'fb-adb-watchdog.log')
)
$adb = if ($env:CX_ADB) { $env:CX_ADB } else { 'C:\Program Files (x86)\androids\tools\adb.exe' }
if (-not $Ids -or $Ids.Count -eq 0) {
  try {
    $raw = & $adb devices 2>$null
    $Ids = @()
    foreach ($line in $raw) { if ($line -match '^(\d+\.\d+\.\d+\.\d+:\d+)\s+device') { $Ids += $Matches[1] } }
  } catch {}
}
if (-not $Ids -or $Ids.Count -eq 0) {
  Write-Error 'adb-watchdog: sin endpoints (pasa -Ids host:puerto o conecta los equipos antes)'
  exit 1
}
$end = (Get-Date).AddMinutes($Minutes)
while ((Get-Date) -lt $end) {
  try {
    $raw = & $adb devices 2>$null
    $st = @{}
    foreach ($line in $raw) {
      if ($line -match '^(\d+\.\d+\.\d+\.\d+:\d+)\s+(\S+)') { $st[$Matches[1]] = $Matches[2] }
    }
    $bad = @()
    foreach ($d in $Ids) {
      if ($st[$d] -ne 'device') {
        $bad += $d
        & $adb connect $d 2>$null | Out-Null
      }
    }
    if ($bad.Count -gt 0) {
      Add-Content -Path $Out -Value ((Get-Date).ToUniversalTime().ToString('HH:mm:ss') + ' RECONECTADOS: ' + ($bad -join ', '))
    }
  } catch {}
  Start-Sleep -Seconds $EverySeconds
}
Add-Content -Path $Out -Value ((Get-Date).ToUniversalTime().ToString('HH:mm:ss') + ' watchdog fin')
