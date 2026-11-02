# q5_bridge_smoke.ps1 - Q5 evidence script for the /settings web page (ui-task)
#
# What it does (reusable, one command):
#   1. If 127.0.0.1:8791 is already listening, reuse that bridge (never kills it).
#      Otherwise start a temporary bridge (portable-node/node.exe core/bridge_server.js)
#      with a 25s come-up guard, like the round-6 manual procedure.
#   2. GET /settings smoke: expect HTTP 200 + body contains id="form".
#   3. Run ui-task/scripts/ui_check.js (bridge online -> the /settings smoke item is
#      active, full PASS expected) and capture its output + exit code.
#   4. If WE started the bridge: kill it including the bridge_https child (8792) and
#      verify both ports are free.
#   5. Write machine-readable evidence to ui-task/evidence/q5_bridge_smoke.json.
#
# Usage (from anywhere):
#   powershell -NoProfile -ExecutionPolicy Bypass -File ui-task\scripts\q5_bridge_smoke.ps1
#
# Exit code: 0 = smoke 200 AND ui_check exit 0; 1 = anything else.
# NOTE: .ps1 must stay UTF-8 with BOM (PowerShell 5.1 reads no-BOM as ANSI).

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot) # ui-task\scripts -> project root
Set-Location $Root

# node writes UTF-8; force PS to decode the pipe as UTF-8 (avoids CP936 mojibake in evidence)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8  # PS5.1: native stdout decode codepage

function Test-Port([int]$Port) {
  try {
    $tcp = New-Object System.Net.Sockets.TcpClient
    $tcp.Connect("127.0.0.1", $Port)
    $tcp.Close()
    return $true
  } catch {
    return $false
  }
}

# Pick the same node the autostart vbs would use (bundled portable-node first).
$NodeExe = Join-Path $Root "portable-node/node.exe"
if (-not (Test-Path $NodeExe)) { $NodeExe = "node" }

$OutLog = Join-Path $Root "logs/q5_bridge_smoke.out.log"
$ErrLog = Join-Path $Root "logs/q5_bridge_smoke.err.log"
$EvidenceDir = Join-Path $Root "ui-task/evidence"
$EvidenceFile = Join-Path $EvidenceDir "q5_bridge_smoke.json"

$startedOurs = $false
$BridgePid = 0
$CleanedUp = $false
try {
  # ---------- 1. bring up (or reuse) the bridge ----------
  if (Test-Port 8791) {
    Write-Host "Q5: bridge already listening on 8791 - reusing it, will NOT kill it."
  } else {
    $CoreDir = Join-Path -Path $Root -ChildPath 'core'
    $BridgeCmd = [string[]]@(Join-Path -Path $CoreDir -ChildPath 'bridge_server.js')
    $BridgeProc = Start-Process -FilePath $NodeExe `
      -ArgumentList $BridgeCmd[0] `
      -WorkingDirectory $Root -WindowStyle Hidden -PassThru `
      -RedirectStandardOutput $OutLog -RedirectStandardError $ErrLog
    $BridgePid = $BridgeProc.Id
    $startedOurs = $true
    Write-Host ("Q5: temporary bridge started (pid {0}) with 25s come-up guard." -f $BridgePid)

    $deadline = (Get-Date).AddSeconds(25)
    while (-not (Test-Port 8791)) {
      if ((Get-Date) -gt $deadline) {
        throw "Q5: bridge did not come up within 25s (guard tripped). Logs: $OutLog / $ErrLog"
      }
      if ($BridgeProc.HasExited) {
        throw ("Q5: bridge process exited early (exit code {0}). Logs: $OutLog / $ErrLog" -f $BridgeProc.ExitCode)
      }
      Start-Sleep -Milliseconds 300
    }
    Write-Host "Q5: bridge ready on 8791."
  }

  # ---------- 2. /settings smoke ----------
  $Smoke = [pscustomobject]@{ status = 0; hasForm = $false; pageBytes = 0; error = "" }
  try {
    $resp = Invoke-WebRequest -Uri "http://127.0.0.1:8791/settings" -UseBasicParsing -TimeoutSec 10
    $Smoke = [pscustomobject]@{
      status     = [int]$resp.StatusCode
      hasForm    = ($resp.Content -match 'id="form"')
      pageBytes  = $resp.Content.Length
      error      = ""
    }
  } catch {
    $Smoke = [pscustomobject]@{
      status     = 0
      hasForm    = $false
      pageBytes  = 0
      error      = ("GET /settings failed: {0}" -f $_.Exception.Message)
    }
  }
  Write-Host ("Q5: /settings smoke -> HTTP {0}, form={1}, bytes={2}{3}" -f $Smoke.status, $Smoke.hasForm, $Smoke.pageBytes, $(if ($Smoke.error) { " (" + $Smoke.error + ")" } else { "" }))

  # ---------- 3. ui_check full items (bridge online => live smoke item active) ----------
  $UiCheckLines = & $NodeExe "ui-task/scripts/ui_check.js" 2>&1
  $UiCheckExit = $LASTEXITCODE
  foreach ($line in $UiCheckLines) { Write-Host "    " $line }
  Write-Host ("Q5: ui_check exit = {0}" -f $UiCheckExit)

  # ---------- 4. kill the bridge we started (incl. bridge_https child on 8792) ----------
  $Killed = $null
  if ($startedOurs) {
    # children first (bridge_https.js is spawned by the parent node process)
    $children = Get-CimInstance Win32_Process -Filter "ParentProcessId = '$BridgePid'" -ErrorAction SilentlyContinue
    foreach ($c in $children) {
      Stop-Process -Id $c.ProcessId -Force -ErrorAction SilentlyContinue
    }
    Stop-Process -Id $BridgePid -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 800
    # residual fallback: any node process still running bridge_https.js
    $residual = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
      Where-Object { $_.CommandLine -match "bridge_https\.js" }
    foreach ($r in $residual) {
      Stop-Process -Id $r.ProcessId -Force -ErrorAction SilentlyContinue
    }
    $Killed = [pscustomobject]@{
      pid        = $BridgePid
      children   = @($children | ForEach-Object { [pscustomobject]@{ pid = $_.ProcessId; name = $_.Name } })
      residual   = @($residual | ForEach-Object { $_.ProcessId })
      port8791Up = (Test-Port 8791)
      port8792Up = (Test-Port 8792)
    }
    $CleanedUp = $true
    Write-Host ("Q5: temporary bridge killed. 8791 up={0}, 8792 up={1}" -f $Killed.port8791Up, $Killed.port8792Up)
  }

  # ---------- 5. write evidence ----------
  if (-not (Test-Path $EvidenceDir)) { New-Item -ItemType Directory -Path $EvidenceDir | Out-Null }
  $allGreen = ($Smoke.status -eq 200) -and $Smoke.hasForm -and ($UiCheckExit -eq 0)
  $Evidence = [pscustomobject]@{
    ts         = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    q          = "Q5"
    bridgeMode = $(if ($startedOurs) { "temporary" } else { "existing" })
    bridgePid  = $BridgePid
    smoke      = $Smoke
    uiCheck    = [pscustomobject]@{ exit = $UiCheckExit; lines = @($UiCheckLines) }
    killed     = $Killed
    allGreen   = $allGreen
  }
  $Evidence | ConvertTo-Json -Depth 5 | Out-File -FilePath $EvidenceFile -Encoding UTF8
  Write-Host ("Q5: evidence written to {0}" -f (Split-Path -Leaf $EvidenceFile))

  if (-not $allGreen) { exit 1 }
} finally {
  # Guard: if anything above threw while we own the bridge, still clean up.
  if ($startedOurs -and -not $CleanedUp -and $BridgePid) {
    try {
      $children = Get-CimInstance Win32_Process -Filter "ParentProcessId = '$BridgePid'" -ErrorAction SilentlyContinue
      foreach ($c in $children) { Stop-Process -Id $c.ProcessId -Force -ErrorAction SilentlyContinue }
      Stop-Process -Id $BridgePid -Force -ErrorAction SilentlyContinue
    } catch { }
  }
}
