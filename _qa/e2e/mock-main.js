/* eslint-disable */
/**
 * 模拟面试与打分的端到端流程。
 *
 * 手法与 `filler-guard-main.js` 一致：harness 就是主进程，通过
 * `webContents.executeJavaScript` 调 `window.api.mock.*` —— 也就是界面真正走的那条路。
 * 模型侧用本地 stub 按提示词内容分流（出题 / 评分 / 总评），顺便验证
 * 「三个场景用的确实是三套提示词」，而不是同一个提示词套了三种参数。
 *
 * 重点覆盖两类「失败也要正确」的路径：
 *   1. 出题失败 → 必须**一条会话都不留**（否则用户会看到一条 0 道题的模拟面试）
 *   2. 评分失败 → 用户的答案必须**还在**（否则敲的几百字白写）
 *
 * 另外验证脏 JSON 的真实形态：stub 故意返回「围栏 + 前后夹说明文字」，
 * 这正是真实模型最常给的形状。
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const http = require('http')
const { app, BrowserWindow } = require('electron')

const tmpRoot = path.join(os.tmpdir(), `ia-mock-${Date.now()}`)
const u = path.join(tmpRoot, 'u')
const d = path.join(tmpRoot, 'd')
fs.mkdirSync(u, { recursive: true })
fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(path.join(u, 'settings.json'), JSON.stringify({ dataDir: d }), 'utf-8')
app.setPath('userData', u)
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

/* ------------------------------ stub 模型 ------------------------------ */

/** 真实模型最常给的形状：围栏 + 前后说明文字 */
const QUESTIONS_TEXT =
  '好的，我按你的背景出了 5 道题：\n```json\n' +
  JSON.stringify(
    {
      questions: [
        { category: '自我介绍', question: '请先做一个自我介绍' },
        { category: '项目深挖', question: '订单系统里最难的地方是什么' },
        { category: '技术原理', question: 'Redis 缓存雪崩怎么防' },
        { category: '场景设计', question: '如果流量涨十倍你会先改哪里' },
        { category: '行为面试', question: '讲一次你和同事意见不一致' }
      ]
    },
    null,
    2
  ) +
  '\n```\n希望有帮助。'

/** 故意把 content 写成 30（超 25）验证夹取，总分应等于四项之和 85 */
const EVALUATION_TEXT = JSON.stringify({
  score: 200,
  dimensions: { content: 30, structure: 20, specificity: 18, fit: 22 },
  feedback: '第二段只有结论没有依据，缺一个量化结果。',
  suggestedAnswer: '我有五年后端经验，最近一年负责订单系统，把下单链路从 1.2 秒压到 400 毫秒。'
})

const SUMMARY_TEXT = JSON.stringify({
  overallScore: 85,
  summary: '整体能答到点上，但结构偏散，最该改的是先给结论。',
  strengths: ['项目题把指标说清楚了'],
  improvements: ['第二题压到 90 秒内']
})

let mode = 'ok'
const bodies = []

function startStub() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        let body = null
        try {
          body = JSON.parse(raw)
        } catch {
          body = null
        }
        bodies.push(body)

        const system = Array.isArray(body?.messages)
          ? String(body.messages.find((m) => m.role === 'system')?.content ?? '')
          : ''

        let text
        if (mode === 'bad') {
          text = '抱歉，我无法完成这个请求。'
        } else if (system.includes('running a mock interview')) {
          text = QUESTIONS_TEXT
        } else if (system.includes('scoring one answer')) {
          text = EVALUATION_TEXT
        } else if (system.includes('writing the debrief')) {
          text = SUMMARY_TEXT
        } else {
          text = 'UNEXPECTED PROMPT'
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

function lastBody() {
  return bodies[bodies.length - 1]
}

function lastUserText() {
  const b = lastBody()
  if (!Array.isArray(b?.messages)) return ''
  const last = [...b.messages].reverse().find((m) => m.role === 'user')
  return typeof last?.content === 'string' ? last.content : ''
}

function lastSystemText() {
  const b = lastBody()
  if (!Array.isArray(b?.messages)) return ''
  const system = b.messages.find((m) => m.role === 'system')
  return typeof system?.content === 'string' ? system.content : ''
}

/* ------------------------------ 主流程 ------------------------------ */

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

  /** 调一个返回 Promise 的表达式，统一转成 { value } / { error } */
  const call = async (expr) => {
    const out = await js(
      `(${expr}).then((r) => JSON.stringify({ value: r }))` +
        `.catch((e) => JSON.stringify({ error: String((e && e.message) || e) }))`
    )
    return JSON.parse(out)
  }

  const listSessions = async () => {
    const out = await js(`window.api.session.list().then((r) => JSON.stringify(r))`)
    return JSON.parse(out)
  }

  const stub = await startStub()
  const url = `http://127.0.0.1:${stub.address().port}`
  await js(`window.api.settings.setApiKey('deepseek', 'k')`)
  await js(
    `window.api.settings.patch({ apiProvider: 'deepseek', apiURLs: { deepseek: ${JSON.stringify(url)} } })`
  )

  /* ---------- 1. 出题：脏 JSON 也要能读出来 ---------- */
  say('\n---- 1. 出题 ----')
  mode = 'ok'
  bodies.length = 0
  const started = await call(
    `window.api.mock.start({
      role: '高级后端工程师',
      context: '岗位描述（JD）：\\n负责订单系统的稳定性建设',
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
  check('出题成功返回会话', !!session?.id)
  check('会话类型是 mock', session?.kind === 'mock', session?.kind)
  check('标题含「模拟面试」', String(session?.title || '').includes('模拟面试'), session?.title)
  check('题目数符合要求', session?.turns?.length === 5, `count=${session?.turns?.length}`)
  check(
    '所有题目初始为未作答',
    (session?.turns || []).every((turn) => turn.answer === ''),
    (session?.turns || []).map((t) => t.answer).join('|')
  )
  check(
    '分类标签被写入',
    (session?.turns || []).every((turn) => !!turn.category),
    (session?.turns || []).map((t) => t.category).join('|')
  )
  check(
    '围栏与说明文字没有漏进题目',
    (session?.turns || []).every(
      (turn) => !turn.question.includes('```') && !turn.question.includes('希望有帮助')
    ),
    session?.turns?.[0]?.question
  )
  check(
    '题目按顺序排列（第一题是自我介绍）',
    session?.turns?.[0]?.category === '自我介绍',
    session?.turns?.[0]?.question
  )

  const questionSystem = lastSystemText()
  const questionUser = lastUserText()
  check(
    '出题用的是出题提示词',
    questionSystem.includes('running a mock interview'),
    questionSystem.slice(0, 60)
  )
  check('出题提示词带难度说明', questionSystem.includes('Difficulty:'), '')
  check('出题素材含目标岗位', questionUser.includes('高级后端工程师'))
  check('出题素材含 JD', questionUser.includes('订单系统的稳定性建设'))

  /* ---------- 2. 出题失败不留半截会话 ---------- */
  say('\n---- 2. 出题失败：不能留下空会话 ----')
  const before = (await listSessions()).length
  const noRole = await call(`window.api.mock.start({ role: '   ' })`)
  check('没填岗位直接报错', !!noRole.error, noRole.error)
  check('没填岗位不发请求', bodies.length === 1, `请求数=${bodies.length}`)

  mode = 'bad'
  const badStart = await call(`window.api.mock.start({ role: '前端工程师', count: 3 })`)
  check('模型返回垃圾时报错', !!badStart.error, String(badStart.error).slice(0, 80))
  const after = await listSessions()
  check('失败后没有多出会话', after.length === before, `${before} -> ${after.length}`)
  check(
    '失败后没有留下「0 道题」的模拟面试',
    after.every((item) => item.kind !== 'mock' || item.turns.length > 0),
    after.map((item) => `${item.kind}:${item.turns.length}`).join(' ')
  )

  /* ---------- 3. 评分 ---------- */
  say('\n---- 3. 评分 ----')
  mode = 'ok'
  const firstTurn = session.turns[0]
  const answer =
    '我有五年后端经验，最近一年在做订单系统。主要负责下单链路的性能优化，' +
    '把平均响应从 1.2 秒降到 400 毫秒左右。'
  bodies.length = 0
  const evaluated = await call(
    `window.api.mock.evaluate({
      sessionId: ${JSON.stringify(session.id)},
      turnId: ${JSON.stringify(firstTurn.id)},
      answer: ${JSON.stringify(answer)}
    })`
  )
  check('评分返回 ok', evaluated.value?.ok === true, JSON.stringify(evaluated.error || ''))
  check(
    '总分取四维之和（30 被夹到 25 → 85）',
    evaluated.value?.evaluation?.score === 85,
    String(evaluated.value?.evaluation?.score)
  )
  check(
    '越界的分项被夹到 25',
    evaluated.value?.evaluation?.dimensions?.content === 25,
    String(evaluated.value?.evaluation?.dimensions?.content)
  )
  check('点评被读出来', String(evaluated.value?.evaluation?.feedback || '').includes('量化'))
  check(
    '示范答案被读出来',
    String(evaluated.value?.evaluation?.suggestedAnswer || '').includes('五年后端')
  )

  const evalSystem = lastSystemText()
  const evalUser = lastUserText()
  check('评分用的是评分提示词', evalSystem.includes('scoring one answer'))
  check('评分提示词含四维定义', evalSystem.includes('specificity（具体可信）'))
  check('评分提示词含五档锚点', evalSystem.includes('90–100'))
  check('评分素材带上了问题', evalUser.includes('自我介绍'), evalUser.slice(0, 80))
  check('评分素材带上了用户答案', evalUser.includes('1.2 秒'))

  let stored = (await listSessions()).find((item) => item.id === session.id)
  check('答案落库', stored?.turns?.[0]?.answer === answer)
  check('分数落库', stored?.turns?.[0]?.score === 85, String(stored?.turns?.[0]?.score))
  check('点评落库', String(stored?.turns?.[0]?.feedback || '').includes('量化'))
  check('四维分项落库', stored?.turns?.[0]?.dimensions?.content === 25)

  /* ---------- 4. 评分失败不丢答案 ---------- */
  say('\n---- 4. 评分失败：答案必须还在 ----')
  mode = 'bad'
  const secondTurn = session.turns[1]
  const secondAnswer = '最难的是线上数据和训练集分布对不上，我们加了一层特征校验。'
  const failedEval = await call(
    `window.api.mock.evaluate({
      sessionId: ${JSON.stringify(session.id)},
      turnId: ${JSON.stringify(secondTurn.id)},
      answer: ${JSON.stringify(secondAnswer)}
    })`
  )
  check('评分失败返回 ok=false', failedEval.value?.ok === false)
  check('评分失败时标记答案已保存', failedEval.value?.savedAnswer === true)
  check('评分失败给出可读原因', !!failedEval.value?.error, String(failedEval.value?.error).slice(0, 60))

  stored = (await listSessions()).find((item) => item.id === session.id)
  check('评分失败但答案还在', stored?.turns?.[1]?.answer === secondAnswer)
  check(
    '评分失败时分数归零（不显示旧分）',
    stored?.turns?.[1]?.score === 0,
    String(stored?.turns?.[1]?.score)
  )

  /* ---------- 5. 空答案与重评 ---------- */
  say('\n---- 5. 空答案与重评 ----')
  mode = 'ok'
  bodies.length = 0
  const emptyAnswer = await call(
    `window.api.mock.evaluate({
      sessionId: ${JSON.stringify(session.id)},
      turnId: ${JSON.stringify(secondTurn.id)},
      answer: '   '
    })`
  )
  check('空答案被拒绝', !!emptyAnswer.error, emptyAnswer.error)
  check('空答案不发请求', bodies.length === 0, `请求数=${bodies.length}`)

  const regrade = await call(
    `window.api.mock.evaluate({
      sessionId: ${JSON.stringify(session.id)},
      turnId: ${JSON.stringify(secondTurn.id)},
      answer: ${JSON.stringify(secondAnswer)}
    })`
  )
  check('评分失败后可以原地重评', regrade.value?.ok === true, JSON.stringify(regrade.value?.error || ''))
  stored = (await listSessions()).find((item) => item.id === session.id)
  check('重评后分数写回来了', stored?.turns?.[1]?.score === 85, String(stored?.turns?.[1]?.score))

  /* ---------- 6. 同时只允许一场模拟面试 ---------- */
  say('\n---- 6. 同一时间只允许一场 ----')
  const second = await call(
    `window.api.mock.start({ role: '前端工程师', count: 3, difficulty: 'easy' })`
  )
  check('可以再开一场', !!second.value?.id, JSON.stringify(second.error || ''))
  const allSessions = await listSessions()
  const openMock = allSessions.filter((item) => item.kind === 'mock' && !item.endedAt)
  check('未结束的模拟面试只有一场', openMock.length === 1, `count=${openMock.length}`)
  check('新开的那场是活跃的', openMock[0]?.id === second.value?.id)
  const firstClosed = allSessions.find((item) => item.id === session.id)
  check('上一场被自动结束', !!firstClosed?.endedAt)

  /* ---------- 7. 总评 ---------- */
  say('\n---- 7. 总评 ----')
  mode = 'ok'
  const target = second.value
  for (const turn of target.turns) {
    await call(
      `window.api.mock.evaluate({
        sessionId: ${JSON.stringify(target.id)},
        turnId: ${JSON.stringify(turn.id)},
        answer: '这是我的回答，讲了具体做法和结果。'
      })`
    )
  }
  bodies.length = 0
  const summaryResult = await call(`window.api.mock.summary(${JSON.stringify(target.id)})`)
  check('总评返回 ok', summaryResult.value?.ok === true, JSON.stringify(summaryResult.error || ''))
  check('总评没有降级', summaryResult.value?.degraded === false)
  check('总评分数', summaryResult.value?.summary?.overallScore === 85, String(summaryResult.value?.summary?.overallScore))
  check(
    '总评文字',
    String(summaryResult.value?.summary?.summary || '').includes('结构偏散')
  )
  check('强项读出来', summaryResult.value?.summary?.strengths?.[0] === '项目题把指标说清楚了')
  check('待改进读出来', summaryResult.value?.summary?.improvements?.[0] === '第二题压到 90 秒内')

  const summarySystem = lastSystemText()
  check('总评用的是总评提示词', summarySystem.includes('writing the debrief'))

  stored = (await listSessions()).find((item) => item.id === target.id)
  check('总分落库', stored?.overallScore === 85, String(stored?.overallScore))
  check('总评文字落库', String(stored?.summaryFeedback || '').includes('结构偏散'))
  check('强项落库', String(stored?.strengthsText || '').includes('指标'))
  check('待改进落库', String(stored?.improvementsText || '').includes('90 秒'))
  check('总评后会话被结束', !!stored?.endedAt)
  check(
    '结束后不再有进行中的模拟面试',
    (await listSessions()).filter((item) => item.kind === 'mock' && !item.endedAt).length === 0
  )

  /* ---------- 8. 总评降级：模型挂了也要收尾 ---------- */
  say('\n---- 8. 总评降级 ----')
  const third = await call(`window.api.mock.start({ role: '数据工程师', count: 3 })`)
  const thirdSession = third.value
  await call(
    `window.api.mock.evaluate({
      sessionId: ${JSON.stringify(thirdSession.id)},
      turnId: ${JSON.stringify(thirdSession.turns[0].id)},
      answer: '我做过实时数仓，用 Flink 把延迟压到秒级。'
    })`
  )
  mode = 'bad'
  const degraded = await call(`window.api.mock.summary(${JSON.stringify(thirdSession.id)})`)
  check('总评失败仍返回 ok', degraded.value?.ok === true, JSON.stringify(degraded.error || ''))
  check('总评失败标记为降级', degraded.value?.degraded === true)
  stored = (await listSessions()).find((item) => item.id === thirdSession.id)
  check(
    '降级时用逐题平均分兜底',
    stored?.overallScore === 85,
    String(stored?.overallScore)
  )
  check('降级时仍然结束会话', !!stored?.endedAt)

  /* ---------- 9. 空会话不能生成总评 ---------- */
  say('\n---- 9. 一题没答不能出总评 ----')
  mode = 'ok'
  const empty = await call(`window.api.mock.start({ role: '测试工程师', count: 3 })`)
  const emptySummary = await call(`window.api.mock.summary(${JSON.stringify(empty.value.id)})`)
  check('一题没答时拒绝生成总评', !!emptySummary.error, emptySummary.error)
  check(
    '被拒绝后会话仍可继续（没被结束）',
    !(await listSessions()).find((item) => item.id === empty.value.id)?.endedAt
  )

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
  try {
    fs.writeFileSync(path.join(__dirname, 'mock-main-report.txt'), lines.join('\n'), 'utf-8')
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
