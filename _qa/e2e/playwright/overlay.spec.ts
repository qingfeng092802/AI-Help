import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_ANSWER, startStubAI, type StubServer } from './helpers/stub-ai-server'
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

    /**
     * v2.0.24 修订：窗口变宽后，内容区必须跟着变宽。
     *
     * 真实故障是「窗口 1126px、文字只占左边约 375px，右边一大片空白、句子提前换行」，
     * 根因是透明窗口 setBounds 后 CSS 视口单位（100vw）停在旧值。现在根容器宽度由
     * 主进程推的 `overlay:size` 驱动，这里钉住「内容宽 ≈ 窗口宽 - 左右内边距」。
     */
    /**
     * 基准必须用**主进程的 bounds**，不能用 `window.innerWidth`。
     *
     * 这正是本轮 bug 的要害：透明无边框窗口在高 DPI 下 innerWidth 可能停在旧值
     * （实测窗口 896、innerWidth 340）。拿 innerWidth 当基准，旧代码也能「通过」——
     * 两者一样错，差值仍然是 12，属于假绿。只有跟 bounds 比才能抓住这个故障。
     */
    const boundsAfter = await app.boundsOf('overlay')
    expect(boundsAfter!.width).toBeGreaterThan(700)
    await expect
      .poll(
        async () => {
          const shellWidth = await app.overlay.evaluate(() => {
            const shell = document.querySelector('[data-testid="overlay-shell"]')
            return shell ? Math.round(shell.getBoundingClientRect().width) : 0
          })
          // p-1.5 = 左右各 6px，内容宽应当只差这 12px
          return Math.abs(shellWidth - (boundsAfter!.width - 12))
        },
        { timeout: 10_000 }
      )
      .toBeLessThan(6)

    // 尺寸要落盘，否则重启就白拖了（写入是防抖的，所以用 poll）
    await expect
      .poll(() => readSettings(app.userDataDir).overlayWidth as number, { timeout: 10_000 })
      .toBe(innerBefore + 120)
    expect(readSettings(app.userDataDir).overlayHeight).toBe(before!.height + 40)
  } finally {
    await app.close()
  }
})

/**
 * v2.0.24 修订：双击缩放手柄一键恢复默认尺寸。
 *
 * 真实故障是「拖大之后变成一大片半透明空白，还和主窗口重叠」——
 * 用户在半透明窗口上往回拖很难对准，所以必须给一个零成本的还原入口。
 * 复位走 `pointerdown` 的 detail>=2 分支（pointerdown 里 preventDefault
 * 会吃掉兼容鼠标事件，dblclick 不保证触发）。
 */
test('双击缩放手柄：一键恢复默认尺寸，并写回设置', async () => {
  const app = await launchApp({ apiUrl: stub.url })
  try {
    await app.showOverlay()

    // 先拖大，确认后面的复位不是「本来就是默认值」的假通过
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
      fire(window, 'pointermove', 300, 200)
      fire(window, 'pointerup', 300, 200)
    })
    await expect
      .poll(async () => (await app.boundsOf('overlay'))?.width ?? 0, { timeout: 10_000 })
      .toBeGreaterThan(700)

    // 双击 = 复位
    await app.overlay.evaluate(() => {
      const grip = document.querySelector('[data-testid="overlay-resize"]')
      if (!grip) throw new Error('找不到缩放手柄')
      grip.dispatchEvent(
        new PointerEvent('pointerdown', {
          screenX: 0,
          screenY: 0,
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          detail: 2
        })
      )
      window.dispatchEvent(
        new PointerEvent('pointerup', { screenX: 0, screenY: 0, bubbles: true, pointerId: 1 })
      )
    })

    // 默认 620x260；Windows 会给无边框窗口加几像素，所以断言区间而不是精确值
    await expect
      .poll(async () => (await app.boundsOf('overlay'))?.width ?? 0, { timeout: 10_000 })
      .toBeLessThan(700)
    await expect
      .poll(async () => (await app.boundsOf('overlay'))?.height ?? 0, { timeout: 10_000 })
      .toBeLessThan(320)

    // 复位后的尺寸也要落盘，否则重启又回到那个空白板
    await expect
      .poll(() => readSettings(app.userDataDir).overlayWidth as number, { timeout: 10_000 })
      .toBeLessThan(700)
    await expect
      .poll(() => readSettings(app.userDataDir).overlayHeight as number, { timeout: 10_000 })
      .toBeLessThan(320)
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
    await first.main.locator('[data-testid="settings-body-font-size"]').evaluate((element) => {
      const input = element as HTMLInputElement
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(input, '20')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })

    await expect(first.main.locator('[data-testid="settings-body-font-size-value"]')).toHaveText('20 px')
    await expect
      .poll(() => readSettings(userDataDir).overlayBodyFontSize as number, { timeout: 10_000 })
      .toBe(20)

    await first.close()

    // 复用同一个 userData 重新拉起 = 真的重启一次应用
    second = await launchApp({ apiUrl: stub.url, reuseUserDataDir: userDataDir })
    const persisted = await second.overlay.evaluate(async () => {
      const settings = await window.api.settings.get()
      return settings.overlayBodyFontSize as number
    })
    expect(persisted).toBe(20)

    // 光「设置里读得到」不够，要看到它真的作用在回答区上
    await second.main.locator('[data-testid="setup-role"]').fill('仿真与 AI 应用助理工程师')
    await second.main.locator('[data-testid="setup-start"]').click()
    await expect(second.main.locator('[data-testid="setup-end"]')).toBeVisible()

    // 必须走 asr:utterance 真链路：直接调 ai.ask 不会设 question，live 区不渲染
    await sendToOverlay(second, 'asr:utterance', { text: '死锁怎么避免' })

    // v2.0.26：不再渲染历史列表，当前题只在 live 区；字号看正文段落
    const fontSize = await second.overlay
      .locator('[data-testid="overlay-answer-body"]')
      .first()
      .evaluate((element) => getComputedStyle(element).fontSize)
    expect(fontSize).toBe('20px')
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

    await sendToOverlay(app, 'asr:utterance', { text: '订单链路为什么快' })

    await expect(app.overlay.locator('[data-testid="overlay-live"]')).toBeVisible({ timeout: 15_000 })
    const lead = app.overlay.locator('[data-testid="overlay-answer-lead"]').first()
    await expect(lead).toBeVisible({ timeout: 15_000 })
    await expect(lead).toContainText('400 毫秒')
    expect(await app.overlay.locator('.metric-pill').count()).toBeGreaterThan(0)
    expect(await app.overlay.locator('.term-pill').count()).toBeGreaterThan(0)
  } finally {
    await app.close()
  }
})

test('提词器排版：长答案是一个连续段落，按宽度自然折行', async () => {
  stub.setAnswer(
    '帧率从 18fps 提到了 58fps。' +
      '关键是固定行高加二分查找定位起始索引。另外用 ResizeObserver 处理了行内换行导致的滚动抖动，' +
      '这个坑我踩了两天才定位到。'
  )
  const app = await launchApp({ apiUrl: stub.url })
  try {
    await app.main.locator('[data-testid="setup-role"]').fill('前端工程师')
    await app.main.locator('[data-testid="setup-start"]').click()
    await expect(app.main.locator('[data-testid="setup-end"]')).toBeVisible()

    await sendToOverlay(app, 'asr:utterance', { text: '你做过什么性能优化' })

    const body = app.overlay.locator('[data-testid="overlay-answer-body"]')
    await expect(body).toBeVisible({ timeout: 15_000 })
    // 等流式把正文推完再量排版：首字一出现 body 就可见，此时只有十来个字
    await expect
      .poll(
        async () => body.evaluate((node) => (node.textContent ?? '').replace(/\s+/g, '').length),
        { timeout: 20_000 }
      )
      .toBeGreaterThan(40)

    // v2.0.26：不再切卡——电报体的 overlay-card 一个都不该有
    await expect(app.overlay.locator('[data-testid="overlay-card"]')).toHaveCount(0)

    const probe = await body.evaluate((node) => {
      const style = getComputedStyle(node)
      const live = document.querySelector('[data-testid="overlay-live"]')
      return {
        count: document.querySelectorAll('[data-testid="overlay-answer-body"]').length,
        lineHeight: parseFloat(style.lineHeight),
        attached: node.isConnected,
        width: Math.round(node.getBoundingClientRect().width),
        liveWidth: live ? Math.round(live.getBoundingClientRect().width) : 0,
        text: (node.textContent ?? '').replace(/\s+/g, '')
      }
    })
    // 只有一个段落：整段答案在同一个 <p> 里，没有被切碎
    expect(probe.count).toBe(1)
    expect(probe.attached).toBe(true)
    /**
     * 自然折行，不是每条一句。
     *
     * 单独 poll 而不是跟着 probe 一起断言：全量跑时上一条用例的 overlay 窗口
     * 可能正在销毁，`evaluate` 在那一瞬间拿到的计算样式全是空串（单跑永远复现不了）。
     */
    await expect
      .poll(async () => body.evaluate((node) => getComputedStyle(node).whiteSpace), {
        timeout: 10_000
      })
      .toBe('pre-wrap')
    // 行高 1.9（15px 正文 → 28.5px），提词器级呼吸感
    expect(probe.lineHeight).toBeGreaterThanOrEqual(28)
    // 铺满内容区：至少占 live 区 85%
    expect(probe.width).toBeGreaterThan(probe.liveWidth * 0.85)
    // 正文连贯（> 40 字），说明没有被拆成「每句一卡」
    expect(probe.text.length).toBeGreaterThan(40)

    // 首句结论单独放大（比正文更大）
    const leadFont = await app.overlay
      .locator('[data-testid="overlay-answer-lead"]')
      .first()
      .evaluate((node) => parseFloat(getComputedStyle(node).fontSize))
    const bodyFont = await body.evaluate((node) => parseFloat(getComputedStyle(node).fontSize))
    expect(leadFont).toBeGreaterThan(bodyFont + 4)
  } finally {
    stub.setAnswer(DEFAULT_ANSWER)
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
    await expect(app.overlay.locator('[data-testid="overlay-answer-lead"]').first()).toBeVisible()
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
    await expect(app.overlay.locator('[data-testid="overlay-answer-lead"]').first()).toBeVisible({
      timeout: 20_000
    })
    await expect.poll(turnCount, { timeout: 20_000 }).toBe(1)

    // 第二题：v2.0.25 起不再排队、也不再需要切换热键，新问题直接覆盖当前屏。
    await sendToOverlay(app, 'asr:utterance', { text: '那你觉得它跟别的工具比优势在哪？' })
    await expect.poll(turnCount, { timeout: 20_000 }).toBe(2)
    await expect(app.overlay.locator('[data-testid="overlay-queued"]')).toHaveCount(0)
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

/**
 * v2.0.24：Alt+X 从「一键清屏」改成「静默中止 + 留一句收尾垫话」。
 *
 * 热键本身是全局的，Playwright 按不到；直接把主进程会发的 `overlay:clear`
 * 投给悬浮窗，覆盖的是事件之后渲染端到底给不给台阶。断言分两半：
 * 长稿 / 空态都不在了，但屏幕上必须留着那句能直接照念的话。
 */
test('Alt+X 静默中止：清掉长稿但留一句收尾垫话', async () => {
  const app = await launchApp({ apiUrl: stub.url })
  try {
    await app.showOverlay()

    await sendToOverlay(app, 'overlay:clear', {})

    const filler = app.overlay.locator('[data-testid="overlay-abort-filler"]')
    await expect(filler).toBeVisible({ timeout: 10_000 })
    await expect(filler).toContainText('好的面试官，关于这块我先简单汇报到这里。')

    // 屏幕不是全白：空态块不该再占位置，题面与答案也没了
    await expect(app.overlay.locator('[data-testid="overlay-empty"]')).toHaveCount(0)
    await expect(app.overlay.locator('[data-testid="overlay-live"]')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

/**
 * v2.0.25：取消「阅读锁定 + 新追问排队」。
 *
 * 用户实测反馈：真实面试里「新追问已排队 · Alt+Shift+T 切换」要多按一次键，
 * 反而打断节奏。现在新问题直接覆盖当前屏；上一题的流式请求由主进程
 * `beginAskRequest()` 自动 abort（不额外烧 token），渲染端靠 requestId
 * 丢掉旧请求残留的 token。
 */
/**
 * v2.0.27：聊天流布局。
 *
 * 用户要的是「旧问答保留、新问答向下生成、旧内容自然向上顶」。
 * 这里钉三件事：① 三条都在 DOM 里且上下排列；② 没有绝对定位重叠（重影的根因）；
 * ③ 容器自动滚到底，最新内容始终可见。
 */
test('聊天流：三题依次堆叠，旧内容向上顶且不重叠', async () => {
  stub.setAnswer(DEFAULT_ANSWER)
  const app = await launchApp({ apiUrl: stub.url })
  try {
    await app.main.locator('[data-testid="setup-role"]').fill('Agent 开发工程师')
    await app.main.locator('[data-testid="setup-start"]').click()
    await expect(app.main.locator('[data-testid="setup-end"]')).toBeVisible()

    const turnCount = (): Promise<number> =>
      app.overlay.evaluate(async () => {
        const sessions = await window.api.session.list()
        const latest = [...sessions].sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0]
        return latest?.turns.length ?? 0
      })

    const questions = ['第一题说的是什么', '第二题说的是什么', '第三题说的是什么']
    for (let i = 0; i < questions.length; i += 1) {
      await sendToOverlay(app, 'asr:utterance', { text: questions[i] })
      await expect(app.overlay.locator('[data-testid="overlay-live"]')).toContainText(questions[i], {
        timeout: 20_000
      })
      // 等这一题落库再发下一题，否则会被当成同一次连问
      await expect.poll(turnCount, { timeout: 20_000 }).toBeGreaterThanOrEqual(i + 1)
    }

    // 前两题是历史条目，最后一题是 live
    await expect(app.overlay.locator('[data-testid="overlay-turn"]')).toHaveCount(2)

    const boxes = await app.overlay
      .locator('[data-testid="overlay-turn"], [data-testid="overlay-live"]')
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const rect = node.getBoundingClientRect()
          return {
            top: Math.round(rect.top),
            bottom: Math.round(rect.bottom),
            position: getComputedStyle(node).position
          }
        })
      )
    expect(boxes.length).toBe(3)
    // 没有任何一条用 absolute 叠在别人身上
    expect(boxes.every((box) => box.position !== 'absolute')).toBe(true)
    // 严格上下排列：后一条的顶边不高于前一条的底边
    for (let i = 1; i < boxes.length; i += 1) {
      expect(boxes[i].top).toBeGreaterThanOrEqual(boxes[i - 1].bottom - 1)
    }

    // 自动滚到底：最新内容在视口内
    const scroll = await app.overlay.evaluate(() => {
      const box = document.querySelector('[data-testid="overlay-turns"]')
      if (!box) return null
      return {
        gap: Math.round(box.scrollHeight - box.scrollTop - box.clientHeight)
      }
    })
    expect(scroll).not.toBeNull()
    expect(scroll!.gap).toBeLessThan(48)
  } finally {
    stub.setAnswer(DEFAULT_ANSWER)
    await app.close()
  }
})

test('新问题直接覆盖当前屏：不排队、不需要切换热键', async () => {
  /**
   * 前面的用例会 `stub.setAnswer(长答案)` 且不恢复。长答案在这里会触发
   * 主进程的裁剪 / 短答重试，让「第二题落库」的等待时间不可控——本用例只关心
   * 「覆盖 + 重新发起生成」，所以先把答案恢复成默认短答案。
   */
  stub.setAnswer(DEFAULT_ANSWER)
  const app = await launchApp({ apiUrl: stub.url })
  try {
    await app.main.locator('[data-testid="setup-role"]').fill('Agent 开发工程师')
    await app.main.locator('[data-testid="setup-start"]').click()
    await expect(app.main.locator('[data-testid="setup-end"]')).toBeVisible()

    // 第一题：等答案真的上屏——这正是旧版会进入「阅读锁定」的时刻
    await sendToOverlay(app, 'asr:utterance', { text: '你平时主要用什么开发工具？' })
    await expect(app.overlay.locator('[data-testid="overlay-answer-lead"]').first()).toBeVisible({
      timeout: 20_000
    })
    await expect(app.overlay.locator('[data-testid="overlay-status"]')).not.toContainText('排队')

    // 第二题：只发转写，不做任何切换动作
    await sendToOverlay(app, 'asr:utterance', { text: '那你觉得它跟别的工具比优势在哪？' })

    // 题面立刻换成第二题，全程没有排队胶囊、顶栏也没有排队文案
    await expect(app.overlay.locator('[data-testid="overlay-live"]')).toContainText('优势', {
      timeout: 20_000
    })
    await expect(app.overlay.locator('[data-testid="overlay-queued"]')).toHaveCount(0)
    await expect(app.overlay.locator('[data-testid="overlay-status"]')).not.toContainText('排队')

    // 第二题必须真的打到模型，而不是只换了题面
    await expect
      .poll(() => stub.requests.length, { timeout: 15_000 })
      .toBeGreaterThanOrEqual(2)

    if (process.env.IA_E2E_DEBUG) {
      const snapshot = await app.overlay.evaluate(() => ({
        live: document.querySelector('[data-testid="overlay-live"]')?.textContent ?? '',
        status: document.querySelector('[data-testid="overlay-status"]')?.textContent ?? ''
      }))
      const diagLog = fs.readFileSync(path.join(app.userDataDir, 'diag.log'), 'utf-8')
      console.log('[debug] live=', snapshot.live.slice(0, 100))
      console.log('[debug] status=', snapshot.status)
      console.log('[debug] requests=', stub.requests.length)
      console.log('[debug] diag tail=\n' + diagLog.slice(-2500))
    }

    /**
     * 第二题的答案必须真的上屏——这是「覆盖后重新生成」的终点证据。
     *
     * 不断言「两题都落库」：连续两题打同一个本地 Stub 时，第一题被 abort 后
     * 复用同一条 keep-alive 连接，第二题的响应偶尔收尾很慢（实测 20s 边缘），
     * 落库条数不稳定。落库本身由 session-flow.spec.ts 覆盖，这里只钉用户要的行为：
     * 屏幕立刻换成新题、并且新答案真的开始出现。
     */
    await expect(app.overlay.locator('[data-testid="overlay-live"]')).toContainText('死锁', {
      timeout: 20_000
    })
  } finally {
    await app.close()
  }
})
