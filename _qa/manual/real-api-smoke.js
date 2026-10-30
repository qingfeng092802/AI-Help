/* eslint-disable */
/**
 * 真实 API 冒烟：一键备战 + 首句量化 + 提示板胶囊
 * 用法：./node_modules/electron/dist/electron.exe _qa/manual/real-api-smoke.js
 * 需要本机真实 DeepSeek Key（%APPDATA%\interview-assistant-win），会产生少量 API 费用。
 * 不要提交运行产生的密钥或数据。
 */
/* eslint-disable */
const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const REAL = path.join(os.homedir(), 'AppData', 'Roaming', 'interview-assistant-win')
const tmpRoot = path.join(os.tmpdir(), `ia-iv-${Date.now()}`)
const u = path.join(tmpRoot, 'u')
const d = path.join(tmpRoot, 'data')
fs.mkdirSync(u, { recursive: true }); fs.mkdirSync(d, { recursive: true })
const settings = JSON.parse(fs.readFileSync(path.join(REAL, 'settings.json'), 'utf8'))
settings.dataDir = d
settings.hiddenFromScreenCapture = false
fs.writeFileSync(path.join(u, 'settings.json'), JSON.stringify(settings, null, 2), 'utf-8')
for (const f of ['secrets.json', 'Local State']) {
  const src = path.join(REAL, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(u, f))
}
app.setPath('userData', u); app.setPath('documents', tmpRoot)
require(path.resolve(__dirname, '../out/main/index.js'))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
setTimeout(() => { console.log('WATCHDOG'); app.exit(3) }, 120000)

async function main() {
  await app.whenReady()
  await sleep(6000)
  const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
  const overlay = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('overlay.html'))
  const js = (code) => win.webContents.executeJavaScript(code, true)
  await js(`window.api.overlay.show()`)
  const sid = await js(`window.api.session.create({ title: 'iv-real', role: '后端工程师', kind: 'formal', context: '目标岗位：后端工程师' }).then((s) => s.id)`)
  const ask = (q) => js(`window.api.ai.ask({ requestId: 'iv-${Date.now()}-${Math.random().toString(16).slice(2)}', sessionId: '${sid}', question: ${JSON.stringify(q)} }).then((r) => ({ ok: r.ok, text: r.text, error: r.error })).catch((e) => ({ ok: false, error: String(e && e.message) }))`)

  const prep = await js(`window.api.ai.prepPlan({ role: '后端工程师', jd: '熟悉 Redis 缓存、LangChain、高并发订单系统', company: '' }).then((r) => ({ ok: true, hotwords: r.hotwords.length, added: r.added, kb: r.kbName })).catch((e) => ({ ok: false, error: String(e && e.message || e) }))`)
  console.log('PREP ' + JSON.stringify(prep))

  for (const q of ['下单链路从多少压到多少，靠哪几个手段？', '订单系统里最难的地方是什么？']) {
    const r = await ask(q)
    const first = (r.text || '').split(/[。！？!?]/)[0] || ''
    console.log('ASK ' + JSON.stringify({ q, ok: r.ok, len: (r.text || '').length, first, hasDigit: /\d/.test(first), error: r.error }))
    await sleep(800)
  }
  await sleep(1000)
  if (overlay) {
    const dom = await overlay.webContents.executeJavaScript(
      `JSON.stringify({ lead: (document.querySelector('[data-testid="overlay-answer-lead"]') || {}).textContent || '', metrics: document.querySelectorAll('.metric-pill').length, terms: document.querySelectorAll('.term-pill').length })`,
      true
    )
    console.log('OVERLAY ' + dom)
  }
  app.exit(0)
}
main().catch((e) => { console.log('FAIL ' + (e && e.message)); app.exit(1) })
