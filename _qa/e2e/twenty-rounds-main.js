/* eslint-disable */
/**
 * 二十轮真机测试：**纯文本提问，不走语音，不碰公司调研**。
 *
 * 目的：验证「文字问题 → 知识库命中 → 生成回答」这条链路在连续 20 轮里的稳定性。
 *
 * 覆盖的六种情形（每轮固定顺序，每轮换一个新会话）：
 *   1. 自我介绍          —— 期望命中（标题命中）
 *   2. 啰嗦问法          —— 期望命中（停用词清洗）
 *   3. 口语同义          —— 期望命中（别名）
 *   4. 口语省略品牌名    —— 期望命中（反向纯中文兜底）
 *   5. 追问「那它有什么缺点」—— 期望命中（上下文合并）
 *   6. 闲聊              —— 期望**不**命中（误命中会答错题）
 *
 * 每轮新建会话，是为了让第 5 题的「上一题」永远是第 4 题——
 * 复用同一个会话的话，轮与轮之间会互相污染，追问到底拼了哪一句说不清。
 *
 * 用真实模型，会消耗 DeepSeek 额度（约 120 次调用，几毛钱）：
 *   IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs twenty-rounds-main.js
 */
if (process.env.IA_ALLOW_REAL_API !== '1') {
  console.log('[跳过] twenty-rounds-main.js 会调用真实模型并消耗 API 额度。')
  console.log('       确认要跑：IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs twenty-rounds-main.js')
  process.exit(0)
}

const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const REAL_USERDATA = path.join(app.getPath('appData'), 'interview-assistant-win')
const tmpRoot = path.join(os.tmpdir(), `ia-20r-${Date.now()}`)
const tmpUserData = path.join(tmpRoot, 'userData')
const tmpData = path.join(tmpRoot, 'data')
fs.mkdirSync(tmpUserData, { recursive: true })
fs.mkdirSync(tmpData, { recursive: true })

let settings = {}
try {
  settings = JSON.parse(fs.readFileSync(path.join(REAL_USERDATA, 'settings.json'), 'utf-8'))
} catch (error) {
  console.log('读不到用户设置，改为只用默认值:', error.message)
}
settings.dataDir = tmpData
fs.writeFileSync(path.join(tmpUserData, 'settings.json'), JSON.stringify(settings, null, 2), 'utf-8')
// 必须连 Local State 一起复制：Windows 上 safeStorage 的主密钥存在那里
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

/**
 * 轮数。默认 20；`IA_20R_ROUNDS=1` 可以只跑一轮先验证脚本本身没写错
 * （120 次真实调用不便宜，别拿正式跑当调试）。
 */
const ROUNDS = Number(process.env.IA_20R_ROUNDS) || 20

/**
 * 每轮的问题序列。`expect` 是期望命中的条目 id（null = 期望不命中）。
 * 第 5 题的 expect 依赖第 4 题的问题还在 recentTurns 里。
 */
const STEPS = [
  { q: '请介绍一下你自己。', expect: 'e-intro', why: '标题命中' },
  { q: '你能讲讲 const 是干嘛的吗', expect: 'e-const', why: '停用词清洗' },
  { q: '怎么避免死锁', expect: 'e-deadlock', why: '别名命中' },
  { q: '缓存雪崩怎么解决', expect: 'e-avalanche', why: '反向纯中文兜底' },
  { q: '那它有什么缺点', expect: 'e-avalanche', why: '上下文合并' },
  { q: '你平时有什么爱好？', expect: null, why: '不应命中' }
]

const ENTRIES = [
  {
    id: 'e-intro',
    title: '自我介绍',
    content:
      '您好，我是陈延，26 届本科，能源与动力工程专业。做过两个项目：TideShift 是储能 MILP 调度，' +
      '用一阶 RC 热模型加 SOS2 弦上逼近处理非线性；Trinity 是 LangGraph 多 Agent 加 RAG 评测。' +
      '熟悉 Python、Linux、Simulink，能立即到岗。'
  },
  {
    id: 'e-const',
    title: 'const 关键字的作用',
    content:
      'const 意味着只读。修饰普通变量防止意外修改；修饰全局变量避免被别的函数改掉；' +
      '修饰指针参数表示函数不会改它指向的数据，相当于给调用者一个契约。'
  },
  {
    id: 'e-deadlock',
    title: '死锁的四个必要条件',
    content: '互斥、请求与保持、不可剥夺、循环等待。破坏任意一个就能避免死锁。',
    aliases: ['怎么避免死锁', '死锁怎么解决']
  },
  {
    id: 'e-avalanche',
    title: 'Redis 缓存雪崩',
    content: '大量 key 在同一时刻过期，请求全部打到数据库。解决办法是过期时间加随机值、多级缓存、限流降级。'
  }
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

/** 计字口径与主进程一致：去空白 */
const charCount = (t) => Array.from(String(t || '').replace(/\s/g, '')).length

function readDiag() {
  try {
    return fs.readFileSync(path.join(tmpUserData, 'diag.log'), 'utf-8').split('\n')
  } catch {
    return []
  }
}

/** 取最后一条 `[kb_match]` 与最后一条 `[answer]` */
function lastOf(tag) {
  const hit = readDiag()
    .filter((line) => line.includes(tag))
    .pop()
  return hit || ''
}
const field = (line, key) => (line.match(new RegExp(`${key}=([^\\s]+)`)) || [])[1] || ''

async function run() {
  await app.whenReady()
  await sleep(4000)
  const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
  if (!main) {
    say('主窗口未创建')
    finish()
    return
  }
  const js = (code) => main.webContents.executeJavaScript(code, true)

  const provider = await js(`window.api.settings.get().then((s) => s.apiProvider)`)
  const masked = await js(`window.api.settings.get().then((s) => JSON.stringify(s.apiKeyMasked))`)
  say(`provider=${provider}  掩码=${masked}`)
  say(`隔离目录：${tmpRoot}\n`)

  /* ---------------------------- 建知识库 ---------------------------- */
  const kbId = await js(
    `window.api.kb.create('二十轮测试库', '自动化').then((k) => k.id)`
  )
  for (const entry of ENTRIES) {
    const entryId = await js(
      `window.api.kb.addEntry(${JSON.stringify(kbId)}, { title: ${JSON.stringify(
        entry.title
      )}, content: ${JSON.stringify(entry.content)}, source: 'manual' }).then((e) => e.id)`
    )
    if (entry.aliases) {
      await js(
        `window.api.kb.updateEntry(${JSON.stringify(kbId)}, ${JSON.stringify(
          entryId
        )}, { aliases: ${JSON.stringify(entry.aliases)} }).then(Boolean)`
      )
    }
    // 条目 id 是应用生成的，这里把「期望 id」映射到真实 id
    entry.realId = entryId
  }
  say(`已建库：${ENTRIES.length} 条（其中 1 条配了别名）\n`)

  const rows = []
  /** 日志自相矛盾的次数：`[kb_match]` 说有、`[answer] kb=yes` 说没有（或反之） */
  let inconsistent = 0

  for (let round = 1; round <= ROUNDS; round += 1) {
    const sessionId = await js(
      `window.api.session.create({ title: '第 ${round} 轮', role: '仿真与 AI 应用助理工程师', activeKBIds: [${JSON.stringify(
        kbId
      )}] }).then((s) => s.id)`
    )
    say(`──────── 第 ${round} 轮 ────────`)
    say(pad('问题', 30) + pad('命中', 6) + pad('期望', 6) + pad('字数', 8) + pad('预算', 7) + '耗时')

    for (let i = 0; i < STEPS.length; i += 1) {
      const step = STEPS[i]
      const before = readDiag().filter((l) => l.includes('[kb_match]')).length
      const t0 = Date.now()
      let result
      try {
        result = JSON.parse(
          await js(
            `window.api.ai.ask({ requestId: 'r${round}-${i}', sessionId: ${JSON.stringify(
              sessionId
            )}, question: ${JSON.stringify(step.q)} })
               .then((r) => JSON.stringify({ ok: r.ok, skipped: !!r.skipped, text: r.text ?? '', error: r.error ?? null }))`
          )
        )
      } catch (error) {
        say(pad(step.q, 30) + '调用异常: ' + String(error.message).split('\n')[0])
        continue
      }
      const ms = Date.now() - t0
      const after = readDiag().filter((l) => l.includes('[kb_match]')).length
      const hitLine = after > before ? lastOf('[kb_match]') : ''
      const answerLine = lastOf('[answer]')
      /**
       * 诊断日志里记的是**标题**不是 id（`entry=死锁的四个必要条件`），
       * 所以只能按标题反查。注意不能用 `entry=([^\s]+)` 取字段——
       * 中文标题里有空格，那样只会取到第一个词。
       */
      const hit = hitLine ? ENTRIES.find((e) => hitLine.includes(e.title))?.id || '?' : ''
      /**
       * 交叉校验：`[kb_match]` 与 `[answer] kb=yes` 是同一次命中写出的两行，
       * 应该永远同真同假。只按 `[kb_match]` 判命中，一旦日志行被截断（300KB 上限）
       * 或解析错位就会把「答对了」记成「没命中」，所以两边对一下。
       */
      if (Boolean(hit) !== answerLine.includes('kb=yes')) inconsistent += 1
      const chars = charCount(result?.text || '')
      const max = field(answerLine, 'max')
      const type = field(answerLine, 'type')
      const expectId = step.expect
      const okHit = expectId === null ? !hit : hit === expectId
      const mark = okHit ? '✓' : hit ? '✗' : '·'
      say(
        pad(step.q, 30) +
          pad(mark, 6) +
          pad(expectId ? '命中' : '不命中', 6) +
          pad(chars, 8) +
          pad(max && max !== 'none' ? max : '-', 7) +
          `${ms}ms`
      )
      rows.push({
        round,
        q: step.q,
        why: step.why,
        expect: expectId,
        hit: hit || null,
        okHit,
        chars,
        max: max && max !== 'none' ? Number(max) : null,
        type,
        ms,
        trimmed: field(answerLine, 'trimmed') === 'yes',
        ctx: hitLine.includes('ctx=yes'),
        text: result?.text || '',
        error: result?.error || ''
      })
    }
    say('')
  }

  /* ------------------------------ 汇总 ------------------------------ */
  const total = rows.length
  const failedCalls = rows.filter((r) => r.error).length
  const hitOk = rows.filter((r) => r.okHit).length
  const wrongHit = rows.filter((r) => r.hit && r.expect && r.hit !== r.expect).length
  const falseHit = rows.filter((r) => r.hit && r.expect === null).length
  const over = rows.filter((r) => r.max && r.chars > r.max).length
  const trimmed = rows.filter((r) => r.trimmed).length

  say('════════════════════ 总汇总 ════════════════════')
  say(`轮数            ${ROUNDS}`)
  say(`调用次数        ${total}（失败 ${failedCalls}）`)
  say(`命中判定正确    ${hitOk}/${total}（${Math.round((hitOk / total) * 100)}%）`)
  say(`答错题（误命中） ${wrongHit + falseHit}`)
  say(`字数超标        ${over}（靠硬截断兜底 ${trimmed}）`)
  say(`日志自相矛盾    ${inconsistent}（应为 0，非 0 说明命中判定不可信）`)

  say('\n════════════════════ 分题汇总 ════════════════════')
  say(
    pad('问题', 30) +
      pad('考察点', 18) +
      pad('正确', 8) +
      pad('命中', 8) +
      pad('均字数', 9) +
      pad('截断', 8) +
      '均耗时'
  )
  for (const step of STEPS) {
    const rs = rows.filter((r) => r.q === step.q)
    if (!rs.length) continue
    const ok = rs.filter((r) => r.okHit).length
    const hits = rs.filter((r) => r.hit).length
    const trims = rs.filter((r) => r.trimmed).length
    const avgChars = Math.round(rs.reduce((a, r) => a + r.chars, 0) / rs.length)
    const avgMs = Math.round(rs.reduce((a, r) => a + r.ms, 0) / rs.length)
    say(
      pad(step.q, 30) +
        pad(step.why, 18) +
        pad(`${ok}/${rs.length}`, 8) +
        pad(`${hits}/${rs.length}`, 8) +
        pad(avgChars, 9) +
        pad(`${trims}/${rs.length}`, 8) +
        `${avgMs}ms`
    )
  }

  /* 稳定性：同一个问题 20 轮结果是否一致 */
  say('\n════════════════════ 稳定性 ════════════════════')
  for (const step of STEPS) {
    const rs = rows.filter((r) => r.q === step.q)
    const kinds = new Set(rs.map((r) => r.hit || '·'))
    say(
      pad(step.q, 30) +
        (kinds.size === 1 ? `一致（${[...kinds][0]}）` : `不一致：${[...kinds].join(' / ')}`)
    )
  }

  /* 追问是否真的走了上下文合并 */
  const followRows = rows.filter((r) => r.q === '那它有什么缺点')
  const ctxCount = followRows.filter((r) => r.ctx).length
  say(`\n追问补全触发：${ctxCount}/${followRows.length} 次带 ctx=yes`)

  /* 延迟 */
  const msList = rows.map((r) => r.ms).sort((a, b) => a - b)
  const pct = (p) => msList[Math.min(msList.length - 1, Math.floor(msList.length * p))] || 0
  say(
    `\n延迟：中位数 ${pct(0.5)}ms ｜ P90 ${pct(0.9)}ms ｜ 最快 ${msList[0] || 0}ms ｜ 最慢 ${
      msList[msList.length - 1] || 0
    }ms`
  )

  /* 抽样看一条回答，确认不是空话 */
  const sample = rows.find((r) => r.q === '请介绍一下你自己。' && r.chars > 0)
  if (sample) {
    say('\n════════════════════ 抽样（第 1 题原文） ════════════════════')
    say(sample.text.trim())
  }

  finish()
}

function finish() {
  // 文件名要跟 run.cjs 的约定一致（`<入口名去掉 .js>-report.txt`），
  // 否则启动器跑完会打印「未生成报告」，白跑一轮。
  const reportPath = path.join(__dirname, 'twenty-rounds-main-report.txt')
  fs.writeFileSync(reportPath, lines.join('\n'), 'utf-8')
  say(`\n（报告已写入 _qa/e2e/${path.basename(reportPath)}）`)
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
