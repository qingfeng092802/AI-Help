/* eslint-disable */
/** 诊断：连续两次「启动 → 点击 → 关闭」，看第二次的 rAF 与可点击性。用完即删。 */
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

async function once(round) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `ia-probe-${round}-`))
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
  const main = app.windows().find((p) => p.url().includes('index.html'))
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
      setTimeout(resolve, 1200)
    })
    return { frames, visibility: document.visibilityState, hasFocus: document.hasFocus() }
  })

  const wins = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((w) => ({
      url: w.webContents.getURL().split('/').pop(),
      visible: w.isVisible(),
      focused: w.isFocused()
    }))
  )
  console.log(`第 ${round} 次 rAF:`, JSON.stringify(info), '窗口:', JSON.stringify(wins))

  const t0 = Date.now()
  try {
    await main.locator('[data-testid="nav-knowledge"]').click({ timeout: 8000 })
    console.log(`第 ${round} 次点击: OK (${Date.now() - t0}ms)`)
  } catch (error) {
    console.log(`第 ${round} 次点击: 失败 (${Date.now() - t0}ms) ${String(error.message).split('\n')[0]}`)
  }

  await app.close()
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {}
}

;(async () => {
  await once(1)
  await once(2)
  await once(3)
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
