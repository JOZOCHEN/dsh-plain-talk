# 真实 A/B：同题、插件开/关各 3 次，记录 sessionId 供 ab-analyze.mjs 解析。
$ErrorActionPreference = 'Stop'

# CLI 位置自动探测：优先环境变量，其次 DSH 安装目录，最后 PATH。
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

$prompt = 'Docker 部署要注意什么？给三点具体建议。'
$rows = @()

Remove-Item Env:DSH_HOME -ErrorAction SilentlyContinue
Remove-Item Env:DSH_PROFILE -ErrorAction SilentlyContinue
Remove-Item Env:DSH_PROFILE_DIR -ErrorAction SilentlyContinue

foreach ($enabled in @('on','off')) {
  for ($i = 1; $i -le 3; $i++) {
    $env:PLAIN_TALK_DEFAULT = $enabled
    $raw = & $cli --profile headless --json $prompt 2>&1 | Out-String
    $first = ($raw -split "`n" | Where-Object { $_.Trim() })[0]
    $sid = ''
    try { $sid = ($first | ConvertFrom-Json).sessionId } catch { $sid = 'PARSE_FAIL' }
    $rows += [pscustomobject]@{ enabled = $enabled; run = $i; sessionId = $sid }
  }
}

$rows | ConvertTo-Json -Depth 3 | Set-Content -Encoding utf8 _ab_sessions.json
$rows | Format-Table -AutoSize | Out-String | Write-Output
