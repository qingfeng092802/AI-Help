import { test } from '@playwright/test'
import { startStubAI, type StubServer } from './helpers/stub-ai-server'
import { launchApp, type LaunchedApp } from './helpers/harness'

/**
 * 设置页 / 提示板页的视觉度量与分段截图。
 *
 * 不是断言式回归（没有 golden image），而是**每次跑都留下证据**：
 *  - 分段截图落 `_qa/e2e/shots/`（gitignored，每次重生成）；
 *  - computed style 度量打进日志（页高、h1 字号、分组名颜色、横向溢出）。
 *
 * 这样改样式之后能立刻看出「页变高了多少」「字缩了还是大了」「有没有横向滚动」，
 * 而不必靠肉眼比对旧图。
 *
 * `main` 是 `overflow-y-auto` 的滚动容器，Playwright 对这类元素截图只给可见框，
 * 所以长页要按滚动位置分段截，拼接起来才是完整的一页。
 */
let stub: StubServer
let app: LaunchedApp

test.beforeAll(async () => {
  stub = await startStubAI()
})

test.afterAll(async () => {
  await stub.close()
})

test('视觉度量：设置页 / 提示板页', async () => {
  app = await launchApp({ apiUrl: stub.url })
  const { main } = app
  const root = main.locator('[data-testid="page-root"]')

  await main.locator('[data-testid="nav-settings"]').click()
  await expectPage(main, 'settings')
  await main.waitForTimeout(600)
  await shoot(main, root, '_qa/e2e/shots/ui-settings')

  await main.locator('[data-testid="nav-overlay"]').click()
  await expectPage(main, 'overlay')
  await main.waitForTimeout(400)
  await shoot(main, root, '_qa/e2e/shots/ui-overlay')

  await app.close()
})

/**
 * 主窗口其余四页的同口径度量（2.0.29 统一视觉之后加的）。
 *
 * 知识库与历史记录是 `h-full` 的分栏布局、不滚整页，所以只截一张可见框；
 * 准备页与模拟面试是长页，走同一套分段逻辑。
 */
test('视觉度量：准备页 / 模拟面试 / 知识库 / 历史记录', async () => {
  app = await launchApp({ apiUrl: stub.url })
  const { main } = app
  const root = main.locator('[data-testid="page-root"]')

  await main.locator('[data-testid="nav-setup"]').click()
  await expectPage(main, 'setup')
  await main.waitForTimeout(600)
  await shoot(main, root, '_qa/e2e/shots/ui-setup')

  await main.locator('[data-testid="nav-mock"]').click()
  await expectPage(main, 'mock')
  await main.waitForTimeout(600)
  await shoot(main, root, '_qa/e2e/shots/ui-mock')

  await main.locator('[data-testid="nav-knowledge"]').click()
  await expectPage(main, 'knowledge')
  await main.waitForTimeout(600)
  await shootSingle(main, '_qa/e2e/shots/ui-knowledge')

  await main.locator('[data-testid="nav-history"]').click()
  await expectPage(main, 'history')
  await main.waitForTimeout(600)
  await shootSingle(main, '_qa/e2e/shots/ui-history')

  await app.close()
})

async function shoot(
  main: LaunchedApp['main'],
  root: ReturnType<LaunchedApp['main']['locator']>,
  prefix: string
): Promise<void> {
  const size = await root.evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }))
  console.log(`[shot] ${prefix} scrollHeight=${size.scrollHeight} clientHeight=${size.clientHeight}`)

  const metrics = await root.evaluate((el) => {
    const pick = (node: Element | null): Record<string, unknown> | null => {
      if (!node) return null
      const s = getComputedStyle(node)
      const r = node.getBoundingClientRect()
      return {
        text: (node.textContent ?? '').slice(0, 24),
        fontSize: s.fontSize,
        color: s.color,
        padding: `${s.paddingTop}/${s.paddingRight}/${s.paddingBottom}/${s.paddingLeft}`,
        borderRadius: s.borderRadius,
        background: s.backgroundColor,
        width: Math.round(r.width),
        height: Math.round(r.height)
      }
    }
    return {
      overflowX: el.scrollWidth - el.clientWidth,
      h1: pick(el.querySelector('h1')),
      groupTitle: pick(el.querySelector('h2')),
      card: pick(el.querySelector('section > div')),
      fieldLabel: pick(el.querySelector('label')),
      hint: pick(el.querySelector('p'))
    }
  })
  console.log(`[metrics] ${prefix} ${JSON.stringify(metrics)}`)

  const step = Math.max(200, size.clientHeight - 60)
  const offsets: number[] = []
  for (let y = 0; y < size.scrollHeight; y += step) offsets.push(y)

  for (let i = 0; i < offsets.length; i += 1) {
    await root.evaluate((el, y) => {
      el.scrollTop = y
    }, offsets[i])
    await main.waitForTimeout(250)
    await main.screenshot({ path: `${prefix}-p${i + 1}.png` })
  }

  await root.evaluate((el) => {
    el.scrollTop = 0
  })
}

async function shootSingle(main: LaunchedApp['main'], path: string): Promise<void> {
  const metrics = await main.evaluate(() => {
    const root = document.querySelector('[data-testid="page-root"]')
    const pick = (node: Element | null): Record<string, unknown> | null => {
      if (!node) return null
      const s = getComputedStyle(node)
      const r = node.getBoundingClientRect()
      return {
        text: (node.textContent ?? '').slice(0, 24),
        fontSize: s.fontSize,
        color: s.color,
        padding: `${s.paddingTop}/${s.paddingRight}/${s.paddingBottom}/${s.paddingLeft}`,
        width: Math.round(r.width),
        height: Math.round(r.height)
      }
    }
    return {
      overflowX: root ? root.scrollWidth - root.clientWidth : -1,
      h1: pick(root?.querySelector('h1') ?? null),
      firstTitle: pick(root?.querySelector('span.font-semibold') ?? null),
      listItem: pick(root?.querySelector('button.rounded-2xl') ?? null)
    }
  })
  console.log(`[metrics] ${path} ${JSON.stringify(metrics)}`)
  await main.screenshot({ path: `${path}.png` })
}

async function expectPage(main: LaunchedApp['main'], key: string): Promise<void> {
  const root = main.locator('[data-testid="page-root"]')
  for (let i = 0; i < 40; i += 1) {
    if ((await root.getAttribute('data-page')) === key) return
    await main.waitForTimeout(100)
  }
  throw new Error(`页面没有切到 ${key}`)
}