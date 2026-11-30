/**
 * 在运行中的应用里点开「设置」，截一张 API 配置区的图（证明新网关已生效）。
 * 用法：node _qa/e2e/shot-settings.cjs <cdpHttpPort>
 */
const path = require('path')
const { chromium } = require('playwright')

const PORT = process.argv[2] || '52742'

;(async () => {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  let page = null
  for (const ctx of browser.contexts()) {
    for (const p of ctx.pages()) {
      if ((p.url() || '').includes('renderer/index.html')) page = p
    }
  }
  if (!page) throw new Error('没找到主窗口页面')
  page.setDefaultTimeout(30000)

  await page.click('[data-testid="nav-settings"]')
  await page.waitForTimeout(900)

  const info = await page.evaluate(() => {
    const root = document.querySelector('[data-testid="page-root"]')
    return {
      page: root?.getAttribute('data-page') ?? null,
      scrollHeight: root?.scrollHeight ?? 0,
      clientHeight: root?.clientHeight ?? 0,
      text: (root?.innerText ?? '').slice(0, 1400)
    }
  })
  console.log('[SHOT] page=' + info.page + ' scrollHeight=' + info.scrollHeight + ' clientHeight=' + info.clientHeight)
  console.log('-------- 页面可见文本（前 1400 字） --------')
  console.log(info.text)

  const out = path.join(__dirname, 'shots', 'ui-settings-live.png')
  await page.screenshot({ path: out })
  console.log('[SHOT] saved ' + out)

  // 把 API 配置那一段滚到视口中部再截一张，方便看地址与模型
  await page.evaluate(() => {
    const root = document.querySelector('[data-testid="page-root"]')
    const input = Array.from(root.querySelectorAll('input')).find((el) =>
      /api\.|http/i.test(el.value || '')
    )
    if (input) input.scrollIntoView({ block: 'center' })
  })
  await page.waitForTimeout(600)
  const out2 = path.join(__dirname, 'shots', 'ui-settings-live-api.png')
  await page.screenshot({ path: out2 })
  console.log('[SHOT] saved ' + out2)

  await browser.close()
})().catch((error) => {
  console.error('[SHOT] 失败：' + (error && error.stack ? error.stack : error))
  process.exit(1)
})