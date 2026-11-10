import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { startStubAI, type StubServer } from './helpers/stub-ai-server'
import { launchApp, type LaunchedApp } from './helpers/harness'

/**
 * 第一层场景三：悬浮窗的尺寸、持久化与跨窗口状态同步。
 *
 * 这里测的全是「只有真窗口才有」的东西：
 *  - 原生 BrowserWindow 的 bounds 到底变没变（不是 React state 变没变）；
 *  - 拖完的尺寸有没有写回 settings.json；
 *  - 主窗口点开关，悬浮窗那边收不收到广播；反过来点 ✕，主窗口状态跟不跟。
 */

let stub: StubServer

test.beforeAll(async () => {
  stub = await startStubAI()
})

test.afterAll(async () => {
  await stub.close()
})

function readSettings(userDataDir: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(userDataDir, 'settings.json'), 'utf-8'))
}

/** 主进程视角的「悬浮窗现在可见吗」——不看 DOM，看窗口 */
function overlayVisible(app: LaunchedApp): Promise<boolean> {
  return app.app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((item) =>
      item.webContents.getURL().includes('overlay.html')
    )
    return window?.isVisible() ?? false
  })
}

test('拖动手柄改尺寸：原生窗口变大，尺寸写回设置', async () => {
  const app = await launchApp({ apiUrl: stub.url })
  try {
    await app.showOverlay()

    const before = await app.boundsOf('overlay')
    expect(before).not.toBeNull()
    /**
     * 不写死 620：Windows 会给无边框窗口加一个最小跟踪尺寸，
     * 实测设置里写 620、`getBounds()` 报 624。所以基准一律现场量。
     */
    const innerBefore = await app.overlay.evaluate(() => window.innerWidth)

    /**
     * 用**合成 PointerEvent** 而不是 `page.mouse`。
     *
     * 手柄的算法读的是 `event.screenX / screenY` 的差值，而 CDP 派发的鼠标事件里
     * screenX 由 Chromium 按窗口位置换算，跨环境不稳。直接给定 screenX 就等于
     * 把「拖了多远」这个输入固定下来，测的是处理逻辑本身。
     */
    await app.overlay.evaluate(() => {
      const grip = document.querySelector('[data-testid="overlay-resize"]')
      if (!grip) throw new Error('找不到缩放手柄')
      const fire = (target: EventTarget, type: string, x: number, y: number): void => {
        target.dispatchEvent(
          new PointerEvent(type, {
            screenX: x,
            screenY: y,
            bubbles: true,
            cancelable: true,
            pointerId: 1
          })
        )
      }
      fire(grip, 'pointerdown', 100, 100)
      fire(window, 'pointermove', 220, 140)
      fire(window, 'pointerup', 220, 140)
    })

    await expect
      .poll(async () => (await app.boundsOf('overlay'))?.width ?? 0, { timeout: 10_000 })
      .toBe(innerBefore + 120)
    const after = await app.boundsOf('overlay')
    expect(after!.height).toBe(before!.height + 40)

    // 尺寸要落盘，否则重启就白拖了（写入是防抖的，所以用 poll）
    await expect
      .poll(() => readSettings(app.userDataDir).overlayWidth as number, { timeout: 10_000 })
      .toBe(innerBefore + 120)
    expect(readSettings(app.userDataDir).overlayHeight).toBe(before!.height + 40)
  } finally {
    await app.close()
  }
})

test('收起成圆环再展开：尺寸回到收起前，不重置成默认值', async () => {
  const app = await launchApp({ apiUrl: stub.url })
  try {
    await app.showOverlay()
    const expandedBefore = await app.boundsOf('overlay')

    await app.overlay.locator('[data-testid="overlay-collapse"]').click()

    await expect
      .poll(async () => (await app.boundsOf('overlay'))?.width ?? 0, { timeout: 10_000 })
      .toBe(44)

    // 收起态只剩一个透明圆环
    await expect(app.overlay.locator('[data-testid="overlay-expand-ring"]')).toBeVisible()
    await expect(app.overlay.locator('[data-testid="overlay-shell"]')).toHaveCount(0)

    await app.overlay.locator('[data-testid="overlay-expand-ring"]').click()

    await expect
      .poll(async () => (await app.boundsOf('overlay'))?.width ?? 0, { timeout: 10_000 })
      .toBe(expandedBefore!.width)
    const expanded = await app.boundsOf('overlay')
    expect(expanded!.height).toBe(expandedBefore!.height)
    await expect(app.overlay.locator('[data-testid="overlay-shell"]')).toBeVisible()
  } finally {
    await app.close()
  }
})

test('字号改了要落盘，重启应用后仍然生效（渲染出来也是新字号）', async () => {
  /**
   * `keepOnClose` 必须开：本用例要**重启**，第一次 `close()` 如果把临时目录删了，
   * 第二步就没有 `settings.json` 可读，「重启后还在」这条断言会退化成 ENOENT。
   */
  const first = await launchApp({ apiUrl: stub.url, keepOnClose: true })
  const userDataDir = first.userDataDir
  let second: LaunchedApp | null = null
  try {
    await first.main.locator('[data-testid="nav-settings"]').click()

    /**
     * range 输入框不能 `fill`，只能改 value 再派发 input。
     * 必须走**原生 setter**：React 会在 input 元素上挂一个 value 描述符，
     * 直接 `input.value = '18'` 会被它吞掉，React 收不到变更。
     */
    await first.main.locator('[data-testid="settings-font-size"]').evaluate((element) => {
      const input = element as HTMLInputElement
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(input, '18')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })

    await expect(first.main.locator('[data-testid="settings-font-size-value"]')).toHaveText('18 px')
    await expect
      .poll(() => readSettings(userDataDir).overlayFontSize as number, { timeout: 10_000 })
      .toBe(18)

    await first.close()

    // 复用同一个 userData 重新拉起 = 真的重启一次应用
    second = await launchApp({ apiUrl: stub.url, reuseUserDataDir: userDataDir })
    const persisted = await second.overlay.evaluate(async () => {
      const settings = await window.api.settings.get()
      return settings.overlayFontSize as number
    })
    expect(persisted).toBe(18)

    // 光「设置里读得到」不够，要看到它真的作用在回答区上
    await second.main.locator('[data-testid="setup-role"]').fill('仿真与 AI 应用助理工程师')
    await second.main.locator('[data-testid="setup-start"]').click()
    await expect(second.main.locator('[data-testid="setup-end"]')).toBeVisible()

    await second.overlay.evaluate(async () => {
      const sessions = await window.api.session.list()
      await window.api.ai.ask({
        requestId: 'e2e-font',
        sessionId: sessions[0].id,
        question: '死锁怎么避免'
      })
    })

    await expect(second.overlay.locator('[data-testid="overlay-turn"]')).toHaveCount(1)
    const fontSize = await second.overlay
      .locator('[data-testid="overlay-turn"] div[style*="font-size"]')
      .first()
      .evaluate((element) => getComputedStyle(element).fontSize)
    expect(fontSize).toBe('18px')
  } finally {
    await first.close()
    await second?.close()
    // 复用模式不删目录，这里手工收尾
    fs.rmSync(path.dirname(userDataDir), { recursive: true, force: true })
  }
})

test('跨窗口广播：主窗口开提示板 → 悬浮窗可见；悬浮窗点 ✕ → 主窗口状态跟着变', async () => {
  const app = await launchApp({ apiUrl: stub.url })
  try {
    const toggle = app.main.locator('[data-testid="sidebar-overlay-toggle"]')
    await expect(toggle).toHaveAttribute('data-visible', 'false')
    expect(await overlayVisible(app)).toBe(false)

    await toggle.click()
    await expect(toggle).toHaveAttribute('data-visible', 'true')
    await expect.poll(() => overlayVisible(app), { timeout: 10_000 }).toBe(true)

    /**
     * 从悬浮窗点 ✕ 关掉自己，主窗口的开关必须同步回落。
     * 用 dispatchEvent 而不是 click：窗口刚被显示，Playwright 的可操作性检查
     * 在 `focusable:false` 的窗口上偶尔会判失败，这里要测的是广播不是命中率。
     */
    await app.overlay.locator('[data-testid="overlay-close"]').dispatchEvent('click')

    await expect(toggle).toHaveAttribute('data-visible', 'false', { timeout: 10_000 })
    await expect.poll(() => overlayVisible(app), { timeout: 10_000 }).toBe(false)
  } finally {
    await app.close()
  }
})

test('音频采集走 Mock：点麦克风会调到 getUserMedia，不会碰真设备', async () => {
  const app = await launchApp({ apiUrl: stub.url })
  try {
    await app.main.locator('[data-testid="setup-role"]').fill('仿真与 AI 应用助理工程师')
    await app.main.locator('[data-testid="setup-start"]').click()
    await expect(app.main.locator('[data-testid="setup-end"]')).toBeVisible()

    expect(await app.mediaCalls()).toEqual({ getUserMedia: 0, getDisplayMedia: 0 })

    await app.overlay.locator('[data-testid="overlay-source-microphone"]').click()

    // 双路电平：主路麦克风 + 另一路系统回环（只测能量，不进 ASR）
    await expect
      .poll(async () => (await app.mediaCalls()).getUserMedia, { timeout: 10_000 })
      .toBe(1)
    await expect
      .poll(async () => (await app.mediaCalls()).getDisplayMedia, { timeout: 10_000 })
      .toBe(1)

    // 采集起来了才会把麦克风按钮标成当前源
    await expect(app.overlay.locator('[data-testid="overlay-source-microphone"]')).toHaveAttribute(
      'data-active',
      'true'
    )

    // 系统音频那条分支走 getDisplayMedia，且必须有音频轨；
    // 另一路补麦克风（第二次 getUserMedia）
    await app.overlay.locator('[data-testid="overlay-source-system"]').click()
    await expect
      .poll(async () => (await app.mediaCalls()).getDisplayMedia, { timeout: 10_000 })
      .toBe(2)
    await expect
      .poll(async () => (await app.mediaCalls()).getUserMedia, { timeout: 10_000 })
      .toBe(2)
    await expect(app.overlay.locator('[data-testid="overlay-source-system"]')).toHaveAttribute(
      'data-active',
      'true'
    )

    // 切回静音，把采集停掉，别把假流留到用例结束
    await app.overlay.locator('[data-testid="overlay-source-mute"]').click()
    await expect(app.overlay.locator('[data-testid="overlay-source-mute"]')).toHaveAttribute(
      'data-active',
      'true'
    )
  } finally {
    await app.close()
  }
})

test('提示板首句高亮：结论放大，数字与专有名词成胶囊', async () => {
  stub.setAnswer('Redis 命中率提到 98%，下单链路压到 400 毫秒。后面是补充。')
  const app = await launchApp({ apiUrl: stub.url })
  try {
    await app.main.locator('[data-testid="setup-role"]').fill('后端工程师')
    await app.main.locator('[data-testid="setup-start"]').click()
    await expect(app.main.locator('[data-testid="setup-end"]')).toBeVisible()

    const sessionId = await app.overlay.evaluate(async () => {
      const sessions = await window.api.session.list()
      return sessions[0].id as string
    })
    await app.overlay.evaluate(
      async ({ id }) => {
        await window.api.ai.ask({
          requestId: 'e2e-highlight-1',
          sessionId: id,
          question: '订单链路为什么快'
        })
      },
      { id: sessionId }
    )

    const lead = app.overlay.locator('[data-testid="overlay-answer-lead"]').first()
    await expect(lead).toBeVisible({ timeout: 15_000 })
    await expect(lead).toContainText('400 毫秒')
    expect(await app.overlay.locator('.metric-pill').count()).toBeGreaterThan(0)
    expect(await app.overlay.locator('.term-pill').count()).toBeGreaterThan(0)
  } finally {
    await app.close()
  }
})

test('电报体大字报：长答案切成多条短卡，不再是一整段', async () => {
  stub.setAnswer(
    '虚拟滚动只渲染可视区的节点，我把两千行流式日志的滚动帧率从 18fps 提到了 58fps。' +
      '关键是固定行高加二分查找定位起始索引。另外用 ResizeObserver 处理了行内换行导致的滚动抖动，' +
      '这个坑我踩了两天才定位到。'
  )
  const app = await launchApp({ apiUrl: stub.url })
  try {
    await app.main.locator('[data-testid="setup-role"]').fill('前端工程师')
    await app.main.locator('[data-testid="setup-start"]').click()
    await expect(app.main.locator('[data-testid="setup-end"]')).toBeVisible()

    const sessionId = await app.overlay.evaluate(async () => {
      const sessions = await window.api.session.list()
      return sessions[0].id as string
    })
    await app.overlay.evaluate(
      async ({ id }) => {
        await window.api.ai.ask({
          requestId: 'e2e-telegram-1',
          sessionId: id,
          question: '你做过什么性能优化'
        })
      },
      { id: sessionId }
    )

    const cards = app.overlay.locator('[data-testid="overlay-card"]')
    await expect(cards.first()).toBeVisible({ timeout: 15_000 })
    // 112 字的答案按 ≤25 字切，至少要有 4 张正文卡
    await expect.poll(async () => cards.count(), { timeout: 5_000 }).toBeGreaterThan(3)

    const lengths = await cards.evaluateAll((nodes) =>
      nodes.map((node) => (node.textContent ?? '').trim().length)
    )
    expect(Math.max(...lengths)).toBeLessThanOrEqual(25)

    // 结论卡单独放大
    await expect(app.overlay.locator('[data-testid="overlay-answer-lead"]').first()).toBeVisible()
  } finally {
    await app.close()
  }
})

test('嘴瓢急救：点胶囊出静态卡，一次模型请求都不发', async () => {
  const app = await launchApp({ apiUrl: stub.url })
  try {
    await app.showOverlay()
    stub.requests.length = 0

    // 四个槽位常驻
    for (const slot of [1, 2, 3, 4]) {
      await expect(app.overlay.locator(`[data-testid="overlay-panic-${slot}"]`)).toBeVisible()
    }

    await app.overlay.locator('[data-testid="overlay-panic-3"]').click()

    const live = app.overlay.locator('[data-testid="overlay-live"]')
    await expect(live).toBeVisible({ timeout: 10_000 })
    await expect(live).toContainText('按域切分')
    // 静态卡不走模型、不落库
    expect(stub.requests).toHaveLength(0)
    expect(await app.overlay.locator('[data-testid="overlay-card"]').count()).toBeGreaterThan(0)
  } finally {
    await app.close()
  }
})

test('说话人判定开关：默认关闭，切换后写回设置', async () => {
  const app = await launchApp({ apiUrl: stub.url })
  try {
    await app.main.locator('[data-testid="nav-overlay"]').click()
    const toggle = app.main.getByRole('button', { name: '切换说话人判定' })
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')

    await toggle.click()
    await expect.poll(() => readSettings(app.userDataDir).speakerGating).toBe(true)
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')

    await toggle.click()
    await expect.poll(() => readSettings(app.userDataDir).speakerGating).toBe(false)
  } finally {
    await app.close()
  }
})

/**
 * Alt+E 极速纠偏。
 *
 * 热键本身是全局的，Playwright 侧按不到；这里把主进程真正会发的那条事件
 * （`overlay:override-open`）直接投给悬浮窗，覆盖的是**事件之后的全部行为**：
 * 输入框出现 → 回车 → 写回 `actualSpokenAnswer` + `manual_override` → 重刷这一题。
 *
 * 题面走的是真链路（`asr:utterance` → 碎片聚合 → handleQuestion），
 * 不能直接调 `ai.ask` —— 那样 `questionRef` 是空的，纠偏会被判成「没有可重刷的题目」。
 */
function sendToOverlay(app: LaunchedApp, channel: string, payload: unknown): Promise<void> {
  return app.app.evaluate(
    ({ BrowserWindow }, args) => {
      const window = BrowserWindow.getAllWindows().find((item) =>
        item.webContents.getURL().includes('overlay.html')
      )
      window?.webContents.send(args.channel, args.payload)
    },
    { channel, payload }
  )
}

test('Alt+E 纠偏：写清实际口述后，按口述重刷这一题', async () => {
  const app = await launchApp({ apiUrl: stub.url })
  try {
    await app.main.locator('[data-testid="setup-role"]').fill('Agent 开发工程师')
    await app.main.locator('[data-testid="setup-start"]').click()
    await expect(app.main.locator('[data-testid="setup-end"]')).toBeVisible()

    // 第一题：正常走完一轮，落库（纠偏要改的正是这一轮）
    const turnCount = (): Promise<number> =>
      app.overlay.evaluate(async () => {
        const sessions = await window.api.session.list()
        return sessions[0]?.turns.length ?? 0
      })

    await sendToOverlay(app, 'asr:utterance', { text: '你平时主要用什么开发工具？' })
    const live = app.overlay.locator('[data-testid="overlay-live"]')
    await expect(live).toBeVisible({ timeout: 20_000 })
    await expect(app.overlay.locator('[data-testid="overlay-card"]').first()).toBeVisible({
      timeout: 20_000
    })
    await expect.poll(turnCount, { timeout: 20_000 }).toBe(1)

    // 第二题：屏幕上该换成新题。答案上屏后提示板处于阅读锁定态，
    // 新追问会先排队（v2.0.20 的行为），所以这里按一次「切到排队中的新追问」。
    await sendToOverlay(app, 'asr:utterance', { text: '那你觉得它跟别的工具比优势在哪？' })
    await sendToOverlay(app, 'overlay:next-question', {})
    await expect.poll(turnCount, { timeout: 20_000 }).toBe(2)
    const questions = await app.overlay.evaluate(async () => {
      const sessions = await window.api.session.list()
      return sessions[0].turns.map((turn) => turn.question)
    })
    expect(questions[1]).toContain('优势')

    // 打开纠偏框 → 输入 → 回车
    const before = stub.requests.length
    await sendToOverlay(app, 'overlay:override-open', {})
    const box = app.overlay.locator('[data-testid="overlay-override-input"]')
    await expect(box).toBeVisible({ timeout: 10_000 })
    await expect(box).toHaveAttribute('placeholder', /我刚实际说了/)
    await box.fill('其实我用的是 Codex，主要拿它写脚本')
    await box.press('Enter')
    await expect(box).toBeHidden({ timeout: 10_000 })

    // 口述落到**上一题**（不是当前题），并标记为手动纠偏
    const turns = await app.overlay.evaluate(async () => {
      const sessions = await window.api.session.list()
      return sessions[0]?.turns.map((turn) => ({
        question: turn.question,
        spoken: turn.actualSpokenAnswer,
        truth: turn.truthSource
      }))
    })
    const corrected = turns.find((turn) => turn.spoken?.includes('Codex'))
    expect(corrected).toBeTruthy()
    expect(corrected?.question).toContain('工具')
    expect(corrected?.truth).toBe('manual_override')

    // 重刷这一题：又打了一次模型，且**真的带上了** ground_truth_override。
    // 这一条是整条链路的终点断言：前四步都对、但圆场段没进请求，功能等于没做。
    await expect.poll(() => stub.requests.length, { timeout: 15_000 }).toBeGreaterThan(before)
    const lastBody = JSON.stringify(stub.requests.at(-1)?.body ?? '')
    expect(lastBody).toContain('ground_truth_override')
    expect(lastBody).toContain('Codex')
  } finally {
    await app.close()
  }
})
