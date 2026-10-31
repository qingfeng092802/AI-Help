import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { startStubAI, type StubServer } from './helpers/stub-ai-server'
import { launchApp, readDatabase, type LaunchedApp } from './helpers/harness'

/**
 * 一键备战：JD → 热词 + 押题。
 * 押题必须落在固定名字的知识库里、条目标注 AI 推测；热词要能写回设置。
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
  stub.setAnswer(
    JSON.stringify({
      hotwords: ['Redis=Redis 缓存', 'LangChain'],
      qa: [{ question: '缓存雪崩怎么防', answer: '过期打散、互斥回源、逻辑过期。' }]
    })
  )
  app = await launchApp({ apiUrl: stub.url })
})

test.afterEach(async () => {
  await app.close()
})

test('一键备战：生成热词与押题，写入知识库并标注推测', async () => {
  const { main } = app

  await main.locator('[data-testid="setup-role"]').fill('后端工程师')
  await main.locator('[data-testid="setup-jd"]').fill('熟悉 Redis 与 LangChain，有高并发经验')
  await main.locator('[data-testid="setup-prep-plan"]').click()

  const hotwords = main.locator('[data-testid="setup-prep-hotwords"]')
  await expect(hotwords).toBeVisible({ timeout: 15_000 })
  await expect(hotwords).toHaveValue(/LangChain/)

  // 请求里带上了 JD，说明不是拿空上下文生成的
  expect(JSON.stringify(stub.requests.at(-1)?.body ?? {})).toContain('LangChain')

  // 数据落盘是防抖的，先等条目出现
  type PrepDb = {
    knowledgeBases: Array<{ name: string; entries: Array<{ title: string; content: string }> }>
  }
  const readPrepDb = (): PrepDb => readDatabase(app.dataDir) as unknown as PrepDb

  await expect
    .poll(
      () => readPrepDb().knowledgeBases.find((item) => item.name === '本场押题（AI 推测）')?.entries.length ?? 0,
      { timeout: 10_000 }
    )
    .toBe(1)

  const kb = readPrepDb().knowledgeBases.find((item) => item.name === '本场押题（AI 推测）')
  expect(kb, '应新建「本场押题（AI 推测）」知识库').toBeTruthy()
  expect(kb!.entries[0].title).toBe('缓存雪崩怎么防')
  expect(kb!.entries[0].content).toContain('AI 推测')

  // 热词写回设置
  await main.locator('[data-testid="setup-prep-apply"]').click()
  await expect
    .poll(
      () => {
        try {
          const raw = fs.readFileSync(path.join(app.userDataDir, 'settings.json'), 'utf-8')
          return String(JSON.parse(raw).hotwords ?? '')
        } catch {
          return ''
        }
      },
      { timeout: 10_000 }
    )
    .toContain('LangChain')
})

test('内置资料出现在准备页，可单独勾选', async () => {
  const { main } = app

  const intro = main.locator('[data-testid="setup-preset-self-intro"]')
  const tips = main.locator('[data-testid="setup-preset-interview-tips"]')
  await expect(intro).toBeVisible()
  await expect(tips).toBeVisible()
  await expect(intro).toHaveAttribute('data-active', 'false')

  await intro.click()
  await expect(intro).toHaveAttribute('data-active', 'true')
})
