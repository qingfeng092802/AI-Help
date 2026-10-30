/* eslint-disable */
/**
 * 首字延迟体检：用**用户真实的知识库**跑，看 2 秒到底花在哪。
 *
 * 复制真实 settings + secrets + Local State，并把 dataDir 里那份
 * `interview-assistant.json` 一起复制过去 —— 知识库体量是延迟的主要变量之一，
 * 用空库测出来的数字没有意义。
 *
 * 每问一题读一行 `[timing]`，四个数：
 *   prep   建提示词（读库 / 拼上下文 / 拼 KB）
 *   prompt 提示词总字数（决定上传 + 服务端预填充的时间）
 *   first  进函数 → 第一个字
 *   total  进函数 → 整段生成完
 *
 *   IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs latency-main.js
 */
if (process.env.IA_ALLOW_REAL_API !== '1') {
  console.log('[跳过] latency-main.js 会调用真实模型并消耗 API 额度。')
  process.exit(0)
}

const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const REAL_USERDATA = path.join(app.getPath('appData'), 'interview-assistant-win')
const tmpRoot = path.join(os.tmpdir(), `ia-latency-${Date.now()}`)
const tmpUserData = path.join(tmpRoot, 'userData')
const tmpData = path.join(tmpRoot, 'data')
fs.mkdirSync(tmpUserData, { recursive: true })
fs.mkdirSync(tmpData, { recursive: true })

let settings = {}
try {
  settings = JSON.parse(fs.readFileSync(path.join(REAL_USERDATA, 'settings.json'), 'utf-8'))
} catch (error) {
  console.log('读不到用户设置:', error.message)
}
/** 真实数据目录：把库搬过来，保证 KB 体量一致 */
const realData = settings.dataDir
if (realData) {
  for (const name of fs.readdirSync(realData)) {
    if (!name.endsWith('.json')) continue
    try {
      fs.copyFileSync(path.join(realData, name), path.join(tmpData, name))
    } catch (error) {
      console.log(`复制 ${name} 失败:`, error.message)
    }
  }
}
settings.dataDir = tmpData
fs.writeFileSync(path.join(tmpUserData, 'settings.json'), JSON.stringify(settings, null, 2), 'utf-8')
for (const name of ['secrets.json', 'Local State']) {
  try {
    fs.copyFileSync(path.join(REAL_USERDATA, name), path.join(tmpUserData, name))
  } catch (error) {
    console.log(`复制 ${name} 失败:`, error.message)
  }
}

app.setPath('userData', tmpUserData)
app.setPath('documents', tmpRoot)
require(path.resolve(__dirname, '../../out/main/index.js'))

const QUESTIONS = [
  '你好，请做一下自我介绍。',
  '你都做了什么项目？',
  'Redis 缓存雪崩怎么解决',
  '你平时有什么爱好？'
]

const lines = []
const say = (s) => {
  lines.push(s)
  console.log(s)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const pad = (s, n) => {
  const w = [...String(s)].reduce((a, ch) => a + (ch.charCodeAt(0) > 127 ? 2 : 1), 0)
  return String(s) + ' '.repeat(Math.max(0, n - w))
}

function readDiag() {
  try {
    return fs.readFileSync(path.join(tmpUserData, 'diag.log'), 'utf-8').split('\n')
  } catch {
    return []
  }
}
const field = (line, key) => (line.match(new RegExp(`${key}=([^\\s]+)`)) || [])[1] || ''

async function run() {
  await app.whenReady()
  await sleep(4000)
  const main = BrowserWindow.getAllWindows().find((w) =>
    w.webContents.getURL().includes('index.html')
  )
  if (!main) {
    say('主窗口未创建')
    return finish()
  }
  const js = (code) => main.webContents.executeJavaScript(code, true)

  /** 用最近一场会话的 activeKBIds，复现用户真实的注入量 */
  const kbIds = await js(
    `window.api.session.list().then((all) => JSON.stringify(all[0]?.activeKBIds ?? []))`
  )
  const active = JSON.parse(kbIds || '[]')
  say(`隔离目录：${tmpRoot}`)
  say(`知识库：${active.length} 个已勾选\n`)

  const sessionId = await js(
    `window.api.session.create({ title: '延迟体检', role: 'agent开发', activeKBIds: ${JSON.stringify(
      active
    )} }).then((s) => s.id)`
  )

  say(pad('问题', 26) + pad('prep', 7) + pad('prompt', 9) + pad('first', 8) + pad('total', 8) + '题型')
  const rows = []
  for (let i = 0; i < QUESTIONS.length; i += 1) {
    const q = QUESTIONS[i]
    const before = readDiag().filter((l) => l.includes('[timing]')).length
    await js(
      `window.api.ai.ask({ requestId: 'lat-${i}', sessionId: ${JSON.stringify(
        sessionId
      )}, question: ${JSON.stringify(q)} }).then((r) => JSON.stringify({ ok: r.ok }))`
    )
    const timing = readDiag().filter((l) => l.includes('[timing]')).slice(before).pop() || ''
    const row = {
      q,
      prep: Number(field(timing, 'prep') || 0),
      prompt: Number(field(timing, 'prompt') || 0),
      first: Number(field(timing, 'first') || 0),
      total: Number(field(timing, 'total') || 0),
      type: field(timing, 'type')
    }
    rows.push(row)
    say(
      pad(q, 26) +
        pad(row.prep, 7) +
        pad(row.prompt, 9) +
        pad(row.first, 8) +
        pad(row.total, 8) +
        row.type
    )
    await sleep(300)
  }

  const avg = (key) => Math.round(rows.reduce((a, r) => a + r[key], 0) / rows.length)
  say('')
  say(`平均：prep ${avg('prep')}ms ｜ 首字 ${avg('first')}ms ｜ 整段 ${avg('total')}ms`)
  say(`提示词平均 ${avg('prompt')} 字`)

  const reportPath = path.join(__dirname, 'latency-main-report.txt')
  fs.writeFileSync(reportPath, lines.join('\n'), 'utf-8')
  say(`（报告已写入 _qa/e2e/${path.basename(reportPath)}）`)
  finish()
}

function finish() {
  try {
    app.quit()
    setTimeout(() => process.exit(0), 5000)
  } catch {
    process.exit(0)
  }
}

app.whenReady().then(() =>
  run().catch((error) => {
    say(`脚本异常：${error?.stack || error}`)
    finish()
  })
)
