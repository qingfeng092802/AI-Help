/* eslint-disable */
/**
 * 安全探针：验证「从悬浮窗 window.open 出来的新窗口，是否继承 preload（即能否拿到 window.api）」
 *
 * 背景：setWindowOpenHandler 全仓只有 1 处（主窗口），悬浮窗与框选窗都没设，
 * 走 Electron 默认行为 = 允许创建新窗口。全仓也无 will-navigate。
 * 而悬浮窗正是渲染 LLM 回答的窗口，Markdown 的 <a> 只挂了 onClick，
 * 中键走 auxclick 会绕过 preventDefault。
 *
 * 这条事实决定该缺陷是「应用内弹出一个远程网页」还是「远程页获得完整 IPC 权限」，
 * 定级差一个档次，所以单独探针验证。
 *
 * 结论写入 _qa/e2e/_probe-window-open-report.txt
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const tmpRoot = path.join(os.tmpdir(), `ia-probe-${Date.now()}`)
const tmpUserData = path.join(tmpRoot, 'userData')
const tmpDocuments = path.join(tmpRoot, 'documents')
fs.mkdirSync(tmpUserData, { recursive: true })
fs.mkdirSync(tmpDocuments, { recursive: true })
app.setPath('userData', tmpUserData)
app.setPath('documents', tmpDocuments)

const LOG = path.join(__dirname, '_probe-window-open-report.txt')
const lines = []
const say = (s) => { lines.push(s); console.log(s) }

// 记录启动前后已存在的 webContents，之后新出现的即为 window.open 产物
const created = []
app.on('web-contents-created', (_e, wc) => { created.push(wc) })

require(path.resolve(__dirname, '../../out/main/index.js'))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function findOverlay() {
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.webContents.getURL().includes('overlay.html')) return w
  }
  return null
}

async function run() {
  say('==================== 环境 ====================')
  say('隔离根目录: ' + tmpRoot)
  say('electron: ' + process.versions.electron + ' / chrome ' + process.versions.chrome)
  say('平台: ' + process.platform + ' ' + process.arch)

  await app.whenReady()
  await sleep(4000)

  const overlay = findOverlay()
  say('\n悬浮窗: ' + (overlay ? overlay.webContents.getURL() : '未找到'))
  if (!overlay) {
    say('结论: 无法验证（悬浮窗未创建）')
    fs.writeFileSync(LOG, lines.join('\n'), 'utf-8')
    app.exit(0)
    return
  }

  // 基线：确认悬浮窗自己有 window.api
  const overlayApi = await overlay.webContents.executeJavaScript('typeof window.api', true)
  say('悬浮窗自身 typeof window.api = ' + overlayApi)

  const before = created.length
  say('\n==================== 触发 window.open ====================')

  // 用 about:blank 避免依赖外网；走的是同一条 setWindowOpenHandler / 默认新窗口路径
  let openResult = ''
  try {
    openResult = await overlay.webContents.executeJavaScript(
      `(() => { try { const w = window.open('about:blank', '_blank'); return w ? 'returned-window-proxy' : 'returned-null'; } catch (e) { return 'threw: ' + e.message } })()`,
      true
    )
  } catch (e) {
    openResult = 'executeJavaScript threw: ' + e.message
  }
  say('window.open 返回: ' + openResult)

  await sleep(2500)

  const newContents = created.slice(before)
  say('新增 webContents 数量: ' + newContents.length)

  if (newContents.length === 0) {
    say('\n结论: 🟢 新窗口未创建 —— 说明默认行为被拦住（或本次调用被拒绝）')
    fs.writeFileSync(LOG, lines.join('\n'), 'utf-8')
    app.exit(0)
    return
  }

  for (const wc of newContents) {
    let url = ''
    try { url = wc.getURL() } catch {}
    let prefs = {}
    try { prefs = wc.getLastWebPreferences() || {} } catch {}

    say('\n---- 新 webContents #' + wc.id + ' ----')
    say('  URL: ' + (url || '(空)'))
    say('  继承的 preload: ' + (prefs.preload || '(无)'))
    say('  继承的 contextIsolation: ' + prefs.contextIsolation)
    say('  继承的 nodeIntegration: ' + prefs.nodeIntegration)
    say('  继承的 sandbox: ' + prefs.sandbox)

    let apiType = 'execute-failed'
    try {
      apiType = await wc.executeJavaScript('typeof window.api', true)
    } catch (e) {
      apiType = 'threw: ' + e.message
    }
    say('  ★ 新窗口内 typeof window.api = ' + apiType)
  }

  say('\n==================== 结论 ====================')
  const inherited = newContents.some((wc) => {
    try { return !!(wc.getLastWebPreferences() || {}).preload } catch { return false }
  })
  if (inherited) {
    say('🔴 新窗口继承了 preload —— 远程页面可获得完整 window.api（含 kb:importPaths 读任意文件、settings:patch 改端点）')
  } else {
    say('🟠 新窗口未继承 preload —— 仅能在应用内弹出远程网页，无法直接调 IPC')
  }

  fs.writeFileSync(LOG, lines.join('\n'), 'utf-8')
  app.exit(0)
}

run().catch((e) => {
  say('探针自身异常: ' + (e && e.stack ? e.stack : e))
  try { fs.writeFileSync(LOG, lines.join('\n'), 'utf-8') } catch {}
  app.exit(1)
})
