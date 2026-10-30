import { test, expect } from '@playwright/test'
import { startStubAI, type StubServer } from './helpers/stub-ai-server'
import { launchApp, type LaunchedApp } from './helpers/harness'

/**
 * 第一层场景三：模拟面试的完整链路。
 *
 * 为什么这条必须跑真窗口：模拟面试的全部价值都在界面上——
 * 出完题要能看见题、答完要能看见分、答完全部要能看见报告。
 * 主进程那套断言（`_qa/e2e/mock-main.js`）只能证明数据写对了，
 * 证明不了「用户真的看到了 85 分」。
 *
 * 出题 / 评分 / 总评是三次独立的模型调用，所以要在每一步之间换 Stub 的回答。
 * 这也顺带验证了一件事：**三个场景用的确实是三套提示词**，
 * 否则 Stub 只会回同一段文字，整个流程走不下去。
 */

const QUESTIONS_TEXT =
  '好的，我按你的背景出了 3 道题：\n```json\n' +
  JSON.stringify({
    questions: [
      { category: '自我介绍', question: '请先做一个自我介绍' },
      { category: '项目深挖', question: '订单系统里最难的地方是什么' },
      { category: '技术原理', question: 'Redis 缓存雪崩怎么防' }
    ]
  }) +
  '\n```'

const EVALUATION_TEXT = JSON.stringify({
  score: 200,
  dimensions: { content: 30, structure: 20, specificity: 18, fit: 22 },
  feedback: '第二段只有结论没有依据，缺一个量化结果。',
  suggestedAnswer: '我有五年后端经验，最近一年负责订单系统，把下单链路压到 400 毫秒。'
})

const SUMMARY_TEXT = JSON.stringify({
  overallScore: 85,
  summary: '整体能答到点上，但结构偏散，最该改的是先给结论。',
  strengths: ['项目题把指标说清楚了'],
  improvements: ['第二题压到 90 秒内']
})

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

test('模拟面试：出题 → 作答 → 打分 → 报告 → 历史里能回看', async () => {
  const { main } = app

  // ---- 配置态 ----
  await main.locator('[data-testid="nav-mock"]').click()
  await expect(main.locator('[data-testid="mock-role"]')).toBeVisible()
  await main.locator('[data-testid="mock-role"]').fill('高级后端工程师')
  await main
    .locator('[data-testid="mock-count"] button')
    .filter({ hasText: '3 题' })
    .click()

  stub.setAnswer(QUESTIONS_TEXT)
  await main.locator('[data-testid="mock-start"]').click()

  // ---- 答题态：第一题出来了 ----
  const answerBox = main.locator('[data-testid="mock-answer"]')
  await expect(answerBox).toBeVisible()
  await expect(main.getByText('请先做一个自我介绍')).toBeVisible()
  // 出题结果里的 JSON 围栏不能漏到界面上
  await expect(main.getByText('```json')).toHaveCount(0)

  // ---- 打分：答案提交后能看到分数、点评、示范答案 ----
  stub.setAnswer(EVALUATION_TEXT)
  await answerBox.fill('我有五年后端经验，最近一年在做订单系统，把下单链路从 1.2 秒压到 400 毫秒。')
  await main.locator('[data-testid="mock-submit"]').click()

  /**
   * 评分成功后应用会**自动跳到下一道未答题**（`nextUnansweredIndex`），
   * 打分面板此时已经切到第 2 题。所以断言第 1 题的分数/点评之前，
   * 必须先从左侧题号列表点回去 —— 这一步顺带验证了「已答题目可以回看」。
   */
  await expect(main.locator('[data-testid="mock-turn-0"]')).toContainText('85', {
    timeout: 15_000
  })
  await main.locator('[data-testid="mock-turn-0"]').click()

  // 30（超上限）被夹到 25，总分 = 25+20+18+22 = 85
  await expect(main.getByText(/85 分/)).toBeVisible({ timeout: 15_000 })
  // 断言限定到卡片：答题框会保留草稿，全文匹配会同时命中 textarea 的 value
  await expect(main.locator('[data-testid="mock-feedback"]')).toContainText('第二段只有结论没有依据')
  await expect(main.getByText('可以这样说')).toBeVisible()
  await expect(main.locator('[data-testid="mock-suggested"]')).toContainText('400 毫秒')
  // 四个维度都要渲染出来
  for (const label of ['内容完整', '结构清晰', '具体可信', '岗位匹配']) {
    await expect(main.getByText(label, { exact: true }).first()).toBeVisible()
  }

  // ---- 把剩下两题答完 ----
  /**
   * 必须按题号**显式点进去**再作答：上一段为了看第 1 题的分数把它切了回来，
   * 如果这里沿用「当前题就是下一题」的假设，会把第 1 题重答一遍，
   * 结果三题里有两题没分，报告页的总分断言随之失真。
   */
  for (let index = 1; index < 3; index += 1) {
    await main.locator(`[data-testid="mock-turn-${index}"]`).click()
    await expect(answerBox).toBeVisible()
    await answerBox.fill('我先说结论，再说具体做法和结果。')
    await main.locator('[data-testid="mock-submit"]').click()
    // 等这一题的分回来再进下一题，否则会重复提交同一题
    await expect(main.locator(`[data-testid="mock-turn-${index}"]`)).toContainText('85', {
      timeout: 15_000
    })
  }

  // ---- 总评 ----
  stub.setAnswer(SUMMARY_TEXT)
  const summaryButton = main.locator('[data-testid="mock-summary"]')
  await expect(summaryButton).toBeVisible({ timeout: 15_000 })
  await summaryButton.click()

  await expect(main.getByText('面试报告')).toBeVisible({ timeout: 15_000 })
  await expect(main.getByText(/85/).first()).toBeVisible()
  await expect(main.getByText('整体能答到点上，但结构偏散')).toBeVisible()
  await expect(main.getByText('项目题把指标说清楚了')).toBeVisible()
  await expect(main.getByText('第二题压到 90 秒内')).toBeVisible()
  await expect(main.getByText('逐题回顾')).toBeVisible()

  // ---- 历史记录里能回看 ----
  await main.locator('[data-testid="nav-history"]').click()
  await expect(main.getByText(/模拟面试 · 高级后端工程师/).first()).toBeVisible()
  await expect(main.getByText('项目题把指标说清楚了')).toBeVisible()
  await expect(main.getByText('看示范答案').first()).toBeVisible()
})

test('模拟面试：没填岗位时不发请求，只给提示', async () => {
  const { main } = app

  await main.locator('[data-testid="nav-mock"]').click()
  const before = stub.requests.length
  await main.locator('[data-testid="mock-start"]').click()

  // 提示要出现，而不是静默无反应
  await expect(main.getByText(/请先填写目标岗位/)).toBeVisible()
  expect(stub.requests.length, '没填岗位不应发起模型调用').toBe(before)
  // 页面停在配置态，没有进入答题
  await expect(main.locator('[data-testid="mock-role"]')).toBeVisible()
})
