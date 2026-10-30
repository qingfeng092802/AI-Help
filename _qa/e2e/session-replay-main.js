/* eslint-disable */
/**
 * 真实会话回放：把 2026-10-20 16:49 那场「agent开发」的四个问题原样重放一遍。
 *
 * 那场会话暴露了三个问题，这个脚本就是它们的回归用例：
 *
 *   1. 第 1 题「请做一下自我介绍」的答案停在「用 SOS2」——半句落库。
 *      现在应当被 `tidyAnswerTail` 切回最后一个停顿点。
 *   2. 第 3 题「做一下自我介绍」被判成 duplicate，答成「补充一点，Trinity 里……」，
 *      一百字两句，没法当开场白念。现在 intro / project 不降级。
 *   3. 第 4 题「你都做了什么项目？」只给 100 字。现在应当判成 project（1000 字预算）。
 *   4. 第 5 题「还有吗？」判成 confirm（20 字），回答「还有一点。」。
 *      现在应当继承上一题的 project 题型，接着往下讲。
 *
 * 不建知识库、不勾选，纯看「问题 → 题型 → 篇幅 → 收尾」这条链路。
 *
 * 会消耗真实模型额度（4 次调用，几分钱）：
 *   IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs session-replay-main.js
 */
if (process.env.IA_ALLOW_REAL_API !== '1') {
  console.log('[跳过] session-replay-main.js 会调用真实模型并消耗 API 额度。')
  console.log('       确认要跑：IA_ALLOW_REAL_API=1 node _qa/e2e/run.cjs session-replay-main.js')
  process.exit(0)
}

const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const REAL_USERDATA = path.join(app.getPath('appData'), 'interview-assistant-win')
const tmpRoot = path.join(os.tmpdir(), `ia-replay-${Date.now()}`)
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

/** 原会话的问题，顺序不变——重复判定与追问继承都依赖前几轮 */
const STEPS = [
  { q: '你好，请做一下自我介绍。', expectType: 'intro', minChars: 150, why: '开场题，不能是半句' },
  { q: '重新做一下自我介绍。', expectType: 'intro', minChars: 150, why: '重复问不等于只答增量' },
  { q: '做一下自我介绍。', expectType: 'intro', minChars: 150, why: '第三次仍要完整版' },
  { q: '你都做了什么项目？', expectType: 'project', minChars: 400, why: '项目题 1000 字预算' },
  {
    q: '还有吗？',
    expectType: 'project',
    minChars: 200,
    why: '纯追问继承上一题',
    /** 曾经的实际输出：20 字预算下的一句「还有一点。」 */
    forbid: ['还有一点', '还有一些']
  },
  {
    q: '好的，继续',
    expectType: 'project',
    minChars: 200,
    why: '带应答前缀的追问，且上一题本身也是追问',
    /** 曾经被判成 confirm，回答「好的，我们继续。」 */
    forbid: ['好的，我们继续', '好的我们继续']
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
const charCount = (t) => Array.from(String(t || '').replace(/\s/g, '')).length
/** 正常收尾：句末标点，允许再跟一个收尾引号/括号 */
const endsClean = (t) => /[。！？!?…]["'”’』」）)]?$/.test(String(t || '').trim())

function readDiag() {
  try {
    return fs.readFileSync(path.join(tmpUserData, 'diag.log'), 'utf-8').split('\n')
  } catch {
    return []
  }
}
function lastOf(tag) {
  return (
    readDiag()
      .filter((line) => line.includes(tag))
      .pop() || ''
  )
}
const field = (line, key) => (line.match(new RegExp(`${key}=([^\\s]+)`)) || [])[1] || ''

let failures = 0
const check = (name, pass, detail = '') => {
  if (!pass) failures += 1
  say(`  ${pass ? '✓' : '✗'} ${name}${detail ? `  ${detail}` : ''}`)
}

async function run() {
  await app.whenReady()
  await sleep(4000)
  const main = BrowserWindow.getAllWindows().find((w) =>
    w.webContents.getURL().includes('index.html')
  )
  if (!main) {
    say('主窗口未创建')
    finish()
    return
  }
  const js = (code) => main.webContents.executeJavaScript(code, true)

  say(`隔离目录：${tmpRoot}`)
  say(`provider=${await js(`window.api.settings.get().then((s) => s.apiProvider)`)}\n`)

  const sessionId = await js(
    `window.api.session.create({ title: '真实会话回放', role: 'agent开发', activeKBIds: [] }).then((s) => s.id)`
  )

  for (let i = 0; i < STEPS.length; i += 1) {
    const step = STEPS[i]
    const t0 = Date.now()
    let result
    try {
      result = JSON.parse(
        await js(
          `window.api.ai.ask({ requestId: 'rp-${i}', sessionId: ${JSON.stringify(
            sessionId
          )}, question: ${JSON.stringify(step.q)} })
             .then((r) => JSON.stringify({ ok: r.ok, aborted: !!r.aborted, text: r.text ?? '', error: r.error ?? null }))`
        )
      )
    } catch (error) {
      say(`第 ${i + 1} 题调用异常：${String(error.message).split('\n')[0]}`)
      failures += 1
      continue
    }
    const ms = Date.now() - t0
    const answerLine = lastOf('[answer]')
    const tailLine = lastOf('[length_tail]')
    const type = field(answerLine, 'type')
    const text = result?.text || ''
    const chars = charCount(text)

    say(`第 ${i + 1} 题「${step.q}」`)
    say(
      `  题型=${type || '?'}  字数=${chars}  耗时=${ms}ms  预算=${field(answerLine, 'max') || '-'}` +
        `  截断=${field(answerLine, 'trimmed') === 'yes' ? 'yes' : 'no'}` +
        `  收尾整理=${tailLine && tailLine.includes(`type=${type}`) ? 'yes' : 'no'}`
    )
    check(`题型应为 ${step.expectType}`, type === step.expectType, `实际=${type || '?'}`)
    check(`字数不少于 ${step.minChars}`, chars >= step.minChars, `实际=${chars}`)
    check('结尾是完整句子', endsClean(text), `尾部=${JSON.stringify(text.slice(-12))}`)
    check('没有报错', !result?.error, result?.error || '')
    if (step.forbid) {
      const bad = step.forbid.find((word) => text.trim().startsWith(word))
      check(`不许用「${step.forbid.join('/')}」开头`, !bad, bad ? `实际开头=${text.slice(0, 12)}` : '')
    }
    say(`  答案开头：${text.slice(0, 40)}`)
    say(`  答案结尾：${text.slice(-30)}\n`)

    await sleep(300)
  }

  /* ---------------------------- 会话落库 ---------------------------- */
  /** 没有 `session.get`，用 list 找 —— 顺带验证列表接口也拿得到这些轮次 */
  const turnsJson = await js(
    `window.api.session.list().then((all) => JSON.stringify(all.find((s) => s.id === ${JSON.stringify(
      sessionId
    )})?.turns ?? []))`
  )
  const turns = JSON.parse(turnsJson || '[]')
  say(`落库轮数：${turns.length}/${STEPS.length}`)
  check('全部落库', turns.length === STEPS.length)
  check(
    '落库答案无半句',
    turns.length === STEPS.length &&
      turns.every((t) => /[。！？!?…]$/.test(String(t.answer).trim())),
    turns.map((t) => String(t.answer).slice(-6)).join(' | ')
  )
  finish()
}

function finish() {
  say('')
  say(failures === 0 ? '全部通过' : `失败 ${failures} 项`)
  const reportPath = path.join(__dirname, 'session-replay-main-report.txt')
  fs.writeFileSync(reportPath, lines.join('\n'), 'utf-8')
  say(`（报告已写入 _qa/e2e/${path.basename(reportPath)}）`)
  try {
    app.quit()
    setTimeout(() => process.exit(failures === 0 ? 0 : 1), 5000)
  } catch {
    process.exit(failures === 0 ? 0 : 1)
  }
}

app.whenReady().then(() =>
  run().catch((error) => {
    say(`脚本异常：${error?.stack || error}`)
    failures += 1
    finish()
  })
)
