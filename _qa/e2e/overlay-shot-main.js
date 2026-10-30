/* eslint-disable */
/**
 * 截图取证：连续问 3 题后，把提示板窗口本体抓成 PNG。
 * 用途是给人看"历史确实都在、窗口没长高"。
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const http = require('http')
const { app, BrowserWindow } = require('electron')

const tmpRoot = path.join(os.tmpdir(), `ia-shot-${Date.now()}`)
const u = path.join(tmpRoot, 'u')
const d = path.join(tmpRoot, 'd')
fs.mkdirSync(u, { recursive: true })
fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(path.join(u, 'settings.json'), JSON.stringify({ dataDir: d }), 'utf-8')
app.setPath('userData', u)
app.setPath('documents', tmpRoot)
require(path.resolve(__dirname, '../../out/main/index.js'))

const say = (s) => console.log(s)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const ANSWERS = [
  '我做过两个项目。一个叫 TideShift，储能调度优化，用 Gurobi 解混合整数规划；另一个叫 Trinity，LangGraph 搭的多智能体加 RAG 评测。',
  '调度那部分用的是滚动时域加温度约束的 MILP，先按 15 分钟粒度排计划，再用一阶 RC 模型修正电池温升，避免高温工况下寿命衰减。',
  '专业课主要是传热学、工程热力学和自动控制。传热学帮我建电芯热模型，自控帮我理解闭环调节。'
]

function startStub() {
  let n = 0
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      req.on('data', () => {})
      req.on('end', async () => {
        const text = ANSWERS[Math.min(n, ANSWERS.length - 1)]
        n += 1
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
        for (const ch of text.match(/[\s\S]{1,12}/g) || []) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: ch } }] })}\n\n`)
          await sleep(25)
        }
        res.write('data: [DONE]\n\n')
        res.end()
      })
    })
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
}

async function run() {
  await app.whenReady()
  await sleep(4500)
  const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
  const overlay = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('overlay.html'))
  if (!main || !overlay) {
    say('窗口未创建')
    finish()
    return
  }
  const js = (code) => main.webContents.executeJavaScript(code, true)
  const stub = await startStub()
  const url = `http://127.0.0.1:${stub.address().port}`
  await js(`window.api.settings.setApiKey('deepseek', 'k')`)
  await js(`window.api.settings.patch({ apiProvider: 'deepseek', apiURLs: { deepseek: ${JSON.stringify(url)} } })`)
  await js(`window.api.session.create({ title: '仿真与 AI 助理工程师', role: '仿真工程师' })`)
  await js(`window.api.overlay.show()`)
  await js(`window.api.overlay.resize(560, 420)`)
  await sleep(1000)

  const utter = (text) => overlay.webContents.send('asr:utterance', { text })
  for (const q of [
    '你先简单自我介绍一下呗？',
    '你那个调度算法是怎么设计的？',
    '专业课都学过哪些内容？'
  ]) {
    utter(q)
    await sleep(2600)
  }
  // 滚回顶部，证明"最早那题也翻得到"
  await overlay.webContents.executeJavaScript(
    `(() => { const b = document.querySelector('.overflow-y-auto'); if (b) b.scrollTop = 0; return true })()`,
    true
  )
  await sleep(400)

  const image = await overlay.webContents.capturePage()
  const outDir = path.resolve(__dirname, '../../shots')
  fs.mkdirSync(outDir, { recursive: true })
  const file = path.join(outDir, 'overlay-history.png')
  fs.writeFileSync(file, image.toPNG())
  say('截图已保存: ' + file)

  stub.close()
  finish()
}

function finish() {
  try {
    app.exit(0)
  } catch {
    process.exit(0)
  }
}

process.on('uncaughtException', (e) => say('异常: ' + (e && e.stack ? e.stack : String(e))))
run().catch((e) => {
  say('脚本异常: ' + (e && e.stack ? e.stack : String(e)))
  finish()
})
