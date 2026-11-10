import { test, expect } from '@playwright/test'
import { startStubAI, type StubServer } from './helpers/stub-ai-server'
import { launchApp, type LaunchedApp } from './helpers/harness'

/**
 * 应用内检查更新的真窗口回归。
 *
 * e2e 跑的是 `out/main/index.js`（app.isPackaged === false），正好能覆盖
 * 用户明确要求的「开发环境不能抛红字报错」这条纪律，同时验证
 * 弹窗是全局挂载的（在设置页点按钮，弹窗不依赖页面内 useState）。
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

test('开发环境点检查更新：给中性提示、不报错、不发任何外部请求', async () => {
  await app.main.getByTestId('nav-settings').click()
  const button = app.main.getByTestId('check-update-button')
  await expect(button).toBeVisible()
  await expect(button).toHaveText('检查更新')

  await button.click()

  // 中性提示进的是 updater:state 的 dev 阶段，不是 error 阶段
  const dialog = app.main.getByTestId('updater-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('当前为开发环境，跳过更新')
  await expect(app.main.getByTestId('updater-status')).toContainText('开发环境')
  // 开发环境不该出现「检查更新失败」，也不该有下载/重启按钮
  await expect(dialog).not.toContainText('检查更新失败')
  await expect(app.main.getByTestId('updater-download')).toHaveCount(0)
  await expect(app.main.getByTestId('updater-install')).toHaveCount(0)

  // 全程没有渲染进程发起外部请求（launched app 会记录被拦下的请求）
  expect(app.blockedRequests).toEqual([])
})
