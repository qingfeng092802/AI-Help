# A/B/C 三版提示词对抗跑测（15 题 × 3 版）
#
# 严格隔离：真实 profile 整目录复制到 %TEMP%\ia-abc15，绝不污染真实 userData。
# 三版唯一变量 = 环境变量 IA_PROMPT_VERSION。
#
# 用法：pwsh -File _qa/diag/run-abc15.ps1 [-Port 9333] [-Only A,B,C]

param(
  [string]$Port = '9333',
  [string]$Only = 'A,B,C'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root

$real = Join-Path $env:APPDATA 'interview-assistant-win'
$ud = Join-Path $env:TEMP 'ia-abc15'
$inputJson = '_qa/e2e/ai-app-input-abc15.json'

node _qa/diag/build-abc15-input.cjs

if (Test-Path $ud) { Remove-Item -Recurse -Force $ud }
Copy-Item $real $ud -Recurse -Force
Write-Output "[SETUP] profile 已复制 → $ud"

# 知识库检索必须开着（否则三版都退化成「无知识库」）
$stPath = Join-Path $ud 'settings.json'
$st = Get-Content $stPath -Raw | ConvertFrom-Json
if (-not $st.kbRetrievalEnabled) {
  $st.kbRetrievalEnabled = $true
  $st | ConvertTo-Json -Depth 20 | Set-Content $stPath -Encoding utf8
  Write-Output '[SETUP] kbRetrievalEnabled 已置 true'
}
Write-Output ('[SETUP] kbRetrievalEnabled=' + $st.kbRetrievalEnabled)

foreach ($v in ($Only -split ',')) {
  $ver = $v.Trim().ToUpper()
  if (-not $ver) { continue }
  $outDir = "_qa/interview-run/abc15-$ver"
  Write-Output ''
  Write-Output "===== 版本 $ver ====="

  $env:IA_PROMPT_VERSION = $ver
  node _qa/diag/launch-electron.cjs $Port $ud

  # 等 CDP 上出现主窗口页面
  $ready = $false
  for ($i = 0; $i -lt 60; $i++) {
    try {
      $tabs = Invoke-RestMethod "http://127.0.0.1:$Port/json/list" -TimeoutSec 2
      if ($tabs | Where-Object { $_.url -match 'renderer/index\.html' }) { $ready = $true; break }
    } catch { }
    Start-Sleep -Milliseconds 800
  }
  if (-not $ready) { throw "版本 $ver 启动后没等到主窗口页面" }
  Write-Output "[$ver] CDP 就绪"

  node _qa/e2e/ai-app-run.cjs $Port $inputJson $outDir

  Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 2
  Write-Output ('[' + $ver + '] electron 残留=' + ((Get-Process electron -ErrorAction SilentlyContinue | Measure-Object).Count))

  if (-not (Test-Path "$outDir/answers.json")) { throw "版本 $ver 没有产出 answers.json" }
  $env:IA_SCORE_DIR = $outDir
  node _qa/e2e/interview-score.cjs
  Write-Output "[$ver] 评分完成 → $outDir/scores.json"
}

Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force
Remove-Item Env:\IA_PROMPT_VERSION -ErrorAction SilentlyContinue
Remove-Item Env:\IA_SCORE_DIR -ErrorAction SilentlyContinue
Write-Output ''
Write-Output ('[DONE] electron 残留=' + ((Get-Process electron -ErrorAction SilentlyContinue | Measure-Object).Count))