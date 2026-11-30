import { test, expect } from '@playwright/test'
import path from 'node:path'
import { startStubAI, type StubServer } from './helpers/stub-ai-server'
import { launchApp, PROJECT_ROOT, type LaunchedApp } from './helpers/harness'

/**
 * 简历 PDF 上传：界面链路验证（不消耗真实额度）。
 *
 * 三条线：
 *  1. 正常 PDF → 抽字进文本框 → 「分析简历」仍走原来那条链路（结果区出三块）；
 *  2. 扫描件（无文字层）→ 明确报错，**并且不破坏已经填好的内容**；
 *  3. 非 PDF / 拖拽高亮这类入口级边界。
 *
 * PDF 样本由 `node _qa/e2e/run.cjs make-resume-fixtures.js` 生成，放在 fixtures/。
 */

const FIXTURES = path.join(PROJECT_ROOT, '_qa', 'e2e', 'fixtures')

const ANALYSIS = {
  positioning: '3 年前端，主攻 Canvas 图表与性能优化',
  strengths: [
    {
      point: '有 Canvas 自研图表渲染落地',
      evidence: '主导图表组件库重写，从 ECharts 封装改为自研 Canvas 渲染'
    }
  ],
  gaps: [{ gap: 'JD 要求 5 年经验，简历 3 年', cover: '用主导模块与量化结果说明承担的是高级职责' }],
  probes: [
    {
      anchor: '主导图表组件库重写',
      question: '为什么弃用 ECharts？自研怎么补齐坐标轴与交互？',
      risk: '暴露自研深度不足'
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
  stub.setAnswer(JSON.stringify(ANALYSIS))
  app = await launchApp({ apiUrl: stub.url })
})

test.afterEach(async () => {
  await app.close()
})

test('上传 PDF 简历：抽字填入文本框，再分析出三块结果', async () => {
  const main = app.main
  await main.locator('[data-testid="nav-setup"]').click()
  await expect(main.locator('[data-testid="page-root"]')).toHaveAttribute('data-page', 'setup')

  await main
    .locator('[data-testid="setup-resume-file"]')
    .setInputFiles(path.join(FIXTURES, 'resume-cn.pdf'))

  // 抽取结果写进原来的 textarea —— 粘贴/编辑那条路完全不变
  const textarea = main.locator('[data-testid="setup-resume"]')
  await expect(textarea).not.toHaveValue('', { timeout: 20000 })
  const value = await textarea.inputValue()
  expect(value).toContain('陈延')
  expect(value).toContain('Canvas')

  // 抽取信息行：字数与页数
  const info = main.locator('[data-testid="setup-resume-pdf-info"]')
  await expect(info).toBeVisible()
  await expect(info).toContainText('resume-cn.pdf')
  await expect(info).toContainText('字')

  // 接着点「分析简历」，仍走原来那条 AI 链路
  await main.locator('[data-testid="setup-analyze-resume"]').click()
  const panel = main.locator('[data-testid="setup-resume-analysis"]')
  await expect(panel).toBeVisible({ timeout: 20000 })
  await expect(panel).toContainText('会被追问的地方 · 1')
  await expect(panel).toContainText('相对 JD 的缺口 · 1')
  await expect(panel).toContainText('站得住的强项 · 1')

  // 留一张证据图：抽取信息行 + 三块结果
  await panel.locator('h2').scrollIntoViewIfNeeded()
  await main.screenshot({ path: '_qa/e2e/shots/ui-resume-pdf.png' })
})

test('扫描件 PDF：报明确的错，且不覆盖已经填好的简历', async () => {
  const main = app.main
  await main.locator('[data-testid="nav-setup"]').click()

  const textarea = main.locator('[data-testid="setup-resume"]')
  await textarea.fill('手写的一段简历文本，用来确认上传失败不会把它清掉。')

  await main
    .locator('[data-testid="setup-resume-file"]')
    .setInputFiles(path.join(FIXTURES, 'resume-scan.pdf'))

  // 提示文案必须点明是「没有文字层」，而不是笼统的解析失败
  await expect(main.locator('text=没有可提取的文字')).toBeVisible({ timeout: 20000 })
  await expect(textarea).toHaveValue('手写的一段简历文本，用来确认上传失败不会把它清掉。')
})

test('非 PDF 文件：入口就挡住，不发 IPC', async () => {
  const main = app.main
  await main.locator('[data-testid="nav-setup"]').click()

  const before = stub.requests.length
  await main.locator('[data-testid="setup-resume-file"]').setInputFiles({
    name: 'resume.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('这是一份纯文本，不是 PDF。'.repeat(20), 'utf-8')
  })

  await expect(main.locator('text=只支持 PDF 文件')).toBeVisible({ timeout: 10000 })
  expect(stub.requests.length).toBe(before)
})

test('拖拽悬停时高亮，离开后恢复', async () => {
  const main = app.main
  await main.locator('[data-testid="nav-setup"]').click()
  const zone = main.locator('[data-testid="setup-resume-dropzone"]')

  await zone.dispatchEvent('dragover')
  await expect(zone).toHaveClass(/border-accent/)

  await zone.dispatchEvent('dragleave')
  await expect(zone).not.toHaveClass(/border-accent/)
})