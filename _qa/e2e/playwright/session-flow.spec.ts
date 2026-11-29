import { test, expect } from '@playwright/test'
import { startStubAI, DEFAULT_ANSWER, type StubServer } from './helpers/stub-ai-server'
import { launchApp, readDatabase, readDiag, type LaunchedApp } from './helpers/harness'

/**
 * 第一层场景二：开房 → 提问 → 生成答案 → 落库。
 *
 * AI 全部走本地 Stub，一次外网请求都不发（见 stub-ai-server.ts 的说明）。
 *
 * 关于「提问」这一步：真实产品里问题是**语音**进来的（`asr:utterance` → `ai.ask`），
 * 自动化环境里没法说话，所以这里直接调 `window.api.ai.ask` —— 它和语音路径
 * 汇合在同一个主进程处理器上，区别只是少了 ASR 那一段。
 * 截图问答那条路径则是**真点按钮**，见下面的第二个用例。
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

/** 在界面里建一条知识库条目（资料库的增删改不在本场景的验证范围内） */
async function seedKnowledgeBase(): Promise<string> {
  return app.main.evaluate(async () => {
    const kb = await window.api.kb.create('E2E 测试库', '自动化')
    await window.api.kb.addEntry(kb.id, {
      title: '死锁的四个必要条件',
      content: '互斥、请求与保持、不可剥夺、循环等待。破坏任意一个就能避免死锁。',
      source: 'manual'
    })
    return kb.id as string
  })
}

test('点「开始面试」后：会话落库、提示板出现并进入「当前面试」状态', async () => {
  const { main, overlay } = app

  // 开房前提示板要明确处于「没有会话」的引导态（文案刻意中性，见 OverlayApp 空状态注释）
  await expect(overlay.locator('[data-testid="overlay-no-session"]')).toBeVisible()
  await expect(overlay.locator('[data-testid="overlay-empty-title"]')).toContainText('等待开始')

  await main.locator('[data-testid="setup-role"]').fill('仿真与 AI 应用助理工程师')
  await main.locator('[data-testid="setup-jd"]').fill('储能系统建模、MILP 调度、AI 应用落地。')
  await main
    .locator('[data-testid="setup-resume"]')
    .fill('张三，2026 届本科；Trinity 多 Agent 评测，做了 1,108 条 Mock 用例。')
  await main.locator('[data-testid="setup-start"]').click()

  // 主窗口：按钮从「开始面试」变成「结束面试」
  await expect(main.locator('[data-testid="setup-end"]')).toBeVisible()

  // 悬浮窗：无会话提示消失，改成显示当前面试标题
  await expect(overlay.locator('[data-testid="overlay-no-session"]')).toHaveCount(0)
  await expect(overlay.locator('[data-testid="overlay-empty-title"]')).toContainText('当前面试：')

  // 落库
  await expect
    .poll(() => dbOrNull()?.sessions.length ?? 0, { timeout: 10_000 })
    .toBe(1)
  const session = dbOrNull()!.sessions[0]
  expect(session.title).toContain('仿真与 AI 应用助理工程师')
  expect(session.turns).toHaveLength(0)
  expect(session.context).toContain('候选人简历')
  expect(session.context).toContain('Trinity 多 Agent 评测')
})

test('提问 → 命中知识库 → 答案由 Stub 返回 → 落库并渲染到悬浮窗', async () => {
  const { main, overlay } = app

  const kbId = await seedKnowledgeBase()
  await expect(main.locator(`[data-testid="setup-kb-${kbId}"]`)).toBeVisible()

  await main.locator('[data-testid="setup-role"]').fill('仿真与 AI 应用助理工程师')
  await main.locator(`[data-testid="setup-kb-${kbId}"]`).click()
  await main.locator('[data-testid="setup-start"]').click()
  await expect(main.locator('[data-testid="setup-end"]')).toBeVisible()

  const question = '死锁的四个必要条件是什么'
  const sessionId = await overlay.evaluate(async () => {
    const sessions = await window.api.session.list()
    return sessions[0].id as string
  })

  const result = await overlay.evaluate(
    async ({ sessionId: id, question: q }) => {
      const response = await window.api.ai.ask({ requestId: 'e2e-ask-1', sessionId: id, question: q })
      return { ok: response.ok, text: response.text ?? '', error: response.error ?? '' }
    },
    { sessionId, question }
  )

  expect(result.error, 'ai.ask 不应报错').toBe('')
  expect(result.ok).toBe(true)
  expect(result.text).toContain('死锁')

  // 只有一次请求，且确实打到了本地 Stub
  expect(stub.requests).toHaveLength(1)
  expect(stub.requests[0].path).toContain('/chat/completions')
  expect(JSON.stringify(stub.requests[0].body)).toContain(question)

  // 命中知识库：诊断日志里有 kb_match，且答案是按条目内容组织的
  const diag = readDiag(app.userDataDir).join('\n')
  expect(diag).toContain('[kb_match]')
  expect(diag).toContain('entry=死锁的四个必要条件')

  // 落库
  await expect
    .poll(() => dbOrNull()?.sessions[0]?.turns.length ?? 0, { timeout: 10_000 })
    .toBe(1)
  const turn = dbOrNull()!.sessions[0].turns[0]
  expect(turn.question).toBe(question)
  expect(turn.answer).toContain('死锁')

  // 悬浮窗渲染出这一轮（靠主进程的 data:changed 广播刷新，不是自己轮询）
  await expect(overlay.locator('[data-testid="overlay-live"]')).toHaveCount(1)
  await expect(overlay.locator('[data-testid="overlay-live"]')).toContainText(question)
  await expect(overlay.locator('[data-testid="overlay-live"]')).toContainText('循环等待')
})

test('点截图按钮：走被 Hook 的 desktopCapturer，把图片问答送进同一条 AI 链路', async () => {
  const { main, overlay } = app

  await main.locator('[data-testid="setup-role"]').fill('仿真与 AI 应用助理工程师')
  await main.locator('[data-testid="setup-start"]').click()
  await expect(main.locator('[data-testid="setup-end"]')).toBeVisible()

  // 这是真点按钮：截图 → 主进程 captureRegion → 被 Hook 的 desktopCapturer → AI
  await overlay.locator('[data-testid="overlay-screenshot"]').click()

  await expect
    .poll(() => stub.requests.length, { timeout: 15_000 })
    .toBeGreaterThanOrEqual(1)

  const body = JSON.stringify(stub.requests[0].body)
  expect(body).toContain('image_url')
  expect(body).toContain('data:image/png;base64,')

  await expect(overlay.locator('[data-testid="overlay-live"]')).toHaveCount(1)
  await expect(overlay.locator('[data-testid="overlay-live"]')).toContainText('循环等待')

  await expect
    .poll(() => dbOrNull()?.sessions[0]?.turns.length ?? 0, { timeout: 10_000 })
    .toBe(1)
})

test('结束面试后提示板回到无会话状态，记录仍然保留', async () => {
  const { main, overlay } = app

  await main.locator('[data-testid="setup-role"]').fill('仿真与 AI 应用助理工程师')
  await main.locator('[data-testid="setup-start"]').click()
  await expect(main.locator('[data-testid="setup-end"]')).toBeVisible()

  await main.locator('[data-testid="setup-end"]').click()

  await expect(main.locator('[data-testid="setup-start"]')).toBeVisible()
  await expect(overlay.locator('[data-testid="overlay-no-session"]')).toBeVisible({ timeout: 15_000 })

  // 结束不等于删除：历史里还要有这条会话
  await expect
    .poll(() => dbOrNull()?.sessions.length ?? 0, { timeout: 10_000 })
    .toBe(1)
  expect(dbOrNull()!.sessions[0].endedAt ?? null).not.toBeNull()
})

test('全程没有渲染进程发起外部请求', async () => {
  await app.main.locator('[data-testid="nav-settings"]').click()
  await app.main.locator('[data-testid="nav-setup"]').click()

  expect(app.blockedRequests, `被拦下的外部请求：${app.blockedRequests.join(', ')}`).toEqual([])
})

test('提示板热键指令：换角度重答覆盖上一轮答案，不新增记录', async () => {
  const { main, overlay } = app

  await main.locator('[data-testid="setup-role"]').fill('后端工程师')
  await main.locator('[data-testid="setup-start"]').click()
  await expect(main.locator('[data-testid="setup-end"]')).toBeVisible()

  const sessionId = await overlay.evaluate(async () => {
    const sessions = await window.api.session.list()
    return sessions[0].id as string
  })

  stub.setAnswer('第一版答案：用互斥量和条件变量解决超卖。')
  await overlay.evaluate(
    async ({ id }) => {
      await window.api.ai.ask({
        requestId: 'e2e-cmd-1',
        sessionId: id,
        question: '订单系统里最难的地方是什么'
      })
    },
    { id: sessionId }
  )
  await expect.poll(() => dbOrNull()?.sessions[0]?.turns.length ?? 0).toBe(1)
  expect(dbOrNull()!.sessions[0].turns[0].answer).toContain('第一版')

  // 模拟主进程收到 Alt+Shift+R 后转发给提示板
  stub.setAnswer('第二版答案：换成库存预扣加最终一致，不再讲互斥量。')
  await app.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((item) =>
      item.webContents.getURL().includes('overlay.html')
    )
    win?.webContents.send('overlay:command', { action: 'regenerate' })
  })

  // 不新增一轮
  await expect
    .poll(() => dbOrNull()?.sessions[0]?.turns.length ?? 0, { timeout: 10_000 })
    .toBe(1)
  // 上一轮的答案被覆盖
  await expect
    .poll(() => dbOrNull()?.sessions[0]?.turns[0]?.answer ?? '', { timeout: 10_000 })
    .toContain('第二版')

  // 旧答案留档（最多 1 条）
  const updatedTurn = dbOrNull()!.sessions[0].turns[0]
  expect(updatedTurn.supersededAnswers ?? []).toHaveLength(1)
  expect(updatedTurn.supersededAnswers?.[0]).toContain('第一版')

  // 请求体里带上了「换个技术维度」的指令
  expect(JSON.stringify(stub.requests.at(-1)?.body ?? {})).toContain('换一个技术维度')
})

test('复盘报告：未命中的问题可一键入库', async () => {
  const { main, overlay } = app

  await main.locator('[data-testid="setup-role"]').fill('后端工程师')
  await main.locator('[data-testid="setup-start"]').click()
  await expect(main.locator('[data-testid="setup-end"]')).toBeVisible()

  const sessionId = await overlay.evaluate(async () => {
    const sessions = await window.api.session.list()
    return sessions[0].id as string
  })
  stub.setAnswer('最难的是库存一致性，我们用预扣加对账。')
  await overlay.evaluate(
    async ({ id }) => {
      await window.api.ai.ask({
        requestId: 'e2e-review-1',
        sessionId: id,
        question: '订单系统难点是什么'
      })
    },
    { id: sessionId }
  )
  await expect.poll(() => dbOrNull()?.sessions[0]?.turns.length ?? 0).toBe(1)

  await main.locator('[data-testid="nav-history"]').click()
  await main.locator('main button').filter({ hasText: '后端工程师' }).first().click()
  await main.locator('[data-testid="history-review"]').click()
  await expect(main.locator('[data-testid="history-review-panel"]')).toBeVisible()
  await expect(main.locator('[data-testid="history-review-panel"]')).toContainText('订单系统难点是什么')
  await expect(main.locator('[data-testid="history-review-panel"]')).toContainText('未命中知识库')

  await main.getByRole('button', { name: '一键入库' }).first().click()
  await expect(main.locator('[data-testid="review-import-kb"]')).toBeVisible()
  await main.locator('[data-testid="review-import-save"]').click()

  await expect
    .poll(
      () =>
        dbOrNull()?.knowledgeBases.some((kb) =>
          kb.entries.some((entry) => entry.title === '订单系统难点是什么')
        ) ?? false,
      { timeout: 10_000 }
    )
    .toBe(true)
})
