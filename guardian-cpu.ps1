param(
  [int]$Port = 8788,
  [int]$High = 85,
  [int]$Low = 70,
  [string]$LogFile
)

if (-not $LogFile) { $LogFile = Join-Path $PSScriptRoot 'guardian-cpu.log' }
$base = "http://127.0.0.1:$Port"

function Log($msg) {
  $line = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $msg
  try { Add-Content -Path $LogFile -Value $line -Encoding UTF8 } catch {}
}

Log "guardian inicio puerto=$Port high=$High low=$Low"
$highCount = 0
$lowCount = 0
$downCount = 0

while ($true) {
  Start-Sleep -Seconds 2
  try {
    $s = Invoke-RestMethod -Uri "$base/api/status" -TimeoutSec 3
    $downCount = 0
  } catch {
    $downCount++
    if ($downCount -ge 30) { Log 'puente no responde; guardian termina'; break }
    continue
  }

  if (-not $s.running) {
    $highCount = 0
    $lowCount = 0
    continue
  }

  $cpu = 0
  try {
    $cpu = [math]::Round((Get-CimInstance Win32_Processor |
      Measure-Object -Property LoadPercentage -Average).Average)
  } catch {}

  if ($cpu -ge $High) {
    $highCount++
    $lowCount = 0
  } else {
    $highCount = 0
    if ($cpu -le $Low) { $lowCount++ } else { $lowCount = 0 }
  }

  if ($highCount -ge 2 -and -not $s.paused) {
    try {
      Invoke-RestMethod -Method Post -Uri "$base/api/pause" -TimeoutSec 3 | Out-Null
      Log "PAUSA cpu=$cpu"
    } catch {}
    $highCount = 0
  } elseif ($lowCount -ge 3 -and $s.paused) {
    try {
      Invoke-RestMethod -Method Post -Uri "$base/api/resume" -TimeoutSec 3 | Out-Null
      Log "REANUDA cpu=$cpu"
    } catch {}
    $lowCount = 0
  }
}
