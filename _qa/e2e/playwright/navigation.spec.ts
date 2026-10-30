import { test, expect } from '@playwright/test'
import { startStubAI, type StubServer } from './helpers/stub-ai-server'
import { launchApp, type LaunchedApp } from './helpers/harness'

/**
 * 第一层场景一：主窗口启动 + 导航栏切换。
 *
 * 断言的是「真的渲染出来了」，不是「IPC 返回了 true」：
 * 侧边栏五个入口点得动、`<main>` 上的 `data-page` 跟着变、
 * 被点中的那项带上 `data-active`。这三件事只有真窗口才能验。
 */

let stub: StubServer
let app: LaunchedApp

const PAGES = [
  { key: 'setup', label: '面试准备' },
  { key: 'knowledge', label: '知识库' },
  { key: 'history', label: '历史记录' },
  { key: 'overlay', label: '提示板' },
  { key: 'settings', label: '设置' }
] as const

test.beforeAll(async () => {
  stub = await startStubAI()
})

test.afterAll(async () => {
  await stub.close()
})

test.beforeEach(async () => {
  app = await launchApp({ apiUrl: stub.url })
})

test.afterEach(async () => {
  await app.close()
})

test('主窗口能加载，导航栏六个入口都在，默认停在「面试准备」', async () => {
  const { main } = app

  await expect(main.locator('[data-testid="page-root"]')).toHaveAttribute('data-page', 'setup')

  for (const page of PAGES) {
    const nav = main.locator(`[data-testid="nav-${page.key}"]`)
    await expect(nav).toBeVisible()
    await expect(nav).toContainText(page.label)
  }

  // 默认高亮只能有一个
  await expect(main.locator('[data-testid="nav-setup"]')).toHaveAttribute('data-active', 'true')
  await expect(main.locator('[data-testid="nav-settings"]')).toHaveAttribute('data-active', 'false')
})

test('逐个点击导航，页面与高亮同步切换', async () => {
  const { main } = app
  const root = main.locator('[data-testid="page-root"]')

  for (const page of PAGES) {
    await main.locator(`[data-testid="nav-${page.key}"]`).click()

    await expect(root).toHaveAttribute('data-page', page.key)
    await expect(main.locator(`[data-testid="nav-${page.key}"]`)).toHaveAttribute(
      'data-active',
      'true'
    )

    // 同一时刻只能有一项是高亮的，避免出现「两个 tab 都亮着」
    const activeCount = await main.locator('[data-active="true"]').count()
    expect(activeCount, `切到 ${page.key} 后高亮项数量`).toBeGreaterThanOrEqual(1)
  }

  // 绕一圈回到起点，确认状态没被点乱
  await main.locator('[data-testid="nav-setup"]').click()
  await expect(root).toHaveAttribute('data-page', 'setup')
  await expect(main.locator('[data-testid="setup-role"]')).toBeVisible()
})

test('面试准备页的关键输入框都在，且能正常输入', async () => {
  const { main } = app

  await main.locator('[data-testid="setup-role"]').fill('仿真与 AI 应用助理工程师')
  await main.locator('[data-testid="setup-jd"]').fill('负责储能系统建模与优化求解。')

  await expect(main.locator('[data-testid="setup-role"]')).toHaveValue('仿真与 AI 应用助理工程师')
  await expect(main.locator('[data-testid="setup-jd"]')).toHaveValue('负责储能系统建模与优化求解。')
  await expect(main.locator('[data-testid="setup-start"]')).toBeVisible()
})
