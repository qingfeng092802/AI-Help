/* eslint-disable */
/**
 * 打包产物冒烟（P2/P3 专项）：验三件事，全部打在 **打包后的 exe** 上。
 *
 *  1. 进程存活，且主窗口真的把 out/renderer/index.html 装进去了；
 *  2. 提示板可唤起 —— 经主窗口 preload 的 `window.api.overlay.show()` 唤起，
 *     并确认 /json/list 里真的多出加载了 overlay.html 的页面；
 *  3. 快捷键面板能弹出 —— 用真按键 SendKeys `%+k`（= Alt+Shift+K），
 *     再从主窗口读 `window.api.shortcuts.isVisible()`，并确认 shortcuts.html 页面存在；
 *     再按一次应当收起。
 *
 * 为什么不复用 smoke-packaged.ps1：那个只认主窗口一条判据，且用 Invoke-WebRequest
 * 拿 /json/list 就结束了，无法在页面里执行 JS，也就问不到 overlay/shortcuts 的状态。
 * 这里用 CDP（--remote-debugging-port + ws）在主窗口里跑 `window.api.*`，
 * 走的是应用真实的 preload 通道，不是伪造的。
 *
 * 用法： node _qa/e2e/smoke-packaged-p23.cjs [exePath]
 * 退出码：0 全通过；1 有失败；2 环境不可判定（外面有同名实例占单实例锁）。
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const net = require('net')
const { spawn, execFileSync } = require('child_process')

const projectDir = path.resolve(__dirname, '../..')
const exePath = path.resolve(projectDir, process.argv[2] || 'dist/win-unpacked/InterviewAssistant.exe')

const say = (s) => console.log(s)
const results = []
const check = (name, pass, detail = '') => {
  results.push({ name, pass, detail })
  say(`${pass ? '  PASS' : '  FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port
      srv.close(() => resolve(p))
    })
  })
}

async function listTargets(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

/** 在某个 CDP target 里求值，走应用真实 preload 暴露的 window.api */
async function evaluate(wsUrl, expression) {
  const { WebSocket } = require('ws') || {}
  const WebSocketImpl = WebSocket || require('ws')
  return new Promise((resolve, reject) => {
    const ws = new WebSocketImpl(wsUrl)
    const timer = setTimeout(() => {
      try { ws.close() } catch {}
      reject(new Error('CDP evaluate 超时'))
    }, 15000)
    ws.on('open', () => {
      ws.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression, awaitPromise: true, returnByValue: true }
        })
      )
    })
    ws.on('message', (raw) => {
      let msg
      try { msg = JSON.parse(raw.toString()) } catch { return }
      if (msg.id !== 1) return
      clearTimeout(timer)
      try { ws.close() } catch {}
      if (msg.error) return reject(new Error(JSON.stringify(msg.error)))
      const r = msg.result
      if (r && r.exceptionDetails) {
        return reject(new Error(r.exceptionDetails.exception?.description || 'evaluate 抛异常'))
      }
      resolve(r && r.result ? r.result.value : undefined)
    })
    ws.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
  })
}

/** 真按键：SendKeys 走系统输入队列，globalShortcut 能收到 */
function pressAltShiftK() {
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait("%+k")'
    ],
    { stdio: 'ignore', timeout: 15000 }
  )
}

async function main() {
  if (!fs.existsSync(exePath)) {
    say(`[smoke] FAIL 找不到产物：${exePath}（先跑 npm run build:win）`)
    process.exit(1)
  }
  say(`[smoke] exe = ${exePath}`)

  // 单实例锁：外面有同名实例时，新进程会把控制权交出去、自己不留窗口
  let others = []
  try {
    others = execFileSync('tasklist', ['/FI', 'IMAGENAME eq InterviewAssistant.exe', '/NH'], {
      encoding: 'utf-8'
    })
      .split('\n')
      .filter((l) => l.includes('InterviewAssistant.exe'))
  } catch {}
  if (others.length > 0) {
    say('[smoke] SKIP 已有 InterviewAssistant 在运行，单实例锁会让本次判定失真；先关掉再跑')
    process.exit(2)
  }

  const port = await freePort()
  const userData = path.join(os.tmpdir(), `ia-smoke-p23-${Date.now()}`)
  fs.mkdirSync(userData, { recursive: true })

  // 清掉会让 exe 走 Node 模式的环境变量（沙箱会注入）
  const cleanEnv = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (k === 'ELECTRON_RUN_AS_NODE' || k === 'NODE_OPTIONS' || k === 'ELECTRON_FORCE_IS_PACKAGED') continue
    if (k.startsWith('WORKBUDDY_') || k.startsWith('CODEBUDDY_')) continue
    cleanEnv[k] = v
  }

  const stdout = path.join(userData, 'smoke-stdout.txt')
  const stderr = path.join(userData, 'smoke-stderr.txt')
  say(`[smoke] debug port = ${port}`)
  const child = spawn(
    exePath,
    [`--user-data-dir=${userData}`, `--remote-debugging-port=${port}`],
    {
      cwd: path.dirname(exePath),
      env: cleanEnv,
      stdio: ['ignore', fs.openSync(stdout, 'w'), fs.openSync(stderr, 'w')]
    }
  )
  say(`[smoke] pid = ${child.pid}`)

  let exited = false
  let exitCode = null
  child.on('exit', (c) => {
    exited = true
    exitCode = c
  })

  try {
    /* ---------- 1. 进程存活 + 主窗口装载 ---------- */
    let mainTarget = null
    for (let i = 0; i < 80; i++) {
      await sleep(700)
      if (exited) break
      try {
        const targets = await listTargets(port)
        mainTarget = targets.find((t) => t.type === 'page' && t.url.includes('out/renderer/index.html'))
        if (mainTarget) break
      } catch {}
    }

    if (exited) {
      say(`[smoke] FAIL 进程已退出，退出码 ${exitCode}`)
      say('[smoke] stderr 尾部：')
      try { say(fs.readFileSync(stderr, 'utf-8').split('\n').slice(-20).join('\n')) } catch {}
      process.exit(1)
    }
    check('进程存活', !exited, `pid=${child.pid}`)
    check('主窗口已装载 index.html', !!mainTarget, mainTarget ? mainTarget.url : '未在 /json/list 找到')
    if (!mainTarget) throw new Error('主窗口没起来，后续断言无法进行')

    const mainWs = mainTarget.webSocketDebuggerUrl
    const apiOk = await evaluate(mainWs, 'typeof window.api === "object" && typeof window.api.overlay === "object"')
    check('preload 通道可用（window.api.overlay）', apiOk === true)

    /* ---------- 2. 提示板可唤起 ---------- */
    const hiddenAtFirst = await evaluate(mainWs, 'window.api.overlay.isVisible()')
    say(`[smoke] 初始 overlay 可见性 = ${hiddenAtFirst}`)
    const shown = await evaluate(mainWs, 'window.api.overlay.show()')
    await sleep(1200)
    const visibleAfter = await evaluate(mainWs, 'window.api.overlay.isVisible()')
    check('提示板可唤起（overlay.show → isVisible）', shown === true && visibleAfter === true, `show=${shown} isVisible=${visibleAfter}`)

    let overlayTarget = null
    try {
      const targets = await listTargets(port)
      overlayTarget = targets.find((t) => t.type === 'page' && t.url.includes('out/renderer/overlay.html'))
    } catch {}
    check('提示板窗口已装载 overlay.html', !!overlayTarget, overlayTarget ? overlayTarget.url : '未在 /json/list 找到')

    if (overlayTarget) {
      const workletProbe = await evaluate(
        overlayTarget.webSocketDebuggerUrl,
        `(async () => {
          const ctx = new AudioContext()
          try {
            if (!ctx.audioWorklet) return { ok: false, error: 'audioWorklet unavailable' }
            await ctx.audioWorklet.addModule('./audio-worklet-processor.js')
            return { ok: true }
          } catch (e) {
            return { ok: false, error: String(e && e.message ? e.message : e) }
          } finally {
            await ctx.close().catch(() => {})
          }
        })()`
      )
      check(
        '打包产物 AudioWorklet 模块可加载',
        Boolean(workletProbe && workletProbe.ok === true),
        workletProbe && workletProbe.error ? workletProbe.error : 'app.asar ok'
      )
    }

    // 复位：别让提示板一直盖着干扰后续按键判定
    await evaluate(mainWs, 'window.api.overlay.hide()')
    await sleep(800)

    /* ---------- 3. Alt+Shift+K 唤起快捷键面板 ---------- */
    const sheetBefore = await evaluate(mainWs, 'window.api.shortcuts.isVisible()')
    pressAltShiftK()
    await sleep(1500)
    const sheetAfter = await evaluate(mainWs, 'window.api.shortcuts.isVisible()')

    let sheetTarget = null
    try {
      const targets = await listTargets(port)
      sheetTarget = targets.find((t) => t.type === 'page' && t.url.includes('out/renderer/shortcuts.html'))
    } catch {}
    check(
      'Alt+Shift+K 唤起快捷键面板',
      sheetBefore === false && sheetAfter === true,
      `按键前=${sheetBefore} 按键后=${sheetAfter}`
    )
    check('快捷键面板窗口已装载 shortcuts.html', !!sheetTarget, sheetTarget ? sheetTarget.url : '未在 /json/list 找到')

    // 再按一次应收起
    pressAltShiftK()
    await sleep(1500)
    const sheetToggled = await evaluate(mainWs, 'window.api.shortcuts.isVisible()')
    check('再按一次 Alt+Shift+K 收起', sheetToggled === false, `第二次按键后=${sheetToggled}`)

    // 第三次仍能唤起（防"只能开一次"这类回归）
    pressAltShiftK()
    await sleep(1500)
    const sheetAgain = await evaluate(mainWs, 'window.api.shortcuts.isVisible()')
    check('第三次仍能唤起（热键未失效）', sheetAgain === true, `第三次=${sheetAgain}`)
  } finally {
    try {
      if (!exited) {
        child.kill()
        await sleep(600)
        if (!exited) execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      }
    } catch {}
    try { fs.rmSync(userData, { recursive: true, force: true }) } catch {}
  }

  const failed = results.filter((r) => !r.pass)
  say('')
  say(`================ 汇总：${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length} ================`)
  if (failed.length > 0) {
    for (const f of failed) say(`FAIL  ${f.name}  ${f.detail}`)
    process.exit(1)
  }
  process.exit(0)
}

main().catch((e) => {
  say(`[smoke] 异常：${e && e.message ? e.message : e}`)
  process.exit(1)
})
