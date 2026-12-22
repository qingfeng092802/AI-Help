import { test, expect } from '@playwright/test'
import { startStubAI, DEFAULT_ANSWER, type StubServer } from './helpers/stub-ai-server'
import { launchApp, readDatabase, readDiag, type LaunchedApp } from './helpers/harness'

/**
 * 2026-11-10 真实 HR 初面复盘的两条 UI 链路回归：
 *   1. 高频 HR 题走内置速答卡，绕开模型与知识库检索；
 *   2. 面试官补一句短催促时，不新建题目、不顶走上一题答案、不发模型请求。
 *
 * AI 全部走 127.0.0.1 本地 Stub；速答卡路径应当**一次请求都不发**。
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
  stub.requests.length = 0
  stub.setAnswer(DEFAULT_ANSWER)
  app = await launchApp({ apiUrl: stub.url })
})

test.afterEach(async () => {
  await app.close()
})

/** 数据文件是 400ms 防抖落盘的，读不到时返回 null 交给 poll 重试 */
function dbOrNull(): ReturnType<typeof readDatabase> | null {
  try {
    return readDatabase(app.dataDir)
  } catch {
    return null
  }
}

async function startSession(): Promise<string> {
  await app.main.locator('[data-testid="setup-role"]').fill('前端工程师')
  await app.main.locator('[data-testid="setup-jd"]').fill('React、TypeScript、组件拆分与前端体验。')
  await app.main.locator('[data-testid="setup-resume"]').fill('2026 届本科，独立交付过前端控制台。')
  await app.main.locator('[data-testid="setup-start"]').click()
  await expect(app.main.locator('[data-testid="setup-end"]')).toBeVisible()
  return app.overlay.evaluate(async () => {
    const sessions = await window.api.session.list()
    return sessions[0].id as string
  })
}

function ask(sessionId: string, question: string, requestId: string) {
  return app.overlay.evaluate(
    async ({ id, q, rid }) => {
      const response = await window.api.ai.ask({ requestId: rid, sessionId: id, question: q })
      const extra = response as unknown as { skipped?: boolean }
      return {
        ok: response.ok,
        text: response.text ?? '',
        error: response.error ?? '',
        skipped: Boolean(extra.skipped)
      }
    },
    { id: sessionId, q: question, rid: requestId }
  )
}

test('HR 城市题走内置速答卡：绕开模型、静态提纲落库、不伪标命中', async () => {
  const sessionId = await startSession()
  const result = await ask(
    sessionId,
    '你好，我是比特鹰的 HR，你现在在哪个城市呢？',
    'rescue-city'
  )

  expect(result.error, 'ai.ask 不应报错').toBe('')
  expect(result.ok).toBe(true)
  expect(result.text).toContain('天津')
  expect(result.text.length).toBeLessThan(140)

  // 关键：速答卡在 findKbMatch 之前就短路，模型一次都没被调用
  expect(stub.requests).toHaveLength(0)

  await expect
    .poll(() => dbOrNull()?.sessions[0]?.turns.length ?? 0, { timeout: 10_000 })
    .toBe(1)
  const turn = dbOrNull()!.sessions[0].turns[0]
  expect(turn.cuePoints).toHaveLength(3)
  expect(turn.kbMatched).not.toBe(true)
  // 诊断日志异步批量落盘（DIAG_FLUSH_MS=250），SQLite 即时落盘快于该窗口，改用轮询断言
  await expect
    .poll(() => readDiag(app.userDataDir).join('\n'), { timeout: 3_000 })
    .toContain('[rescue_card] id=hr-city')

  await expect(app.overlay.locator('body')).toContainText('天津')
})

test('短催促不新建题目、不顶走答案、不发模型请求', async () => {
  const sessionId = await startSession()

  const first = await ask(sessionId, '死锁的四个必要条件是什么', 'rescue-first')
  expect(first.ok).toBe(true)
  await expect
    .poll(() => dbOrNull()?.sessions[0]?.turns.length ?? 0, { timeout: 10_000 })
    .toBe(1)
  const firstAnswer = dbOrNull()!.sessions[0].turns[0].answer
  expect(firstAnswer.length).toBeGreaterThan(0)

  stub.requests.length = 0
  const follow = await ask(sessionId, '嗯，有吗？', 'rescue-follow')
  expect(follow.skipped).toBe(true)
  expect(stub.requests).toHaveLength(0)

  // 落库轮次没变，上一题答案原样保留
  await expect
    .poll(() => dbOrNull()?.sessions[0]?.turns.length ?? 0, { timeout: 5_000 })
    .toBe(1)
  expect(dbOrNull()!.sessions[0].turns[0].answer).toBe(firstAnswer)
  // 诊断日志为异步批量落盘（DIAG_FLUSH_MS=250），轮询等待写入完成
  await expect
    .poll(() => readDiag(app.userDataDir).join('\n'), { timeout: 3_000 })
    .toContain('[short_followup]')
})
