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
 * 用法：node _qa/e2e/ai-app-run.cjs <cdpPort>
 */
const fs = require('fs')
const path = require('path')
const { chromium } = require('playwright')

const PORT = process.argv[2] || '9222'
const OUT_DIR = path.join(__dirname, '..', 'interview-run', 'ai-app')
const INPUT = JSON.parse(fs.readFileSync(path.join(__dirname, 'ai-app-input.json'), 'utf8'))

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
  for (const ctx of browser.contexts()) {
    for (const p of ctx.pages()) if ((p.url() || '').includes('renderer/index.html')) page = p
  }
  if (!page) throw new Error('没找到主窗口页面')
  page.setDefaultTimeout(180000)

  const sessionId = await page.evaluate(
    async (input) => {
      const s = await window.api.session.create(input)
      return s.id
    },
    { title: `${INPUT.role} · 45 题实测`, role: INPUT.role, context: CONTEXT, kind: 'mock' }
  )
  console.log('[RUN] session=' + sessionId)
  console.log('[RUN] 共 ' + INPUT.questions.length + ' 题')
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
            saveTurn: false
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
})()