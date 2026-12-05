# 开放题 12 题 × 10 档温度精扫：kbRetrievalEnabled=false（100% 自由发挥）。
# 用法：pwsh -File _qa/diag/run-open-temp.ps1 [-Port 9333]
param([string]$Port='9333',[double[]]$Temps=@(0,0.1,0.3,0.5,0.6,0.7,0.8,0.9,1.0,1.3))
$ErrorActionPreference='Stop'
$root=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root
$real=Join-Path $env:APPDATA 'interview-assistant-win'
$ud=Join-Path $env:TEMP 'ia-open-temp'
$dataset='_qa/e2e/ai-app-input-open12.json'
$outRoot='_qa/interview-run/open-temp'
Copy-Item $real $ud -Recurse -Force
$stPath=Join-Path $ud 'settings.json'
$st=Get-Content $stPath -Raw | ConvertFrom-Json
$st.kbRetrievalEnabled=$false
$st | ConvertTo-Json -Depth 20 | Set-Content $stPath -Encoding utf8
Write-Output "[SETUP] kbRetrievalEnabled=false（防速答卡模板命中）"
Remove-Item Env:\IA_PROMPT_VERSION -ErrorAction SilentlyContinue
foreach($t in $Temps){
  $tag=('t'+$t.ToString('0.0',[System.Globalization.CultureInfo]::InvariantCulture))
  $runDir="$outRoot/$tag"
  Write-Output "===== 温度 $t ====="
  Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 2
  $env:IA_ANSWER_TEMPERATURE=[string]$t
  node _qa/diag/launch-electron.cjs $Port $ud
  $ready=$false
  for($i=0;$i -lt 60;$i++){
    try{$tabs=Invoke-RestMethod "http://127.0.0.1:$Port/json/list" -TimeoutSec 2
      if($tabs | Where-Object { $_.url -match 'renderer/index\.html' }){$ready=$true;break}}catch{}
    Start-Sleep -Milliseconds 800
  }
  if(-not $ready){throw "温度 $t 启动失败"}
  node _qa/e2e/ai-app-run.cjs $Port $dataset $runDir
  Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 2
  if(-not (Test-Path "$runDir/answers.json")){throw "温度 $t 无 answers.json"}
  $ans=Get-Content "$runDir/answers.json" -Raw | ConvertFrom-Json
  $errs=@($ans.answers | Where-Object { $_.error })
  if($errs.Count -gt 0){
    Write-Output "[$tag] 有 $($errs.Count) 题失败，重试一次"
    Start-Sleep -Seconds 5
    node _qa/diag/launch-electron.cjs $Port $ud
    Start-Sleep -Seconds 8
    node _qa/e2e/ai-app-run.cjs $Port $dataset $runDir
    Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep -Seconds 3
  }
  Copy-Item "$runDir/answers.json" "$outRoot/answers-$tag.json" -Force
  Write-Output "[$tag] 已保存"
}
Remove-Item Env:\IA_ANSWER_TEMPERATURE -ErrorAction SilentlyContinue
Write-Output ('[DONE] electron 残留=' + ((Get-Process electron -ErrorAction SilentlyContinue | Measure-Object).Count))


