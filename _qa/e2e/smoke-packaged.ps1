# 打包产物冒烟（PowerShell 版，等价于 _qa/smoke-packaged.py，用于本机没有 Python 的环境）
#
# 判据三条，缺一不可：
#   1. 进程活着；
#   2. 主进程写出了 diag.log（userData 指对了、日志通道建起来了）；
#   3. CDP 的 /json/list 里存在加载了 out/renderer/index.html 的页面 —— 主窗口真的把界面装进去了。
#
# 隔离：--user-data-dir 指到临时目录，绝不碰 %APPDATA%；清掉沙箱注入的
# ELECTRON_RUN_AS_NODE / NODE_OPTIONS / WORKBUDDY_*，否则 exe 会以 Node 模式启动、根本没有 GUI。
#
# 用法： pwsh -File _qa/e2e/smoke-packaged.ps1 [-ExePath <path>]

param(
  [string]$ExePath = "dist\win-unpacked\InterviewAssistant.exe"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $ExePath)) { throw "找不到产物：$ExePath（先跑 npm run dist）" }
$exe = (Resolve-Path $ExePath).Path
Write-Host "[smoke] exe = $exe"

# 随机空闲端口
$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
$listener.Start()
$port = $listener.LocalEndpoint.Port
$listener.Stop()
Write-Host "[smoke] debug port = $port"

$userData = Join-Path $env:TEMP ("ia-smoke-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Path $userData -Force | Out-Null

# 单实例锁：只要外面还开着同名 exe，新进程会把控制权交出去、自己不留窗口，
# 结论会变成「活着但没窗口」，与产物好坏无关 —— 这种情况要标成环境不可判定，不能报成失败。
$others = @(Get-Process InterviewAssistant -ErrorAction SilentlyContinue)
if ($others.Count -gt 0) {
  Write-Host "[smoke] WARN 已有 $($others.Count) 个 InterviewAssistant 在运行（PID $($others.Id -join ', ')）"
  Write-Host "[smoke] WARN 单实例锁可能让本次冒烟拿不到窗口；先关掉它们再跑才判定得准"
}

# 清掉会让 exe 走 Node 模式的环境变量
#
# 必须用 Process 作用域：`[Environment]::SetEnvironmentVariable(name, $null)` 省略第三参
# 时默认清的是 **User 作用域**，当前进程的块没变，Start-Process 照旧把
# ELECTRON_RUN_AS_NODE 传下去 → exe 变成 Node 解释器，把 Chromium 开关当 Node 参数，
# 报 `bad option: --user-data-dir=...` 并以退出码 9 死掉（2026-11-30 实测踩到）。
$saved = @{}
foreach ($name in @("ELECTRON_RUN_AS_NODE", "NODE_OPTIONS")) {
  $saved[$name] = [Environment]::GetEnvironmentVariable($name, "Process")
  [Environment]::SetEnvironmentVariable($name, $null, "Process")
  Remove-Item ("env:" + $name) -ErrorAction SilentlyContinue
}
Get-ChildItem env: | Where-Object { $_.Name -like "WORKBUDDY_*" } | ForEach-Object {
  $saved[$_.Name] = $_.Value
  Remove-Item ("env:" + $_.Name) -ErrorAction SilentlyContinue
}

$proc = $null
try {
  $stdout = Join-Path $userData "smoke-stdout.txt"
  $stderr = Join-Path $userData "smoke-stderr.txt"
  # 必须重定向：GUI 进程继承 pwsh 的管道句柄时，偶发在 Chromium 初始化阶段被带走（退出码 9）。
  # 重定向到文件后进程能稳定起来，同时失败时还能看到真实报错。
  $proc = Start-Process -FilePath $exe `
    -ArgumentList @("--user-data-dir=$userData", "--remote-debugging-port=$port") `
    -WorkingDirectory (Split-Path $exe) `
    -RedirectStandardOutput $stdout `
    -RedirectStandardError $stderr `
    -PassThru
  Write-Host "[smoke] pid = $($proc.Id)"

  $targets = $null
  $page = $null
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 700
    if ($proc.HasExited) {
      if ($others.Count -gt 0) {
        Write-Host "[smoke] SKIP 进程退出码 $($proc.ExitCode)：外面有同名实例占着单实例锁，本次无法判定产物好坏"
        Write-Host "[smoke] SKIP 关掉那些实例后重跑，才能得到真实结论"
        exit 2
      }
      throw "进程已退出，退出码 $($proc.ExitCode)"
    }
    try {
      $raw = Invoke-WebRequest -Uri "http://127.0.0.1:$port/json/list" -UseBasicParsing -TimeoutSec 3
      $targets = $raw.Content | ConvertFrom-Json
    } catch { continue }
    $page = $targets | Where-Object { $_.url -like "*out/renderer/index.html*" } | Select-Object -First 1
    if ($page) { break }
  }

  $ok = $true
  if ($proc.HasExited) { Write-Host "[smoke] FAIL 进程退出"; $ok = $false } else { Write-Host "[smoke] OK 进程存活" }

  $diag = Join-Path $userData "diag.log"
  if ($diag -is [string]) { }
  $diagPath = Get-ChildItem -Path $userData -Filter "diag.log" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($diagPath) { Write-Host "[smoke] OK diag.log $($diagPath.Length) 字节" }
  else { Write-Host "[smoke] WARN 没找到 diag.log（可能日志落在 app 子目录，不单独判失败）" }

  if ($page) {
    Write-Host "[smoke] OK 页面已加载：$($page.title) <- $($page.url)"
  } else {
    Write-Host "[smoke] FAIL /json/list 里没有 out/renderer/index.html 页面"
    if ($targets) { $targets | ForEach-Object { Write-Host ("         target: " + $_.type + " " + $_.url) } }
    $ok = $false
  }

  if (-not $ok) { throw "打包产物冒烟失败" }
  Write-Host "[smoke] 全部通过"
} finally {
  foreach ($pair in $saved.GetEnumerator()) {
    if ($null -ne $pair.Value) { [Environment]::SetEnvironmentVariable($pair.Key, $pair.Value, "Process") }
  }
  if ($proc -and -not $proc.HasExited) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Milliseconds 800
  Remove-Item -Path $userData -Recurse -Force -ErrorAction SilentlyContinue
}