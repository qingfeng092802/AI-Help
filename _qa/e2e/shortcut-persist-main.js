/* eslint-disable */
/**
 * 回归：设置类行为的持久化与落库节奏。
 *
 * 覆盖三处本轮修复：
 *  1. 截图全局热键必须用**设置里保存的**键注册（以前启动时硬编码默认值，
 *     用户改过的键重启后失效）；
 *  2. 提示板「取消置顶」必须落库（以前只存在内存，重启又变回置顶）；
 *  3. 拖动缩放手柄的尺寸落库必须防抖（以前每个 pointermove 同步写一次文件）。
 *
 * 手法：在 require 主进程入口**之前**把 settings.json 写好，模拟"上次运行留下的配置"。
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow, globalShortcut } = require('electron')

const CUSTOM_SHORTCUT = 'Control+Alt+Q'
const DEFAULT_SHORTCUT = 'CommandOrControl+Shift+S'

const tmpRoot = path.join(os.tmpdir(), `ia-persist-${Date.now()}`)
const u = path.join(tmpRoot, 'u')
const d = path.join(tmpRoot, 'd')
fs.mkdirSync(u, { recursive: true })
fs.mkdirSync(d, { recursive: true })
// 关键：预置"用户上次改过"的设置
fs.writeFileSync(
  path.join(u, 'settings.json'),
  JSON.stringify({
    dataDir: d,
    screenshotShortcut: CUSTOM_SHORTCUT,
    overlayPinned: false,
    overlayWidth: 640,
    overlayHeight: 280
  }),
  'utf-8'
)
app.setPath('userData', u)
app.setPath('documents', tmpRoot)
require(path.resolve(__dirname, '../../out/main/index.js'))

const lines = []
const say = (s) => { lines.push(s); console.log(s) }
const results = []
const check = (name, pass, detail = '') => {
  results.push({ name, pass, detail })
  say(`${pass ? '  PASS' : '  FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function run() {
  await app.whenReady()
  await sleep(4000)

  const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
  if (!main) { say('主窗口未创建'); finish(); return }
  const js = (code) => main.webContents.executeJavaScript(code, true)

  /* ---------- 1. 截图热键用保存的值注册 ---------- */
  check(
    '自定义截图热键（设置里保存的）已注册',
    globalShortcut.isRegistered(CUSTOM_SHORTCUT) === true,
    `isRegistered(${CUSTOM_SHORTCUT})=${globalShortcut.isRegistered(CUSTOM_SHORTCUT)}`
  )
  check(
    '默认热键没有被抢注册',
    globalShortcut.isRegistered(DEFAULT_SHORTCUT) === false,
    `isRegistered(${DEFAULT_SHORTCUT})=${globalShortcut.isRegistered(DEFAULT_SHORTCUT)}`
  )

  /* ---------- 2. 置顶状态从设置还原 ---------- */
  const pinned = await js(`window.api.overlay.isAlwaysOnTop()`)
  check('「取消置顶」状态在启动时被还原', pinned === false, `isAlwaysOnTop=${pinned}`)

  /* ---------- 3. 拖动缩放的尺寸落库走防抖 ---------- */
  const before = await js(`window.api.settings.get().then((s) => s.overlayWidth)`)
  await js(`window.api.overlay.resizeTo(720, 300)`)
  const immediate = await js(`window.api.settings.get().then((s) => s.overlayWidth)`)
  await sleep(700)
  const after = await js(`window.api.settings.get().then((s) => s.overlayWidth)`)
  check('resizeTo 不会立刻写盘（防抖生效）', immediate === before, `立即=${immediate} 原值=${before}`)
  check('停手后尺寸被写入设置', after === 720, `700ms 后=${after}`)

  /* ---------- 4. 置顶开关会落库 ---------- */
  await js(`window.api.overlay.setAlwaysOnTop(true)`)
  await sleep(200)
  const savedPinned = await js(`window.api.settings.get().then((s) => s.overlayPinned)`)
  check('置顶开关变更被持久化', savedPinned === true, `settings.overlayPinned=${savedPinned}`)

  finish()
}

function finish() {
  say('\n==================== 汇总 ====================')
  const failed = results.filter((r) => !r.pass)
  say(`共 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`)
  if (failed.length) {
    say('失败项：')
    for (const f of failed) say('   - ' + f.name + (f.detail ? '  (' + f.detail + ')' : ''))
  }
  try {
    fs.writeFileSync(path.join(__dirname, 'shortcut-persist-main-report.txt'), lines.join('\n'), 'utf-8')
  } catch {}
  try { app.exit(0) } catch { process.exit(0) }
}

process.on('uncaughtException', (e) => say('主进程异常: ' + (e && e.stack ? e.stack : String(e))))
process.on('unhandledRejection', (e) => say('未处理拒绝: ' + (e && e.stack ? e.stack : String(e))))
run().catch((e) => { say('脚本异常: ' + (e && e.stack ? e.stack : String(e))); finish() })
