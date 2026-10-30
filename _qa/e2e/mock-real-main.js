/* eslint-disable */
/**
 * 模拟面试：真实模型体检（会消耗 API 额度，默认跳过）。
 *
 * 本地 stub 能证明「管道通了」，但证明不了两件只有真模型才会暴露的事：
 *   1. 出题/评分/总评**到底会不会返回可解析的 JSON**（脏 JSON 的容错是照着
 *      真实返回写的，但换模型/换版本就可能变）；
 *   2. 分数**是否落在合理区间**——一份明显敷衍的答案拿到 90 分，说明 rubric 没起作用。
 *
 * 复制真实的 settings + secrets + Local State 到临时目录，dataDir 也复制一份，
 * 所以**不会往用户真实历史里写任何东西**。
 *
 *   IA_ALLOW_REAL_API=1 IA_E2E_TIMEOUT=600000 node _qa/e2e/run.cjs mock-real-main.js
 */
if (process.env.IA_ALLOW_REAL_API !== '1') {
  console.log('[跳过] mock-real-main.js 会调用真实模型并消耗 API 额度。')
  process.exit(0)
}

const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const REAL_USERDATA = path.join(app.getPath('appData'), 'interview-assistant-win')
const tmpRoot = path.join(os.tmpdir(), `ia-mock-real-${Date.now()}`)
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

const lines = []
const say = (s) => {
  lines.push(s)
  console.log(s)
}
const results = []
const check = (name, pass, detail = '') => {
  results.push({ name, pass, detail })
  say(`${pass ? '  PASS' : '  FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 故意写成「能听出在说什么，但完全没有细节」的样子——这正是最该被扣分的答案 */
const WEAK_ANSWER = '我做过一些项目，主要就是写代码，然后跟同事一起把功能做出来，感觉还行吧。'

/** 相对合格：有工具、有数字、有决策 */
const GOOD_ANSWER =
  '我在上一家公司做订单系统，负责下单链路的性能优化。当时平均响应 1.2 秒，' +
  '排查下来 70% 的时间耗在库存校验的三次串行 RPC 上。我把三次合并成一次批量接口，' +
  '再加了一层本地缓存，响应降到 400 毫秒，大促当天的超时率从 3% 降到 0.2%。'

async function run() {
  await app.whenReady()
  await sleep(4500)

  const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
  if (!main) {
    say('主窗口未创建')
    finish()
    return
  }
  const js = (code) => main.webContents.executeJavaScript(code, true)
  const call = async (expr) => {
    const out = await js(
      `(${expr}).then((r) => JSON.stringify({ value: r }))` +
        `.catch((e) => JSON.stringify({ error: String((e && e.message) || e) }))`
    )
    return JSON.parse(out)
  }

  /* ---------- 1. 出题 ---------- */
  say('\n---- 1. 真实出题 ----')
  const started = await call(
    `window.api.mock.start({
      role: '高级后端工程师',
      context: '岗位描述（JD）：\\n负责高并发交易系统的稳定性建设，要求熟悉 Redis、MySQL、消息队列。',
      count: 5,
      difficulty: 'normal'
    })`
  )
  if (started.error) {
    say('出题失败: ' + started.error)
    finish()
    return
  }
  const session = started.value
  check('出题成功（JSON 可解析）', !!session?.id)
  check('拿到 5 道题', session?.turns?.length === 5, `count=${session?.turns?.length}`)
  check(
    '题目长度都像人话（≤40 字）',
    (session?.turns || []).every((t) => t.question.length <= 40),
    Math.max(...(session?.turns || []).map((t) => t.question.length)).toString()
  )
  check(
    '第一题是暖场题',
    /自我介绍|介绍|项目|经历/.test(session?.turns?.[0]?.question || ''),
    session?.turns?.[0]?.question
  )
  check(
    '没有重复题',
    new Set((session?.turns || []).map((t) => t.question)).size === session?.turns?.length
  )
  for (const [index, turn] of (session?.turns || []).entries()) {
    say(`     ${index + 1}. [${turn.category}] ${turn.question}`)
  }

  /* ---------- 2. 弱答案要低分 ---------- */
  /**
   * 把前两题改成**固定题目**再评分。
   *
   * 出题是随机的：某一轮 Q2 是「Redis 在交易系统里承担什么角色」，
   * 而这里的「好答案」讲的是库存链路优化——它确实答偏了，58 分是对的。
   * 那样测出来的低分是「答偏」，不是「评分偏严」，会把人带偏去改提示词。
   * 出题质量本身在上面第 1 段已经单独断言过了。
   */
  await call(
    `window.api.session.updateTurn(${JSON.stringify(session.id)}, ${JSON.stringify(session.turns[0].id)},
      { question: '请先做一个自我介绍。' })`
  )
  await call(
    `window.api.session.updateTurn(${JSON.stringify(session.id)}, ${JSON.stringify(session.turns[1].id)},
      { question: '介绍一下你最近负责的一个项目：你具体做了什么，结果如何？' })`
  )

  say('\n---- 2. 弱答案应拿低分 ----')
  const weak = await call(
    `window.api.mock.evaluate({
      sessionId: ${JSON.stringify(session.id)},
      turnId: ${JSON.stringify(session.turns[0].id)},
      answer: ${JSON.stringify(WEAK_ANSWER)}
    })`
  )
  if (!weak.value?.ok) {
    say('评分失败: ' + (weak.value?.error || weak.error))
  } else {
    const ev = weak.value.evaluation
    check('评分 JSON 可解析', typeof ev?.score === 'number', String(ev?.score))
    check('弱答案拿不到高分（≤ 65）', ev.score <= 65, `${ev.score} 分`)
    check('弱答案有分项', !!ev.dimensions, ev.dimensions ? JSON.stringify(ev.dimensions) : 'null')
    check('点评不是空话（≥ 40 字）', (ev.feedback || '').length >= 40, `${(ev.feedback || '').length} 字`)
    check(
      '点评点名了具体问题（不是「建议多练习」）',
      !/建议多练习|多加练习|继续努力/.test(ev.feedback || ''),
      (ev.feedback || '').slice(0, 50)
    )
    check('给了示范答案（≥ 200 字）', (ev.suggestedAnswer || '').length >= 200, `${(ev.suggestedAnswer || '').length} 字`)
    say(`     分数=${ev.score} 分项=${JSON.stringify(ev.dimensions)}`)
    say(`     点评：${(ev.feedback || '').slice(0, 90)}…`)
  }

  /* ---------- 3. 好答案要高一些 ---------- */
  say('\n---- 3. 好答案应明显高于弱答案 ----')
  const good = await call(
    `window.api.mock.evaluate({
      sessionId: ${JSON.stringify(session.id)},
      turnId: ${JSON.stringify(session.turns[1].id)},
      answer: ${JSON.stringify(GOOD_ANSWER)}
    })`
  )
  if (!good.value?.ok) {
    say('评分失败: ' + (good.value?.error || good.error))
  } else {
    const ev = good.value.evaluation
    const weakScore = weak.value?.evaluation?.score ?? 0
    check('好答案分数更高', ev.score > weakScore, `${weakScore} → ${ev.score}`)
    check('好答案 ≥ 70', ev.score >= 70, `${ev.score} 分`)
    check(
      '好答案的「具体可信」高于弱答案',
      (ev.dimensions?.specificity ?? 0) > (weak.value?.evaluation?.dimensions?.specificity ?? 0),
      `${weak.value?.evaluation?.dimensions?.specificity} → ${ev.dimensions?.specificity}`
    )
    say(`     分数=${ev.score} 分项=${JSON.stringify(ev.dimensions)}`)
  }

  /* ---------- 4. 总评 ---------- */
  say('\n---- 4. 真实总评 ----')
  const summary = await call(`window.api.mock.summary(${JSON.stringify(session.id)})`)
  if (!summary.value?.ok) {
    say('总评失败: ' + (summary.value?.error || summary.error))
  } else {
    const s = summary.value.summary
    check('总评没有降级（JSON 可解析）', summary.value.degraded === false)
    check('总评分数在 0–100', s.overallScore >= 0 && s.overallScore <= 100, String(s.overallScore))
    check('总评文字 ≥ 100 字', (s.summary || '').length >= 100, `${(s.summary || '').length} 字`)
    check('强项 2–4 条', s.strengths.length >= 1 && s.strengths.length <= 4, String(s.strengths.length))
    check(
      '待改进 2–4 条',
      s.improvements.length >= 1 && s.improvements.length <= 4,
      String(s.improvements.length)
    )
    say(`     总分=${s.overallScore}`)
    say(`     总评：${(s.summary || '').slice(0, 100)}…`)
    for (const item of s.strengths) say(`     + ${item}`)
    for (const item of s.improvements) say(`     - ${item}`)
  }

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
  try {
    fs.writeFileSync(path.join(__dirname, 'mock-real-main-report.txt'), lines.join('\n'), 'utf-8')
  } catch {}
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
