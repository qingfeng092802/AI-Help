# 100 题 × 3 轨全量跑测（300 次真实 API 调用）
#
# 隔离：真实 profile 整目录复制到 %TEMP%\ia-abc100；唯一变量 = IA_PROMPT_VERSION。
# 产物：_qa/interview-run/abc100/answers-{A,B,C}.json（各自 run-* 目录里的 answers.json 副本）
#
# 用法：pwsh -File _qa/diag/run-abc100.ps1 [-Port 9333] [-Only A,B,C]

param(
  [string]$Port = '9333',
  [string]$Only = 'A,B,C'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root

$real = Join-Path $env:APPDATA 'interview-assistant-win'
$ud = Join-Path $env:TEMP 'ia-abc100'
$dataset = '_qa/interview-run/abc100/dataset.json'
$outRoot = '_qa/interview-run/abc100'

if (Test-Path $ud) { Remove-Item -Recurse -Force $ud }
Copy-Item $real $ud -Recurse -Force
Write-Output "[SETUP] profile 已复制 → $ud"

$stPath = Join-Path $ud 'settings.json'
$st = Get-Content $stPath -Raw | ConvertFrom-Json
if (-not $st.kbRetrievalEnabled) {
  $st.kbRetrievalEnabled = $true
  $st | ConvertTo-Json -Depth 20 | Set-Content $stPath -Encoding utf8
}
Write-Output ('[SETUP] kbRetrievalEnabled=' + $st.kbRetrievalEnabled)

foreach ($v in ($Only -split ',')) {
  $ver = $v.Trim().ToUpper()
  if (-not $ver) { continue }
  $runDir = "$outRoot/run-$ver"
  Write-Output ''
  Write-Output "===== 版本 $ver（100 题） ====="

  $env:IA_PROMPT_VERSION = $ver
  node _qa/diag/launch-electron.cjs $Port $ud

  $ready = $false
  for ($i = 0; $i -lt 60; $i++) {
    try {
      $tabs = Invoke-RestMethod "http://127.0.0.1:$Port/json/list" -TimeoutSec 2
      if ($tabs | Where-Object { $_.url -match 'renderer/index\.html' }) { $ready = $true; break }
    } catch { }
    Start-Sleep -Milliseconds 800
  }
  if (-not $ready) { throw "版本 $ver 启动后没等到主窗口页面" }

  node _qa/e2e/ai-app-run.cjs $Port $dataset $runDir

  Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 2

  if (-not (Test-Path "$runDir/answers.json")) { throw "版本 $ver 没有产出 answers.json" }
  Copy-Item "$runDir/answers.json" "$outRoot/answers-$ver.json" -Force
  $n = (Get-Content "$outRoot/answers-$ver.json" -Raw | ConvertFrom-Json).answers.Count
  Write-Output "[$ver] 已保存 answers-$ver.json（$n 题）"
}

Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force
Remove-Item Env:\IA_PROMPT_VERSION -ErrorAction SilentlyContinue
Write-Output ''
Write-Output ('[DONE] electron 残留=' + ((Get-Process electron -ErrorAction SilentlyContinue | Measure-Object).Count))