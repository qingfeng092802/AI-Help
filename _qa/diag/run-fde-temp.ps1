# FDE 10 题 × 温度扫描：唯一变量是 IA_ANSWER_TEMPERATURE。
# 其余全部保持原样：同一份 role/jd/resume、同一 v232 提示词（A 轨）、kbRetrievalEnabled=true、
# 同一模型（设置文件里的 DeepSeek-V4.1-Flash-1017-Event）、同一评分脚本。
#
# 用法：pwsh -File _qa/diag/run-fde-temp.ps1 [-Port 9333] [-Temps 0,0.5,0.7,1.0,1.5]
param(
  [string]$Port = '9333',
  [double[]]$Temps = @(0, 0.5, 0.7, 1.0, 1.5)
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root

$real = Join-Path $env:APPDATA 'interview-assistant-win'
$ud = Join-Path $env:TEMP 'ia-fde-temp'
$dataset = '_qa/e2e/ai-app-input-fde10.json'
$outRoot = '_qa/interview-run/fde-temp'

if (-not (Test-Path $real)) { throw "找不到真实 profile：$real" }
Copy-Item $real $ud -Recurse -Force
$stPath = Join-Path $ud 'settings.json'
$st = Get-Content $stPath -Raw | ConvertFrom-Json
$st.kbRetrievalEnabled = $true
$st | ConvertTo-Json -Depth 20 | Set-Content $stPath -Encoding utf8
Write-Output ('[SETUP] profile → ' + $ud + ' ; kbRetrievalEnabled=true ; model=' + $st.aiModel)

Remove-Item Env:\IA_PROMPT_VERSION -ErrorAction SilentlyContinue

foreach ($t in $Temps) {
  $tag = ('t' + $t.ToString('0.0', [System.Globalization.CultureInfo]::InvariantCulture))
  $runDir = "$outRoot/$tag"
  Write-Output "===== 温度 $t（$tag）开始 ====="

  Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 2

  # 环境变量必须在启动 Electron 之前设置：主进程在每次请求时读它
  $env:IA_ANSWER_TEMPERATURE = [string]$t
  node _qa/diag/launch-electron.cjs $Port $ud

  $ready = $false
  for ($i = 0; $i -lt 60; $i++) {
    try {
      $tabs = Invoke-RestMethod "http://127.0.0.1:$Port/json/list" -TimeoutSec 2
      if ($tabs | Where-Object { $_.url -match 'renderer/index\.html' }) { $ready = $true; break }
    } catch { }
    Start-Sleep -Milliseconds 800
  }
  if (-not $ready) { throw "温度 $t 启动后没等到主窗口页面" }

  node _qa/e2e/ai-app-run.cjs $Port $dataset $runDir

  Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 2

  if (-not (Test-Path "$runDir/answers.json")) { throw "温度 $t 没产出 answers.json" }
  Copy-Item "$runDir/answers.json" "$outRoot/answers-$tag.json" -Force
  $n = (Get-Content "$outRoot/answers-$tag.json" -Raw | ConvertFrom-Json).answers.Count
  Write-Output "[$tag] answers-$tag.json 已保存（$n 题）"
}

Remove-Item Env:\IA_ANSWER_TEMPERATURE -ErrorAction SilentlyContinue
Write-Output ('[DONE] electron 残留=' + ((Get-Process electron -ErrorAction SilentlyContinue | Measure-Object).Count))
