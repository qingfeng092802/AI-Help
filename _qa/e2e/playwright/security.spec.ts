import { test, expect } from '@playwright/test'
import { startStubAI, type StubServer } from './helpers/stub-ai-server'
import { launchApp, type LaunchedApp } from './helpers/harness'

/**
 * 窗口层收口（审计 F-03）的回归用例。
 *
 * 两道闸：
 *   1. `setWindowOpenHandler` 一律 deny —— 不允许弹出任何新窗口；
 *   2. `will-navigate` 拦下所有非本地页面 —— 应用窗口不能被导航到远程地址。
 *
 * 这两条以前只在主窗口存在（悬浮窗/框选窗是裸的），且全仓没有 `will-navigate`。
 */

let stub: StubServer
let app: LaunchedApp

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

test('window.open 不会弹出加载远程页的新窗口', async () => {
  const before = app.app.windows().length

  await app.main.evaluate(() => {
    window.open('https://example.com/')
  })
  await app.main.waitForTimeout(800)

  expect(app.app.windows().length).toBe(before)
  // 主窗口仍停在本地页面上
  expect(app.main.url()).toContain('index.html')
})

test('同窗口导航到远程地址被 will-navigate 拦下', async () => {
  const urlBefore = app.main.url()

  await app.main.evaluate(() => {
    window.location.href = 'https://example.com/'
  })
  /**
   * 导航被 preventDefault 后，Playwright 的页面状态可能一直停在「导航中」，
   * 用它自己的 locator 断言会假死；状态统一从主进程读。
   */
  await new Promise((resolve) => setTimeout(resolve, 800))
  const state = await app.app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((item) =>
      item.webContents.getURL().includes('index.html')
    )
    if (!win) return { url: '', hasRoot: false }
    return {
      url: win.webContents.getURL(),
      hasRoot: await win.webContents.executeJavaScript(
        `!!document.querySelector('[data-testid="page-root"]')`
      )
    }
  })

  expect(state.url).toBe(urlBefore)
  expect(state.hasRoot).toBe(true)
})
