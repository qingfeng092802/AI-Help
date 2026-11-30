import { test, expect } from '@playwright/test'
import { startStubAI, type StubServer } from './helpers/stub-ai-server'
import { launchApp, type LaunchedApp } from './helpers/harness'

/**
 * 临时 spec：简历分析的界面渲染验证（走本地 Stub，不发外网）。
 *
 * 断言三件事：
 *  1. 点按钮后结果区真的出现（通道 → handler → parse → 渲染这条链是通的）；
 *  2. evidence 命中简历时显示「简历原句」，未命中时显示警示前缀；
 *  3. 各段标题带正确条数。
 */

const RESUME = [
  '陈延 | 前端开发工程师 | 3 年经验',
  '教育：2019–2023 某大学 软件工程 本科。',
  '技能：TypeScript、React 18、Vue3、Vite、Webpack、Node.js（Express）、Canvas；了解 WebGL 基础。',
  '2023.07–2025.02 星野科技 前端开发（电商中台）',
  '- 负责商家后台的订单列表与批量操作模块，日活商家 1.2 万。',
  '- 把订单列表首屏从 3.4s 压到 1.2s：虚拟滚动 + 接口分页缓存 + 图片懒加载。',
  '- 参与权限系统重构，把 12 个页面的手写权限判断收敛成一个 usePermission hook。',
  '2025.03–至今 澜图数据 前端开发（监控平台）',
  '- 主导图表组件库重写，从 ECharts 封装改为自研 Canvas 渲染，包体积 480KB 降到 96KB。',
  '- 搭建前端埋点与错误上报，线上 JS 错误率从 0.8% 降到 0.2%。',
  '- 用 Vite 替换 Webpack，本地冷启动 38s 降到 4s。'
].join('\n')

const ANALYSIS = {
  positioning: '约 3 年前端经验，主攻监控平台图表渲染，性能优化有量化结果',
  strengths: [
    {
      point: '有 Canvas 自研图表渲染的真实落地',
      evidence: '主导图表组件库重写，从 ECharts 封装改为自研 Canvas 渲染，包体积 480KB 降到 96KB。'
    },
    {
      point: '有大规模微前端治理经验',
      evidence: '主导了日均千万请求的微前端改造，拆分出 18 个子应用。'
    }
  ],
  gaps: [
    { gap: 'JD 要求 5 年经验，简历约 3 年', cover: '不辩解年限，用主导模块和量化结果说明承担的是高级职责。' }
  ],
  probes: [
    {
      anchor: '主导图表组件库重写，从 ECharts 封装改为自研 Canvas 渲染',
      question: '为什么放弃 ECharts 自研？缩放拖拽时的帧率是多少？',
      risk: '说不出数据量级和渲染策略，自研深度被证伪'
    },
    {
      anchor: '搭建前端埋点与错误上报',
      question: '0.8% 的分母是什么？下降靠修 bug 还是口径变化？',
      risk: '指标口径说不清，被认为拿监控数据包装业绩'
    }
  ]
}

let stub: StubServer
let app: LaunchedApp

test.beforeAll(async () => {
  stub = await startStubAI()
})

test.afterAll(async () => {
  await stub.close()
})

test.beforeEach(async () => {
  stub.requests.length = 0
  app = await launchApp({ apiUrl: stub.url })
})

test.afterEach(async () => {
  await app.close()
})

test('简历分析：结果区渲染并校验证据出处', async () => {
  const main = app.main
  await main.locator('[data-testid="nav-setup"]').click()
  await expect(main.locator('[data-testid="page-root"]')).toHaveAttribute('data-page', 'setup')

  await main.locator('[data-testid="setup-resume"]').fill(RESUME)
  stub.setAnswer(JSON.stringify(ANALYSIS))

  await main.locator('[data-testid="setup-analyze-resume"]').click()

  const panel = main.locator('[data-testid="setup-resume-analysis"]')
  await expect(panel).toBeVisible({ timeout: 20000 })

  // 定位
  await expect(main.locator('[data-testid="resume-analysis-positioning"]')).toContainText('图表渲染')

  // 三段标题带条数
  await expect(panel).toContainText('会被追问的地方 · 2')
  await expect(panel).toContainText('相对 JD 的缺口 · 1')
  await expect(panel).toContainText('站得住的强项 · 2')

  // 证据校验：第一条命中 → 「简历原句：」；第二条编造 → 警示
  await expect(panel).toContainText('简历原句：主导图表组件库重写')
  await expect(panel).toContainText('⚠ 简历里没找到这句原文，别照着背：')

  const counted = await panel.locator('li').count()
  expect(counted).toBe(2 + 1 + 2)

  // 长页需要滚到结果区再截
  await panel.scrollIntoViewIfNeeded()
  await main.screenshot({ path: '_qa/e2e/shots/ui-resume-analysis.png' })
})