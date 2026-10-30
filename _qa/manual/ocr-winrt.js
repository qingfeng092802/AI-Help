/* eslint-disable */
/**
 * 方向 3：Windows WinRT OCR 在 Electron 运行时的最终验证。
 *
 * 用法：./node_modules/electron/dist/electron.exe _qa/manual/ocr-winrt.js
 *
 * 约束：不改系统配置、不引入 native 依赖。Node 侧没有 WinRT 绑定，
 * 所以走「Electron 主进程 spawn PowerShell（WinRT API）」的零原生依赖桥接。
 * 输出：_qa/data/ocr_winrt_report.json
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const { spawnSync } = require('child_process')
const { app } = require('electron')

const OUT = path.resolve(__dirname, '../data/ocr_winrt_report.json')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-ocr-'))

const EXPECTED_LINES = [
  '请解释一下 JVM 的内存模型和垃圾回收',
  'SELECT * FROM orders WHERE status = 1',
  '订单系统里怎么防止超卖？',
  'TypeError: cannot read property of undefined'
]

const PS_HEADER = `Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime] | Out-Null
[Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime] | Out-Null
`

function runPs(script) {
  const file = path.join(tmp, `ps-${Date.now()}-${Math.random().toString(16).slice(2)}.ps1`)
  fs.writeFileSync(file, script, 'utf-8')
  const started = Date.now()
  const result = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], {
    encoding: 'utf-8',
    timeout: 60_000
  })
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '', wallMs: Date.now() - started }
}

/** 引擎探测：返回每个语言是否可创建，以及系统 OCR 语言列表 */
function probeEngines() {
  const script = `${PS_HEADER}
$result = @{ available = @(); try = @{} }
$result.available = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { $_.LanguageTag })
foreach ($tag in @('zh-CN','zh-Hans','zh-Hans-CN','en-GB')) {
  try { $result.try[$tag] = ([Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language $tag)) -ne $null) } catch { $result.try[$tag] = $false }
}
$result | ConvertTo-Json -Depth 4 | Out-File -FilePath '${path.join(tmp, 'probe.json').replace(/\\/g, '/')}' -Encoding utf8
`
  const run = runPs(script)
  let parsed = null
  try {
    const raw = fs.readFileSync(path.join(tmp, 'probe.json'), 'utf-8').replace(/^\uFEFF/, '')
    parsed = JSON.parse(raw)
  } catch (error) {
    parsed = { error: String(error) }
  }
  return { ...run, parsed }
}

function buildOcrScript(imagePath, lang, outFile, runs) {
  // WinRT 的 GetFileFromPathAsync 只认 Win32 反斜杠路径
  const normalized = imagePath
  const out = outFile
  return `${PS_HEADER}
$lang = New-Object Windows.Globalization.Language '${lang}'
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
if ($null -eq $engine) {
  @{ ok = $false; error = 'engine_null'; lang = '${lang}' } | ConvertTo-Json | Out-File -FilePath '${out}' -Encoding utf8
  exit 0
}
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync('${normalized}')) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$times = @()
$lines = @()
for ($i = 0; $i -lt ${runs}; $i++) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $sw.Stop()
  $times += $sw.ElapsedMilliseconds
  if ($i -eq 0) { $lines = @($result.Lines | ForEach-Object { $_.Text }) }
}
@{ ok = $true; lang = '${lang}'; times = $times; lines = $lines; text = ($lines -join "\`n") } | ConvertTo-Json -Depth 4 | Out-File -FilePath '${out}' -Encoding utf8
`
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8').replace(/^\uFEFF/, ''))
  } catch (error) {
    return { error: String(error) }
  }
}

function countCjk(text) {
  return (String(text).match(/[\u4e00-\u9fa5]/g) || []).length
}

async function main() {
  await app.whenReady()
  const report = { generatedAt: new Date().toISOString(), probe: probeEngines().parsed, ocr: {} }

  // 测试图：_qa/data/ocr-mixed.png（中文题干 + 英文代码，白色背景）
  const imagePath = path.resolve(__dirname, '../data/ocr-mixed.png')
  if (!fs.existsSync(imagePath)) {
    console.log('FAIL missing fixture: ' + imagePath)
    app.exit(1)
    return
  }
  report.image = imagePath

  // 冷启动：新起 PowerShell，OCR 一次
  const coldOut = path.join(tmp, 'cold.json')
  const cold = runPs(buildOcrScript(imagePath, 'en-GB', coldOut, 1))
  report.ocr.enGB = {
    cold: { ...cold, parsed: readJson(coldOut) }
  }

  // 热启动：同一个 PowerShell 进程内连续 OCR 两次
  const warmOut = path.join(tmp, 'warm.json')
  const warm = runPs(buildOcrScript(imagePath, 'en-GB', warmOut, 2))
  report.ocr.enGB.warm = { ...warm, parsed: readJson(warmOut) }

  // zh-CN：同样走一遍，记录 engine_null / 不支持的证据
  const zhOut = path.join(tmp, 'zh.json')
  const zh = runPs(buildOcrScript(imagePath, 'zh-CN', zhOut, 1))
  report.ocr.zhCN = { ...zh, parsed: readJson(zhOut) }

  const enGB = report.ocr.enGB.warm.parsed
  const text = Array.isArray(enGB.lines) ? enGB.lines.join('\n') : ''
  const expectedChinese = countCjk(EXPECTED_LINES.join(''))
  const gotChinese = countCjk(text)
  const codeLines = EXPECTED_LINES.filter((line, index) => index === 1 || index === 3)
  const normalize = (value) => String(value).replace(/\s+/g, ' ').trim()
  const codeHit = codeLines.filter((line) => text.includes(line)).length
  // OCR 会把长代码行折行；空白归一化后再比一次，区分“没识别出来”和“只是换行”
  const codeHitNormalized = codeLines.filter((line) => normalize(text).includes(normalize(line))).length
  const expectedLines = EXPECTED_LINES.length
  const gotLines = Array.isArray(enGB.lines) ? enGB.lines.length : 0

  report.metrics = {
    coldWallMs: report.ocr.enGB.cold.wallMs,
    coldOcrMs: report.ocr.enGB.cold.parsed?.times?.[0] ?? null,
    warmOcrMs: Array.isArray(enGB.times) ? enGB.times : null,
    expectedChineseChars: expectedChinese,
    recognizedChineseChars: gotChinese,
    chineseRecall: expectedChinese ? Number(((gotChinese / expectedChinese) * 100).toFixed(1)) : 0,
    englishCodeLinesHit: `${codeHit}/${codeLines.length}`,
    englishCodeLinesHitNormalized: `${codeHitNormalized}/${codeLines.length}`,
    expectedLines,
    recognizedLines: gotLines,
    lineStructurePreserved: gotLines === expectedLines,
    ocrText: text
  }

  fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n', 'utf-8')
  console.log('PROBE ' + JSON.stringify(report.probe))
  console.log('METRICS ' + JSON.stringify(report.metrics, null, 2))
  console.log('ZH ' + JSON.stringify(report.ocr.zhCN.parsed))
  fs.rmSync(tmp, { recursive: true, force: true })
  app.exit(0)
}

main().catch((error) => {
  console.log('FAIL ' + (error && error.message))
  app.exit(1)
})
