/* eslint-disable */
/** 一次性诊断脚本：确认 rAF 是否在跑、元素包围盒是否稳定。用完即删。 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const { _electron: electron } = require('playwright')

const PROJECT_ROOT = path.resolve(__dirname, '../../..')
const MAIN = path.join(PROJECT_ROOT, 'out/main/index.js')

const env = {}
for (const [k, v] of Object.entries(process.env)) {
  if (k.startsWith('WORKBUDDY_') || k.startsWith('CODEBUDDY_')) continue
  if (k === 'ELECTRON_RUN_AS_NODE' || k === 'NODE_OPTIONS') continue
  env[k] = v
}

;(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-probe-'))
  const userData = path.join(root, 'userData')
  const data = path.join(root, 'data')
  fs.mkdirSync(userData, { recursive: true })
  fs.mkdirSync(data, { recursive: true })
  fs.writeFileSync(
    path.join(userData, 'settings.json'),
    JSON.stringify({
      dataDir: data,
      apiProvider: 'ollama',
      apiURLs: { ollama: 'http://127.0.0.1:1/v1' },
      apiModels: { ollama: 'x' },
      asrProvider: 'whisper',
      searchProvider: 'off',
      screenshotShortcut: '',
      asrShortcuts: { microphone: '', system: '', mute: '' }
    })
  )

  const app = await electron.launch({
    executablePath: require('electron'),
    args: [MAIN, `--user-data-dir=${userData}`],
    cwd: PROJECT_ROOT,
    env
  })
  await app.firstWindow()
  const pages = app.windows()
  console.log('窗口数', pages.length, pages.map((p) => p.url()))
  const main = pages.find((p) => p.url().includes('index.html'))
  await main.waitForSelector('[data-testid="nav-setup"]')

  const info = await main.evaluate(async () => {
    let frames = 0
    const t0 = performance.now()
    await new Promise((resolve) => {
      const tick = () => {
        frames += 1
        if (performance.now() - t0 > 500) resolve()
        else requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    const el = document.querySelector('[data-testid="nav-setup"]')
    const box1 = el.getBoundingClientRect()
    await new Promise((r) => setTimeout(r, 200))
    const box2 = el.getBoundingClientRect()
    return {
      frames,
      visibility: document.visibilityState,
      hasFocus: document.hasFocus(),
      box1: { x: box1.x, y: box1.y, w: box1.width, h: box1.height },
      box2: { x: box2.x, y: box2.y, w: box2.width, h: box2.height },
      animations: document.getAnimations().map((a) => ({
        name: a.animationName || a.constructor.name,
        state: a.playState,
        target: a.effect && a.effect.target ? a.effect.target.className : '?'
      }))
    }
  })
  console.log(JSON.stringify(info, null, 2))

  const bounds = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((w) => ({
      url: w.webContents.getURL(),
      visible: w.isVisible(),
      focused: w.isFocused(),
      bounds: w.getBounds()
    }))
  )
  console.log(JSON.stringify(bounds, null, 2))

  // 试三种点法
  for (const mode of ['normal', 'force', 'dispatch']) {
    const t0 = Date.now()
    try {
      if (mode === 'dispatch') {
        await main.locator('[data-testid="nav-knowledge"]').dispatchEvent('click')
      } else {
        await main
          .locator('[data-testid="nav-knowledge"]')
          .click({ force: mode === 'force', timeout: 8000 })
      }
      console.log(`点击 ${mode}: OK (${Date.now() - t0}ms)`)
    } catch (error) {
      console.log(`点击 ${mode}: 失败 (${Date.now() - t0}ms) ${String(error.message).split('\n')[0]}`)
    }
    await main.evaluate(() => {
      document.querySelector('[data-testid="nav-setup"]').click()
    })
  }

  await app.close()
  fs.rmSync(root, { recursive: true, force: true })
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
