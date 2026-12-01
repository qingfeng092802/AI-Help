# v2.0.38 封版回归：100 题单轨 live 跑测（A 轨 = v232.ts）
#
# 隔离：真实 profile 整目录复制到 %TEMP%\ia-2038；kbRetrievalEnabled=true。
# 产物：_qa/interview-run/abc100/run-v2038/answers.json + answers-$Out.json
#
# 用法：pwsh -File _qa/diag/run-2038.ps1 [-Port 9333]

param([string]$Port = '9333', [string]$Out = 'v2038', [string]$InputJson = '')

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root

$real = Join-Path $env:APPDATA 'interview-assistant-win'
$ud = Join-Path $env:TEMP 'ia-2038'
$dataset = if ($InputJson) { $InputJson } else { '_qa/interview-run/abc100/dataset.json' }
$outRoot = '_qa/interview-run/abc100'
$runDir = "$outRoot/run-$Out"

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

Remove-Item Env:\IA_PROMPT_VERSION -ErrorAction SilentlyContinue
node _qa/diag/launch-electron.cjs $Port $ud

$ready = $false
for ($i = 0; $i -lt 60; $i++) {
  try {
    $tabs = Invoke-RestMethod "http://127.0.0.1:$Port/json/list" -TimeoutSec 2
    if ($tabs | Where-Object { $_.url -match 'renderer/index\.html' }) { $ready = $true; break }
  } catch { }
  Start-Sleep -Milliseconds 800
}
if (-not $ready) { throw "启动后没等到主窗口页面" }
Write-Output '[READY] 主窗口已就绪，开始跑 100 题'

node _qa/e2e/ai-app-run.cjs $Port $dataset $runDir

Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2

if (-not (Test-Path "$runDir/answers.json")) { throw "没有产出 answers.json" }
Copy-Item "$runDir/answers.json" "$outRoot/answers-$Out.json" -Force
$n = (Get-Content "$outRoot/answers-$Out.json" -Raw | ConvertFrom-Json).answers.Count
Write-Output "[v2038] 已保存 answers-$Out.json（$n 题）"
Write-Output ('[DONE] electron 残留=' + ((Get-Process electron -ErrorAction SilentlyContinue | Measure-Object).Count))