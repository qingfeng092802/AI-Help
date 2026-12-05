/**
 * AI 应用开发工程师 · 45 题真实跑测。
 *
 * 与 `interview-run.cjs` 的区别只有两点：
 *   1. 输入来自 `_qa/e2e/ai-app-input.json`（岗位 + JD + **真实简历** + 45 题），不再硬编码；
 *   2. 输出进 `_qa/interview-run/ai-app/`，不覆盖 64 题基线。
 *
 * 为什么必须连 CDP：被测对象是「应用在真实面试现场会给什么答案」——题型判定、字数预算、
 * 知识库检索注入、前缀缓存全在链路里，自己拼 prompt 就把被测对象绕过去了。
 *
 * 每题 `saveTurn: false`：45 题各自独立作答，否则后半程会被前面几十轮历史带偏。
 *
 * 用法：`node _qa/e2e/ai-app-run.cjs <cdpPort> [inputJson] [outDir]`
 *
 * 后两个参数是给定向复测用的（例如只跑被改动波及的 10 题）：不传就是原来的
 * `ai-app-input.json` → `_qa/interview-run/ai-app/`，行为与之前逐字一致。
 */
const fs = require('fs')
const path = require('path')
const { chromium } = require('playwright')

const PORT = process.argv[2] || '9222'
const INPUT_FILE = process.argv[3] ? path.resolve(process.argv[3]) : path.join(__dirname, 'ai-app-input.json')
const OUT_DIR = process.argv[4] ? path.resolve(process.argv[4]) : path.join(__dirname, '..', 'interview-run', 'ai-app')
const INPUT = JSON.parse(fs.readFileSync(INPUT_FILE, 'utf8'))

/** context = 岗位头 + JD + 简历。知识库由应用自己按题检索（settings.kbRetrievalEnabled 必须为 true）。 */
const CONTEXT = [
  `目标岗位：${INPUT.role}`,
  '',
  '岗位描述（JD）：',
  INPUT.jd,
  '',
  '候选人简历：',
  INPUT.resume
].join('\n')

;(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true })
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  let page = null
  for (let i = 0; i < 90 && !page; i++) {
    for (const ctx of browser.contexts()) {
      for (const p of ctx.pages()) if ((p.url() || '').includes('renderer/index.html')) page = p
    }
    if (!page) await new Promise((r) => setTimeout(r, 1000))
  }
  if (!page) throw new Error('没找到主窗口页面')
  page.setDefaultTimeout(180000)

  const sessionId = await page.evaluate(
    async (input) => {
      const s = await window.api.session.create(input)
      return s.id
    },
    { title: `${INPUT.role} · ${INPUT.questions.length} 题实测`, role: INPUT.role, context: CONTEXT, kind: 'mock' }
  )
  console.log('[RUN] session=' + sessionId)
  console.log('[RUN] 共 ' + INPUT.questions.length + ' 题（' + path.basename(INPUT_FILE) + '）')
  console.log('[RUN] context ' + CONTEXT.length + ' 字符')

  const answers = []
  for (const q of INPUT.questions) {
    const started = Date.now()
    let text = ''
    let error = ''
    try {
      const res = await page.evaluate(
        async ({ question, sessionId }) => {
          return await window.api.ai.ask({
            requestId: 'q-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
            sessionId,
            question,
            saveTurn: false,
            skipShortcuts: true
          })
        },
        { question: q.question, sessionId }
      )
      if (res && res.ok) text = res.text || ''
      else error = (res && res.error) || '空返回'
    } catch (e) {
      error = e.message
    }
    const ms = Date.now() - started
    const chars = (text.match(/[\u4e00-\u9fa5]/g) || []).length
    answers.push({ ...q, answer: text, error, ms, chars })
    console.log(`[${q.no}/${INPUT.questions.length}] ${ms}ms ${chars}字 ${q.section} | ${q.question.slice(0, 28)}`)
  }

  fs.writeFileSync(
    path.join(OUT_DIR, 'answers.json'),
    JSON.stringify({ role: INPUT.role, jd: INPUT.jd, sessionId, answers }, null, 2),
    'utf8'
  )
  const failed = answers.filter((a) => a.error)
  console.log(`[RUN] 完成，写入 ${path.join(OUT_DIR, 'answers.json')}`)
  if (failed.length) console.log(`[RUN] 失败 ${failed.length} 题：${failed.map((a) => a.no).join(',')}`)

  // 主动断开 CDP：不 close 的话 playwright 的连接会让事件循环一直活着，
  // 外层驱动脚本会卡在 `node ...` 这一行，永远走不到后面的评分步骤。
  await browser.close().catch(() => {})
  process.exit(0)
})()
