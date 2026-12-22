/* eslint-disable */
/**
 * 复盘面板 + 一键入库 UI 冒烟（隔离数据）
 * 用法：./node_modules/electron/dist/electron.exe _qa/manual/review-ui-smoke.js
 * 使用隔离的临时数据目录，不碰真实历史。
 * 不要提交运行产生的密钥或数据。
 */
/* eslint-disable */
const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const tmpRoot = path.join(os.tmpdir(), `ia-review-${Date.now()}`)
const u = path.join(tmpRoot, 'u')
const d = path.join(tmpRoot, 'data')
fs.mkdirSync(u, { recursive: true }); fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(path.join(u, 'settings.json'), JSON.stringify({ dataDir: d, theme: 'light' }), 'utf-8')
app.setPath('userData', u); app.setPath('documents', tmpRoot)
require(path.resolve(__dirname, '../../out/main/index.js'))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
setTimeout(() => { console.log('WATCHDOG'); app.exit(3) }, 60000)

async function main() {
  await app.whenReady()
  await sleep(5000)
  const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
  const js = (code) => win.webContents.executeJavaScript(code, true)

  const sid = await js(`window.api.session.create({ title: '复盘验收', role: '后端工程师', kind: 'formal' }).then((s) => s.id)`)
  await js(`window.api.session.addTurn('${sid}', { question: '订单系统难点是什么', answer: '最难的是库存一致性，我们用预扣加对账。' })`)
  await sleep(600)

  await js(`document.querySelector('[data-testid="nav-history"]').click()`)
  await sleep(800)
  await js(`(() => { const b = [...document.querySelectorAll('main button')].find((x) => x.textContent.includes('复盘验收')); if (b) b.click(); return !!b })()`)
  await sleep(800)
  await js(`document.querySelector('[data-testid="history-review"]').click()`)
  await sleep(600)
  const panel = await js(`(() => { const p = document.querySelector('[data-testid="history-review-panel"]'); return p ? p.textContent.slice(0, 200) : null })()`)
  console.log('PANEL ' + JSON.stringify(panel))

  const clicked = await js(`(() => { const p = document.querySelector('[data-testid="history-review-panel"]'); const b = p && [...p.querySelectorAll('button')].find((x) => x.textContent.includes('一键入库')); if (b) b.click(); return !!b })()`)
  await sleep(400)
  const modal = await js(`!!document.querySelector('[data-testid="review-import-kb"]')`)
  if (modal) await js(`document.querySelector('[data-testid="review-import-save"]').click()`)
  await sleep(1500)

  const { readDatabase } = require('../../scripts/read-db.cjs')
  const db = readDatabase(d)
  const kb = db.knowledgeBases.find((item) => item.entries.some((entry) => entry.title === '订单系统难点是什么'))
  const turn = db.sessions.find((s) => s.id === sid).turns[0]
  console.log('RESULT ' + JSON.stringify({ clicked, modal, kbName: kb && kb.name, imported: turn.kbImported }))
  app.exit(0)
}
main().catch((e) => { console.log('FAIL ' + (e && e.message)); app.exit(1) })
