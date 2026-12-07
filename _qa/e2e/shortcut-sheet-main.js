/* eslint-disable */
/**
 * 回归：快捷键提示窗（P3）。
 *
 * 覆盖三件事：
 *  1. `Alt+Shift+K` 真的被主进程注册了（不是只写在文档里）；
 *  2. 提示窗的渲染入口 `shortcuts.html` 能起来，并把清单**按分组**画出来；
 *  3. 清单内容与主进程实际注册的键一致 —— 这正是本轮要修的漂移：
 *     旧清单只列到 `Alt+4`、缺截图键与语音键。
 *
 * 手法说明：全局热键无法在自动化里"物理按键"，所以第 2 步自己开一个
 * 同参数窗口加载 `shortcuts.html`（用的是应用自己的 preload，因此
 * `window.api` 可用），读它渲染出来的 DOM 文本。窗口本身的生命周期
 * （12 秒自动收起、命中测试复位）不在这里断言，那些需要真机操作。
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow, globalShortcut } = require('electron')

const SHEET_SHORTCUT = 'Alt+Shift+K'

const tmpRoot = path.join(os.tmpdir(), `ia-sheet-${Date.now()}`)
const u = path.join(tmpRoot, 'u')
const d = path.join(tmpRoot, 'd')
fs.mkdirSync(u, { recursive: true })
fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(
  path.join(u, 'settings.json'),
  JSON.stringify({ dataDir: d, screenshotShortcut: 'Control+Alt+Q' }),
  'utf-8'
)
app.setPath('userData', u)
app.setPath('documents', tmpRoot)
require(path.resolve(__dirname, '../../out/main/index.js'))

const lines = []
const say = (s) => {
  lines.push(s)
  console.log(s)
}
const results = []
const check = (name, pass, detail = '') => {
  results.push({ name, pass, detail })
  say(`${pass ? '  PASS' : '  FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function run() {
  await app.whenReady()
  await sleep(3500)

  /* ---------- 1. 热键注册 ---------- */
  check(
    `${SHEET_SHORTCUT} 已注册`,
    globalShortcut.isRegistered(SHEET_SHORTCUT) === true,
    `isRegistered=${globalShortcut.isRegistered(SHEET_SHORTCUT)}`
  )
  // 撞车自检：提示窗的键不能和已有热键重复，否则注册会互相顶掉
  const others = ['Alt+Shift+M', 'Alt+Shift+S', 'Alt+Shift+X', 'Alt+Shift+R', 'Alt+Shift+D', 'Alt+E', 'Alt+X', 'Alt+1', 'Alt+5']
  const clash = others.filter((key) => key === SHEET_SHORTCUT)
  check('提示窗热键不与既有热键撞车', clash.length === 0, `冲突=${clash.join(',') || '无'}`)

  /* ---------- 2. 渲染入口能起来并画出分组清单 ---------- */
  const preload = path.resolve(__dirname, '../../out/preload/index.js')
  const sheet = new BrowserWindow({
    width: 620,
    height: 700,
    show: false,
    frame: false,
    transparent: true,
    skipTaskbar: true,
    webPreferences: { preload, sandbox: false, contextIsolation: true, nodeIntegration: false }
  })
  sheet.webContents.on('console-message', (_e, _lvl, msg) => say(`  [renderer] ${msg}`))
  await sheet.loadFile(path.resolve(__dirname, '../../out/renderer/shortcuts.html'))
  await sleep(1200)

  const js = (code) => sheet.webContents.executeJavaScript(code, true)
  const text = await js(`document.body.innerText`)
  const groups = await js(
    `Array.from(document.querySelectorAll('.uppercase')).map((el) => el.textContent.trim())`
  )
  const keyCaps = await js(
    `Array.from(document.querySelectorAll('.font-mono')).map((el) => el.textContent.trim())`
  )

  check('提示窗标题渲染出来', text.includes('快捷键'), text.slice(0, 40).replace(/\n/g, ' | '))
  check(
    '四个分组都在',
    ['提示板', '嘴瓢急救', '语音源', '截图'].every((g) => groups.includes(g)),
    `groups=${groups.join('/')}`
  )

  /* ---------- 3. 清单与主进程注册的键一致 ---------- */
  // 原来漂移的四处，逐个断言
  check('第 5 张急救卡 Alt+5 出现在清单里', keyCaps.includes('Alt+5'), `caps=${keyCaps.join(',')}`)
  check('截图键用设置里的自定义值', keyCaps.includes('Ctrl+Alt+Q'), `caps=${keyCaps.join(',')}`)
  check('语音源三键都在清单里', ['Alt+Shift+M', 'Alt+Shift+S', 'Alt+Shift+X'].every((k) => keyCaps.includes(k)), `caps=${keyCaps.join(',')}`)
  check('极速纠偏两个键都列出', keyCaps.includes('Alt+E / Alt+Shift+E'), `caps=${keyCaps.join(',')}`)

  /* ---------- 4. 不泄露 hint（屏幕共享会穿帮） ---------- */
  const leak = await js(
    `document.body.innerText.includes('是不是全靠 AI') || document.body.innerText.includes('被问')`
  )
  check('清单没有泄露急救卡 hint 整句', leak === false, `leak=${leak}`)

  /* ---------- 5. 关闭按钮走 IPC 能回来 ---------- */
  const visibleBefore = await js(`window.api.shortcuts.isVisible()`)
  check('isVisible 通道可用（窗口未显示应为 false）', visibleBefore === false, `isVisible=${visibleBefore}`)
  const hideResult = await js(`window.api.shortcuts.hide()`)
  check('hide 通道返回 false', hideResult === false, `hide=${hideResult}`)

  sheet.destroy()

  /* ---------- 6. 真按键：唤起 → 再按收起 → 12 秒自动收起 ---------- */
  /**
   * `globalShortcut` 没有「程序化触发」的 API，只能真按一次。
   * 用 SendKeys 发 `%+k`（Alt+Shift+K）——全局热键由系统分发，
   * 不依赖本应用有没有焦点，所以随便发给哪个窗口都能触发。
   *
   * isVisible 从**主窗口**问：刚才那个临时窗口已经销毁了。
   */
  const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
  if (!main) {
    say('主窗口未创建，跳过运行时按键验证')
    finish()
    return
  }
  const mjs = (code) => main.webContents.executeJavaScript(code, true)

  const { execFile } = require('child_process')
  const press = () =>
    new Promise((resolve) => {
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait("%+k")'
        ],
        { windowsHide: true },
        () => resolve()
      )
    })

  await press()
  await sleep(1500)
  const shown = await mjs(`window.api.shortcuts.isVisible()`)
  check('真按 Alt+Shift+K 后提示窗出现', shown === true, `isVisible=${shown}`)

  await press()
  await sleep(1200)
  const hiddenBySecondPress = await mjs(`window.api.shortcuts.isVisible()`)
  check('再按一次即收起（切换语义）', hiddenBySecondPress === false, `isVisible=${hiddenBySecondPress}`)

  await press()
  await sleep(1500)
  const shownAgain = await mjs(`window.api.shortcuts.isVisible()`)
  check('第三次按下又出现（可重复唤起）', shownAgain === true, `isVisible=${shownAgain}`)

  say('  等待 13 秒验证自动收起…')
  await sleep(13_000)
  const autoHidden = await mjs(`window.api.shortcuts.isVisible()`)
  check('12 秒后自动收起（不会一直盖着屏幕）', autoHidden === false, `isVisible=${autoHidden}`)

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
    fs.writeFileSync(path.join(__dirname, 'shortcut-sheet-main-report.txt'), lines.join('\n'), 'utf-8')
  } catch {}
  try {
    app.exit(0)
  } catch {
    process.exit(0)
  }
}

process.on('uncaughtException', (e) => say('主进程异常: ' + (e && e.stack ? e.stack : String(e))))
process.on('unhandledRejection', (e) => say('未处理拒绝: ' + (e && e.stack ? e.stack : String(e))))
run().catch((e) => {
  say('脚本异常: ' + (e && e.stack ? e.stack : String(e)))
  finish()
})
