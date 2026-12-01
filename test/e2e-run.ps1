# 真实端到端：同一 headless profile 内先确认再使用，并跑一个关闭对照。
$ErrorActionPreference = 'Stop'

$cli = $env:DSH_CLI
if (-not $cli) {
  $candidates = @(
    (Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd'),
    (Join-Path $env:PROGRAMFILES 'DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd')
  )
  foreach ($c in $candidates) { if (Test-Path $c) { $cli = $c; break } }
}
if (-not $cli) { $cli = (Get-Command dsh -ErrorAction SilentlyContinue).Source }
if (-not $cli) { throw 'dsh CLI not found; set DSH_CLI to its full path' }

$rows = @()

Remove-Item Env:DSH_HOME -ErrorAction SilentlyContinue
Remove-Item Env:DSH_PROFILE -ErrorAction SilentlyContinue
Remove-Item Env:DSH_PROFILE_DIR -ErrorAction SilentlyContinue

function Invoke-Turn([string]$enabled, [string]$label, [string]$prompt) {
  $env:PLAIN_TALK_DEFAULT = $enabled
  $raw = & $cli --profile headless --json $prompt 2>&1 | Out-String
  $first = ($raw -split "`n" | Where-Object { $_.Trim() })[0]
  $sid = ''
  try { $sid = ($first | ConvertFrom-Json).sessionId } catch { $sid = 'PARSE_FAIL' }
  return [pscustomobject]@{ label = $label; enabled = $enabled; sessionId = $sid }
}

$rows += Invoke-Turn 'on' 'confirm' 'Docker 我懂，不用解释'
$rows += Invoke-Turn 'on' 'use' 'Docker 部署要注意什么？给三点。'
$rows += Invoke-Turn 'off' 'off-use' 'Docker 部署要注意什么？给三点。'

$rows | ConvertTo-Json -Depth 3 | Set-Content -Encoding utf8 _e2e_sessions.json
$rows | Format-Table -AutoSize | Out-String | Write-Output
