/* eslint-disable */
/**
 * 验证「转写碎片合并」：一句话被服务端 VAD 切成多段时，只该问一次。
 *
 * 手法：harness 是主进程，可以直接给提示板窗口 send('asr:utterance')，
 * 精确控制"碎片到达的时间点"；模型侧用本地 stub 记录请求体，数请求次数。
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const http = require('http')
const { app, BrowserWindow } = require('electron')

const tmpRoot = path.join(os.tmpdir(), `ia-frag-${Date.now()}`)
const u = path.join(tmpRoot, 'u')
const d = path.join(tmpRoot, 'd')
fs.mkdirSync(u, { recursive: true })
fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(path.join(u, 'settings.json'), JSON.stringify({ dataDir: d }), 'utf-8')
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

/* ------------------------------ stub 模型 ------------------------------ */
const bodies = []
function startStub() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        try { bodies.push(JSON.parse(raw)) } catch { bodies.push(null) }
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '好' } }] })}\n\n`)
        res.write('data: [DONE]\n\n')
        res.end()
      })
    })
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
}

/** 从最近一次请求里取出用户问题（OpenAI 格式最后一条 message） */
function lastUserText() {
  const b = bodies[bodies.length - 1]
  if (!b || !Array.isArray(b.messages)) return ''
  const last = b.messages[b.messages.length - 1]
  return typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content ?? '')
}

async function run() {
  await app.whenReady()
  await sleep(4500)
  const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
  const overlay = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('overlay.html'))
  if (!main || !overlay) { say('窗口未创建'); finish(); return }
  const js = (code) => main.webContents.executeJavaScript(code, true)

  const stub = await startStub()
  const url = `http://127.0.0.1:${stub.address().port}`
  await js(`window.api.settings.setApiKey('deepseek', 'k')`)
  await js(`window.api.settings.patch({ apiProvider: 'deepseek', apiURLs: { deepseek: ${JSON.stringify(url)} } })`)
  const session = JSON.parse(
    await js(`window.api.session.create({ title: '碎片测试', role: 'QA' }).then((s) => JSON.stringify({ id: s.id }))`)
  )
  await js(`window.api.overlay.show()`)
  await sleep(900)

  /** 直接给提示板窗口投一条"转写片段" */
  const utter = (text) => overlay.webContents.send('asr:utterance', { text })

  /* ---------- 1. 被切成两段的同一句话：只问一次，且是拼接后的 ----------
   * 间隔必须是**真实间隔**：服务端 end_window_size=900ms，两条独立定稿分句
   * 天然相隔 ≥900ms。原来这里用 250ms（现实中不可能出现），把「合并窗口
   * 450ms < 900ms」这个缺陷盖住了，等于测了个假场景。 */
  bodies.length = 0
  utter('我想问一下你那个调度')
  await sleep(1000)
  utter('算法是怎么设计的？')
  await sleep(1500)
  check(
    '两段碎片（间隔 1000ms，贴近真实 VAD）→ 只提问 1 次',
    bodies.length === 1,
    `请求数=${bodies.length}`
  )
  check(
    '提问内容是拼接后的完整句',
    lastUserText().includes('调度') && lastUserText().includes('算法是怎么设计的'),
    `末尾问题=「${lastUserText().slice(-40)}」`
  )

  /* ---------- 2. 以问号结尾且足够长 → 立即提问（不等合并窗口） ---------- */
  bodies.length = 0
  utter('你先简单自我介绍一下呗？')
  await sleep(220)
  check('长问句立即提问（220ms 内已发出）', bodies.length === 1, `请求数=${bodies.length}`)
  await sleep(600)

  /* ---------- 2b. 带句号的陈述句不再"立即"：先等静默窗口，给后半句合并机会 ----------
   * 火山给每条定稿都自动加标点，碎片同样以「。」结尾；如果还按标点判断，
   * 真实场次里 68/96 条会绕过合并（这就是 BUG-39 修复失效的原因）。 */
  bodies.length = 0
  utter('我想看看 AI Agent 的开发方向。')
  await sleep(300)
  const early = bodies.length
  await sleep(1200)
  check(
    '陈述句先等静默窗口再提问',
    early === 0 && bodies.length === 1,
    `300ms 时=${early} 1500ms 时=${bodies.length}`
  )

  /* ---------- 3. 半句没有下文：静默到期后仍然会问 ----------
   * 注意不能用「那你觉得」这种 4 字碎片 —— 它没有疑问信号，会被内容门槛判为
   * 「无提问意图」直接丢弃（这是语气词修复后的预期行为）。这里要验证的是
   * "合法的半句在等不到下文时不会被吞掉"。 */
  bodies.length = 0
  utter('那你觉得这个方案怎么样')
  await sleep(900)
  const beforeTimeout = bodies.length
  await sleep(700)
  check(
    '半句无下文：静默到期后补发（不会吞掉问题）',
    beforeTimeout === 0 && bodies.length === 1,
    `900ms 时=${beforeTimeout} 1600ms 时=${bodies.length}`
  )

  /* ---------- 4. 会话结束后来的碎片：不能再问 ---------- */
  bodies.length = 0
  await js(`window.api.session.end(${JSON.stringify(session.id)})`)
  await sleep(900)
  utter('会话结束后的废话。')
  // 陈述句要等满静默窗口（1200ms）才会走到 handleQuestion，这里必须等过窗口
  await sleep(1800)
  check('会话结束后不再提问', bodies.length === 0, `请求数=${bodies.length}`)

  stub.close()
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
  try { fs.writeFileSync(path.join(__dirname, 'utterance-merge-main-report.txt'), lines.join('\n'), 'utf-8') } catch {}
  try { app.exit(0) } catch { process.exit(0) }
}

process.on('uncaughtException', (e) => say('主进程异常: ' + (e && e.stack ? e.stack : String(e))))
process.on('unhandledRejection', (e) => say('未处理拒绝: ' + (e && e.stack ? e.stack : String(e))))
run().catch((e) => { say('脚本异常: ' + (e && e.stack ? e.stack : String(e))); finish() })
