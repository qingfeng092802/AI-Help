/**
 * 在**真实运行中的应用**里跑一次「截图问答」，确认新网关（SCNet）真的能吃图。
 *
 * 和 `_qa/e2e/resume-analysis-main.js` 的区别：那个是自起一个隔离 userData 的 Electron；
 * 这个连的是用户正开着的那个实例（CDP），所以验证的是真配置、真会话、真提示板链路。
 *
 * 用法：node _qa/e2e/vision-probe.cjs <cdpHttpPort> <imagePath>
 */
const fs = require('fs')
const path = require('path')
const { chromium } = require('playwright')

const PORT = process.argv[2] || '52742'
const IMAGE = process.argv[3] || path.join(__dirname, 'fixtures', 'qa-question.png')
const QUESTION = process.argv[4] || '这是面试官共享屏幕上的一道题，请按题面要求作答。'

const b64 = fs.readFileSync(IMAGE).toString('base64')
const dataUrl = `data:image/png;base64,${b64}`

;(async () => {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const contexts = browser.contexts()
  let page = null
  for (const ctx of contexts) {
    for (const p of ctx.pages()) {
      const url = p.url() || ''
      if (url.includes('out/renderer/index.html') || url.includes('renderer/index.html')) page = p
    }
  }
  if (!page) {
    console.log('找不到主窗口页面，现有页面：')
    for (const ctx of contexts) for (const p of ctx.pages()) console.log('  ' + p.url())
    await browser.close()
    process.exit(1)
  }
  console.log('[PROBE] 页面 ' + page.url())
  page.setDefaultTimeout(180000)

  // ① 先确认这个实例真的读到了新配置（不是内存里还留着旧地址）
  const config = await page.evaluate(async () => {
    const s = await window.api.settings.get()
    return { provider: s.apiProvider, apiURLs: s.apiURLs, apiModels: s.apiModels }
  })
  console.log('[PROBE] provider=' + config.provider + ' base=' + JSON.stringify(config.apiURLs) + ' model=' + JSON.stringify(config.apiModels))

  // ② 跑一次截图问答
  const result = await page.evaluate(
    async ({ imageDataUrl, questionText }) => {
      const list = await window.api.session.list()
      let session = (list || []).find((s) => !s.endedAt)
      let created = false
      if (!session) {
        session = await window.api.session.create({ title: 'vision probe', kind: 'mock' })
        created = true
      }
      const requestId = 'vision-' + Date.now()
      const started = Date.now()
      const res = await window.api.ai.askScreenshot({
        requestId,
        sessionId: session.id,
        imageDataUrl,
        question: questionText
      })
      return { sessionId: session.id, created, ms: Date.now() - started, res }
    },
    { imageDataUrl: dataUrl, questionText: QUESTION }
  )

  console.log('[PROBE] session=' + result.sessionId + ' created=' + result.created + ' 耗时=' + result.ms + 'ms')
  const res = result.res || {}
  console.log('[PROBE] 返回键：' + Object.keys(res).join(', '))
  const text = res.text || res.answer || res.content || ''
  console.log('[PROBE] 正文长度=' + String(text).length)
  console.log('========== 回答正文 ==========')
  console.log(String(text))
  console.log('=============================')

  await browser.close()
})().catch((error) => {
  console.error('[PROBE] 失败：' + (error && error.stack ? error.stack : error))
  process.exit(1)
})