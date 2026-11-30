param(
  [string]$InputJson = '_qa/e2e/ai-app-input.json',
  [string]$OutDir = '_qa/interview-run/ai-app-45-2033',
  [int]$Port = 9222
)
$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$real = Join-Path $env:APPDATA 'interview-assistant-win'
$ud = Join-Path $env:TEMP 'ia-45-2033'
if (Test-Path $ud) { Remove-Item -Recurse -Force $ud }
New-Item -ItemType Directory -Path $ud | Out-Null

# 整目录复制：只拷 secrets.json 会导致 safeStorage/DPAPI 解不开（凭证绑在 profile 的
# Local State 上），因此把整个 profile 搬过去，只排除可再生的缓存目录。
$exclude = @('Cache','Code Cache','GPUCache','DawnGraphiteCache','DawnWebGPUCache','GPUPersistentCache','GrShaderCache','ShaderCache','logs','blob_storage','Session Storage')
$robolog = Join-Path $env:TEMP 'ia-45-robocopy.log'
$robocmd = @('"' + $real + '"', '"' + $ud + '"', '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/R:1', '/W:1', '/LOG:' + '"' + $robolog + '"')
foreach ($d in $exclude) { $robocmd += '/XD'; $robocmd += ('"' + (Join-Path $real $d) + '"') }
& robocopy @robocmd | Out-Null

$raw = Get-Content (Join-Path $real 'settings.json') -Raw -Encoding UTF8
$cfg = $raw | ConvertFrom-Json
if ($cfg.PSObject.Properties.Name -contains 'kbRetrievalEnabled') { $cfg.kbRetrievalEnabled = $true }
else { $cfg | Add-Member -NotePropertyName kbRetrievalEnabled -NotePropertyValue $true }
$cfg | ConvertTo-Json -Depth 20 | Set-Content (Join-Path $ud 'settings.json') -Encoding UTF8

node _qa/diag/launch-electron.cjs $Port $ud

$ready = $false
for ($i = 0; $i -lt 90; $i++) {
  Start-Sleep -Seconds 1
  try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/json/version" -UseBasicParsing -TimeoutSec 2
    if ($r.StatusCode -eq 200) { $ready = $true; break }
  } catch { }
}
if (-not $ready) { Write-Output '[LIVE] CDP 未就绪，退出'; Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force; exit 1 }
Write-Output "[LIVE] CDP ready on $Port"

try {
  node _qa/e2e/ai-app-run.cjs $Port $InputJson $OutDir
} finally {
  Start-Sleep -Seconds 2
  Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 2
  $left = (Get-Process electron -ErrorAction SilentlyContinue | Measure-Object).Count
  Write-Output "[LIVE] 剩余 electron 进程=$left"
}