/* eslint-disable */
/**
 * 验证「一个嗯不会触发一整段回答」以及配套的三道闸门。
 *
 * 手法：harness 是主进程，直接调 `window.api.ai.ask()` —— 这正是提示板
 * 真正发问时走的入口。模型侧用本地 stub 记录请求体，数请求次数。
 *
 * 覆盖：
 *   1. 语气词 / 无意图短句 → skipped，且**一个 HTTP 请求都不发**
 *   2. 真问题 → 正常发问
 *   3. 薪资短答 → 不能被误杀
 *   4. 逐字重复的提问 → 第二次只答增量（max_tokens 200 + 增量提示）
 *   5. 命中「没太听清」→ 自动重生成并返回修正后的答案
 *   6. 重试仍命中 → 返回兜底话术，且不再发第三次请求
 *   7. 口头禅超限 → 只写 diag 打点，不额外请求、不改写原文
 *   8. 提示词分层：题型分支注入正确、字数与 token 同向、全文无「多说」
 *   9. 字数硬截断：超长回答按句砍到上限内，且不留半句
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const http = require('http')
const { app, BrowserWindow } = require('electron')

const tmpRoot = path.join(os.tmpdir(), `ia-filler-${Date.now()}`)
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
let mode = 'ok'
let clarifyCount = 0

function startStub() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        try { bodies.push(JSON.parse(raw)) } catch { bodies.push(null) }
        let text = '好'
        if (mode === 'clarify') {
          clarifyCount += 1
          text = clarifyCount === 1
            ? '这个问题我没太听清，能再说一遍吗？'
            : '您问的是调度算法，我按温度约束那条线来说。'
        } else if (mode === 'clarify-always') {
          clarifyCount += 1
          text = '这个问题我没太听清，能再说一遍吗？'
        } else if (mode === 'filler') {
          text = '说白了就是缓存没对齐，其实说白了是时序问题，然后说白了就是没加锁。'
        } else if (mode === 'long') {
          // 10 句 × 21 字 ≈ 210 字，远超市面上任一题型预算，确保硬截断一定被触发。
          // 原来是 5 句 ≈ 80 字，2026-10-19 把 general 预算从 60 提到 140 之后，
          // 80 字已经不再超限，这条用例就变成了「测了个没发生的事」。
          text = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']
            .map((n) => `第${n}句大概二十个字用来测试截断逻辑是否生效。`)
            .join('')
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`)
        res.write('data: [DONE]\n\n')
        res.end()
      })
    })
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
}

function lastUserText() {
  const b = bodies[bodies.length - 1]
  if (!b || !Array.isArray(b.messages)) return ''
  const last = b.messages[b.messages.length - 1]
  return typeof last?.content === 'string' ? last.content : ''
}

async function run() {
  await app.whenReady()
  await sleep(4500)
  const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
  if (!main) { say('主窗口未创建'); finish(); return }
  const js = (code) => main.webContents.executeJavaScript(code, true)

  const stub = await startStub()
  const url = `http://127.0.0.1:${stub.address().port}`
  await js(`window.api.settings.setApiKey('deepseek', 'k')`)
  await js(`window.api.settings.patch({ apiProvider: 'deepseek', apiURLs: { deepseek: ${JSON.stringify(url)} } })`)
  const sessionId = JSON.parse(
    await js(`window.api.session.create({ title: '语气词测试', role: 'QA' }).then((s) => JSON.stringify(s.id))`)
  )

  let seq = 0
  const ask = async (question) => {
    seq += 1
    const id = `filler-${seq}`
    const raw = await js(
      `window.api.ai.ask({ requestId: ${JSON.stringify(id)}, sessionId: ${JSON.stringify(sessionId)}, question: ${JSON.stringify(question)} }).then((r) => JSON.stringify(r))`
    )
    return JSON.parse(raw)
  }

  /* ---------- 1. 语气词与无意图短句：不发请求 ---------- */
  const fillers = ['嗯', '对', '哦', 'OK.', '嗯，好。', '嗯，行，挺好。', '对呀。', '明白。']
  bodies.length = 0
  const skipped = []
  for (const text of fillers) skipped.push(await ask(text))
  check(
    '8 条语气词全部 skipped',
    skipped.every((r) => r.ok === true && r.skipped === true),
    skipped.map((r) => r.reason).join(',')
  )
  check('语气词没有发出任何 HTTP 请求', bodies.length === 0, `请求数=${bodies.length}`)

  const noIntent = ['材料学', '传热学', '联调', '11克左右。', '450，嗯。']
  bodies.length = 0
  const noIntentResults = []
  for (const text of noIntent) noIntentResults.push(await ask(text))
  check(
    '5 条无意图短句全部 skipped',
    noIntentResults.every((r) => r.skipped === true),
    noIntentResults.map((r) => r.reason).join(',')
  )
  check('无意图短句没有发出请求', bodies.length === 0, `请求数=${bodies.length}`)

  /* ---------- 2. 真问题正常发问 ---------- */
  bodies.length = 0
  const real = await ask('你今年是应届是吧？')
  check('真问题正常发问', real.ok === true && !real.skipped && bodies.length === 1, `请求数=${bodies.length}`)
  check('问题原文进入请求体', lastUserText().includes('应届'), lastUserText().slice(-30))

  /* ---------- 2b. 提示词分层：题型分支、字数约束、无「多说」 ---------- */
  bodies.length = 0
  await ask('喂，您好。')
  const greetBody = bodies[bodies.length - 1]
  check('问候照常发问', bodies.length === 1, `请求数=${bodies.length}`)
  check(
    '问候的 max_tokens ≤ 120',
    Boolean(greetBody) && greetBody.max_tokens <= 120,
    String(greetBody && greetBody.max_tokens)
  )
  const systemText = (body) =>
    ((body && body.messages) || []).find((m) => m.role === 'system')?.content || ''
  const greetSystem = systemText(greetBody)
  check('请求体不含「多说」', greetSystem.length > 0 && !greetSystem.includes('多说'))
  check('问候注入 greeting 分支', greetSystem.includes('QUESTION TYPE — GREETING'))
  check(
    '问候不含技术四段式',
    !greetSystem.includes('1. 核心思路') && !greetSystem.includes('QUESTION TYPE — TECHNICAL')
  )

  /* ---------- 3. 短问句与薪资短答不能被误杀 ---------- */
  bodies.length = 0
  await ask('物理呢？')
  await ask('11K左右')
  check('短问句「物理呢？」照常发问', bodies.length >= 1, `请求数=${bodies.length}`)
  check(
    '薪资短答「11K左右」照常发问',
    bodies.length === 2,
    `请求数=${bodies.length}`
  )

  /* ---------- 4. 逐字重复：整段交付型不降级，技术题才只答增量 ---------- */
  /**
   * 2026-10-20 起规则变了：`intro` / `project` 被重复问**不降级**。
   * 面试官重复问这两种题通常不是要「增量」，是没听清或想再听一遍完整版；
   * 降级成 duplicate 会得到「补充一点，……」这种一百字的残片。
   * 这条断言原来盯着「第二次压到 200 tokens」，改完之后一直红着——
   * 规则改了，测试也得跟着改，否则它测的是旧行为。
   */
  bodies.length = 0
  await ask('你先简单自我介绍一下呗？')
  await ask('你先简单自我介绍一下呗？')
  check('重复提问仍然发问（不能沉默）', bodies.length === 2, `请求数=${bodies.length}`)
  check(
    '重复自我介绍：要求完整重讲',
    lastUserText().includes('完整重讲一遍'),
    lastUserText().slice(-40)
  )
  const introDup = bodies[bodies.length - 1]
  check(
    '重复自我介绍仍按 intro 预算（900 tokens）',
    introDup && introDup.max_tokens === 900,
    String(introDup && introDup.max_tokens)
  )
  check(
    '重复自我介绍注入 intro 分支',
    systemText(introDup).includes('QUESTION TYPE — SELF-INTRODUCTION')
  )

  // 技术题重复：仍然走 duplicate（「只补一句增量」这条规则没有取消）
  bodies.length = 0
  await ask('死锁的四个必要条件是什么？')
  await ask('死锁的四个必要条件是什么？')
  check('技术题重复仍然发问', bodies.length === 2, `请求数=${bodies.length}`)
  check(
    '技术题重复：只补一句增量',
    lastUserText().includes('已经回答过') && lastUserText().includes('只补一句增量'),
    lastUserText().slice(-60)
  )
  const dupBody = bodies[bodies.length - 1]
  // duplicate 预算在 shared/promptTypes.ts 里是 80 字 / 200 tokens（2026-10-19 上调）
  check('技术题重复 max_tokens 压到 200', dupBody && dupBody.max_tokens === 200, String(dupBody && dupBody.max_tokens))
  const dupSystem = systemText(dupBody)
  check('重复提问注入 duplicate 分支', dupSystem.includes('QUESTION TYPE — DUPLICATE'))
  check(
    '重复提问不含技术四段式',
    !dupSystem.includes('1. 核心思路') && !dupSystem.includes('QUESTION TYPE — TECHNICAL')
  )

  /* ---------- 5. 「没太听清」→ 自动重生成 ---------- */
  mode = 'clarify'
  clarifyCount = 0
  bodies.length = 0
  const clarified = await ask('为什么用多 Agent，单个解决不了吗？')
  check('命中澄清句后自动重试（共 2 次请求）', bodies.length === 2, `请求数=${bodies.length}`)
  check(
    '返回的是修正后的答案',
    clarified.ok === true && clarified.text.includes('温度约束'),
    clarified.text
  )
  check(
    '修正后的答案不再包含澄清措辞',
    !/没太听清|能再说一遍/.test(clarified.text),
    clarified.text
  )

  /* ---------- 6. 重试仍命中 → 兜底话术，且不再发第三次 ---------- */
  mode = 'clarify-always'
  clarifyCount = 0
  bodies.length = 0
  const fellBack = await ask('为什么用多 Agent，单个解决不了吗？')
  check('两次都澄清时只发 2 次请求', bodies.length === 2, `请求数=${bodies.length}`)
  check(
    '返回兜底话术而不是第二次澄清',
    fellBack.ok === true && fellBack.text.includes('先说我确定的部分'),
    fellBack.text
  )
  check(
    '兜底后仍不含澄清措辞',
    !/没太听清|能再说一遍/.test(fellBack.text),
    fellBack.text
  )

  /* ---------- 7. 口头禅超限：只打点，不重写 ---------- */
  mode = 'filler'
  bodies.length = 0
  const fillerAnswer = await ask('为什么用多 Agent，单个解决不了吗？')
  check('口头禅超限不额外请求', bodies.length === 1, `请求数=${bodies.length}`)
  check(
    '默认不重写，原文保留',
    fillerAnswer.ok === true && fillerAnswer.text.includes('说白了'),
    fillerAnswer.text
  )
  const diagFile = path.join(u, 'diag.log')
  const diagText = fs.existsSync(diagFile) ? fs.readFileSync(diagFile, 'utf-8') : ''
  check('写入 filler_overuse 打点', diagText.includes('[filler_overuse]'), diagText.slice(-100))

  /* ---------- 8. 字数硬截断：超长回答按句砍 ---------- */
  mode = 'long'
  bodies.length = 0
  // 用 general 题（2026-10-25 起 200 字）测截断。原来用的是「你今年是应届是吧？」，
  // 这句话现在被判成 fact（60 字），截断线不同，会把用例测成另一回事。
  const longAnswer = await ask('你平时有什么爱好？')
  const longLen = Array.from(String(longAnswer.text || '').replace(/\s/g, '')).length
  check('超长回答被截断到 200 字内', longLen <= 200, `${longLen} 字`)
  check('截断后保留完整句', String(longAnswer.text || '').endsWith('。'), longAnswer.text)
  check('末句被砍掉', !String(longAnswer.text || '').includes('第16句'), longAnswer.text)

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
  try { fs.writeFileSync(path.join(__dirname, 'filler-guard-main-report.txt'), lines.join('\n'), 'utf-8') } catch {}
  try { app.exit(0) } catch { process.exit(0) }
}

process.on('uncaughtException', (e) => say('主进程异常: ' + (e && e.stack ? e.stack : String(e))))
process.on('unhandledRejection', (e) => say('未处理拒绝: ' + (e && e.stack ? e.stack : String(e))))
run().catch((e) => { say('脚本异常: ' + (e && e.stack ? e.stack : String(e))); finish() })
