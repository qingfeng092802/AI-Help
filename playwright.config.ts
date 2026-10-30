import { defineConfig } from '@playwright/test'

/**
 * Playwright × Electron 的配置。
 *
 * 与 `_qa/e2e/*.js` 那套老脚本的关系：**并存，不替代**。
 * 老脚本直接跑主进程 / IPC，快、稳、覆盖纯逻辑；这一套跑真实 UI，
 * 覆盖「点得动、窗口出来了、两个窗口状态同步」这类只有真窗口才暴露的问题。
 *
 * 几条必须固定的：
 *  - `workers: 1`：Electron 是单实例应用，并发拉起会互相抢单实例锁和全局热键，
 *    表现是随机某个 case 的窗口起不来；
 *  - `fullyParallel: false`：同上；
 *  - `timeout` 给到 120 秒：Electron 冷启动 + 首帧渲染在本机实测要 3–6 秒，
 *    CI 上更慢，默认 30 秒会在 `firstWindow()` 上偶发超时。
 */
export default defineConfig({
  testDir: './_qa/e2e/playwright',
  // 只认 .spec.ts，helpers 目录里的文件不会被当成用例
  testMatch: '**/*.spec.ts',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  // 失败时留一份产物，便于事后看现场（Electron 的 trace 不可用，只能截图）
  outputDir: './_qa/e2e/playwright/.artifacts'
})
