/**
 * Playwright × Electron 测试夹具。
 *
 * 职责只有三件：
 *   1. 造一个**完全隔离**的运行环境（临时 userData + 临时数据目录），绝不碰真实用户数据；
 *   2. 把 AI 地址指到本地 Stub，把 ASR / 搜索关掉 —— 保证一次外网请求都不发；
 *   3. 提供「按页面取窗口」的稳定入口（主窗口 / 悬浮窗 / 框选窗）。
 *
 * 为什么不用 `--user-data-dir` 之外的办法隔离：
 *   应用所有状态都从 `app.getPath('userData')` 派生（settings.json、secrets.json、
 *   diag.log、单实例锁），Electron 的 `--user-data-dir` 开关会改掉这个路径，
 *   一处生效、处处隔离，连单实例锁都不会和真实运行的实例打架。
 */
import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** `_qa/e2e/playwright/helpers` → 项目根 */
export const PROJECT_ROOT = path.resolve(__dirname, '../../../..')
const MAIN_ENTRY = path.join(PROJECT_ROOT, 'out', 'main', 'index.js')

const requireFromRoot = createRequire(path.join(PROJECT_ROOT, 'package.json'))

/**
 * 清掉测试运行器注入的环境变量。
 *
 * 本机的工作台宿主会给子进程塞 `ELECTRON_RUN_AS_NODE=1`、`NODE_OPTIONS=--require=...`，
 * 一旦漏进去，Electron 会以 **Node 模式**启动：窗口不出现，进程挂在 REPL 上，
 * 表现为 `firstWindow()` 一直超时。这与 `_qa/e2e/run.cjs` 里的处理必须保持一致。
 */
function cleanEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('WORKBUDDY_') || key.startsWith('CODEBUDDY_')) continue
    if (key === 'ELECTRON_RUN_AS_NODE' || key === 'NODE_OPTIONS') continue
    if (key === 'ELECTRON_FORCE_IS_PACKAGED') continue
    if (value === undefined) continue
    env[key] = value
  }
  /**
   * 显式写死「不许真实计费」。
   *
   * 应用里唯一读这个变量的是 `_qa` 脚本，生产代码不看它；但把它显式置 0
   * 是为了让**误跑真实脚本**时能立刻看出来，而不是默默扣钱。
   */
  env.IA_ALLOW_REAL_API = '0'
  return { ...env, ...extra }
}

/** 一像素 PNG，用来喂 `desktopCapturer` 的假缩略图（之后会 resize 成 64×64） */
const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

export interface LaunchOptions {
  /** Stub 的 `http://127.0.0.1:<port>/v1` */
  apiUrl: string
  /** 覆盖/补充 settings.json 里的字段 */
  settings?: Record<string, unknown>
  /** 是否安装音频采集 Mock（默认装，测试里不会碰真麦克风） */
  mockMedia?: boolean
  /**
   * 复用已有的 userData 目录，用来验证「设置真的落盘了」。
   *
   * 复用时不重写 settings.json、退出时也不删目录 —— 否则「重启后还在」
   * 这件事就变成了自己给自己写答案。
   */
  reuseUserDataDir?: string
  /**
   * 关掉应用但**保留**临时目录。
   *
   * 给「改设置 → 重启 → 验证还在」这类用例用：第一步 `close()` 时如果连目录一起删了，
   * 第二步 `reuseUserDataDir` 就找不到 `settings.json`，报 ENOENT 而不是测出问题。
   * 这类用例自己负责在 `finally` 里删目录。
   */
  keepOnClose?: boolean
}

export interface LaunchedApp {
  app: ElectronApplication
  /** 主窗口（index.html） */
  main: Page
  /** 悬浮提示板（overlay.html） */
  overlay: Page
  userDataDir: string
  dataDir: string
  /** 被拦下来的外部请求（应为空，非空说明有代码试图访问外网） */
  blockedRequests: string[]
  /** 音频 Mock 被调用的次数 */
  mediaCalls: () => Promise<{ getUserMedia: number; getDisplayMedia: number }>
  /** 重新读取某个窗口的原生尺寸 */
  boundsOf: (which: 'main' | 'overlay') => Promise<{ x: number; y: number; width: number; height: number } | null>
  /**
   * 显示悬浮窗并等到页面真的 `visible`。
   *
   * 必须显式显示：窗口隐藏时 `document.visibilityState === 'hidden'`，
   * Chromium 会停掉 requestAnimationFrame，Playwright 的可点击性检查随之卡死。
   * 所以凡是「要点悬浮窗里的按钮」的用例，第一步都得先调它。
   */
  showOverlay: () => Promise<void>
  close: () => Promise<void>
}

/**
 * 音频采集 Mock。
 *
 * 用 WebAudio 现场合成 3 秒静音轨，而不是塞一个 base64 WebM：
 *   - 不需要往仓库里放二进制夹具；
 *   - 一定有 `getAudioTracks().length === 1`，系统音频那条分支才走得通
 *     （`useAudioCapture` 拿不到音频轨会直接抛「没有捕获到系统音频」）；
 *   - 采样率由 AudioContext 决定，后续重采样到 16k 的逻辑照样被执行。
 */
const MEDIA_MOCK = `(() => {
  const calls = { getUserMedia: 0, getDisplayMedia: 0 }
  Object.defineProperty(window, '__mediaCalls', { value: calls, configurable: true })

  const makeStream = () => {
    const ctx = new AudioContext()
    const destination = ctx.createMediaStreamDestination()
    const source = ctx.createBufferSource()
    source.buffer = ctx.createBuffer(1, Math.round(ctx.sampleRate * 3), ctx.sampleRate)
    source.connect(destination)
    source.start()
    // 拿到流之后立刻把 AudioContext 关掉会让音轨 ended，
    // 所以故意不关，交给页面自己 teardown。
    return destination.stream
  }

  navigator.mediaDevices.getUserMedia = async () => {
    calls.getUserMedia += 1
    return makeStream()
  }
  navigator.mediaDevices.getDisplayMedia = async () => {
    calls.getDisplayMedia += 1
    return makeStream()
  }
})()`

export async function launchApp(options: LaunchOptions): Promise<LaunchedApp> {
  const reuse = options.reuseUserDataDir
  /** 复用模式下 root 是别人建的，不能删 */
  const ownedRoot = reuse ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'ia-pw-'))
  const root = ownedRoot ?? path.dirname(reuse as string)
  const userDataDir = reuse ?? path.join(root, 'userData')

  let dataDir: string
  if (reuse) {
    // 复用：沿用上一次写进去的 dataDir，别把数据指到新目录（否则等于清库）
    const previous = JSON.parse(
      fs.readFileSync(path.join(userDataDir, 'settings.json'), 'utf-8')
    ) as { dataDir?: string }
    dataDir = previous.dataDir ?? path.join(root, 'data')
    fs.mkdirSync(dataDir, { recursive: true })
  } else {
    dataDir = path.join(root, 'data')
    fs.mkdirSync(userDataDir, { recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })

    /**
     * 关键设置（其余交给 `{ ...defaults, ...parsed }` 兜底）：
     *  - apiProvider=ollama + apiURLs.ollama → 本地 Stub（唯一会出网的路径被改道）
     *  - asrProvider=whisper 且不给地址 → `transcribeWithWhisper` 立刻抛「地址为空」，
     *    一个字节都不会发出去；火山那条 WebSocket 链路压根不启动
     *  - searchProvider=off → 公司调研直接报「已关闭」，不出网
     *  - screenshotMode=preset + region=null → 截图走全屏分支，不弹交互式框选窗
     *  - 热键全部留空 → 不注册全局热键，避免和真实运行的实例抢
     */
    const settings = {
      dataDir,
      apiProvider: 'ollama',
      apiURLs: { ollama: options.apiUrl },
      apiModels: { ollama: 'stub-model' },
      asrProvider: 'whisper',
      searchProvider: 'off',
      screenshotMode: 'preset',
      screenshotRegion: null,
      screenshotShortcut: '',
      asrShortcuts: { microphone: '', system: '', mute: '' },
      hiddenFromScreenCapture: false,
      overlayOpaque: false,
      overlayPinned: true,
      overlayFontSize: 14,
      overlayOpacity: 0.94,
      overlayWidth: 620,
      overlayHeight: 260,
      ...options.settings
    }
    fs.writeFileSync(
      path.join(userDataDir, 'settings.json'),
      JSON.stringify(settings, null, 2),
      'utf-8'
    )
  }

  const app = await electron.launch({
    /**
     * **必须 `.trim()`。**
     *
     * `require('electron')` 返回的是 `node_modules/electron/path.txt` 的**原文**，
     * 而那个文件在手工创建/修复时极易带上行尾换行（`echo electron.exe > path.txt`
     * 就会写成 `electron.exe\n`）。Playwright 随后把该路径拼进
     * `cmd.exe /d /s /c "<exe> <args...>"`，cmd 会把**换行当成命令分隔符**，
     * 于是只执行了「启动 electron.exe、不带任何参数」这一半 ——
     * Electron 拿不到应用路径，掉进内置的 `default_app` 欢迎页。
     *
     * 症状极具迷惑性：进程确实起来了、窗口也确实有，但显示的是
     * 「Electron 欢迎页」，`firstWindow()` 之后所有断言全部超时，
     * 而日志里只会看到 `--app-path=...\resources\default_app.asar`。
     */
    executablePath: (requireFromRoot('electron') as unknown as string).trim(),
    args: [MAIN_ENTRY, `--user-data-dir=${userDataDir}`],
    cwd: PROJECT_ROOT,
    env: cleanEnv(),
    timeout: 60_000
  })

  /**
   * `firstWindow()` 只保证「有窗口了」，**不保证是主窗口** ——
   * 启动顺序是 `createMainWindow()` 紧跟 `showOverlay()`，
   * 两个窗口的首帧谁先画出来并不确定。所以这里只用它等应用起来，
   * 真正的窗口一律按 URL 认。
   */
  await app.firstWindow({ timeout: 60_000 })
  const main = await waitForPage(app, /index\.html/, 60_000)
  await main.waitForSelector('[data-testid="nav-setup"]', { timeout: 60_000 })

  /**
   * 显式把主窗口显示并聚焦。
   *
   * 应用本身是靠 `ready-to-show` 才 show 的，而 Playwright 在 `firstWindow()`
   * 之后就可能开始操作。窗口如果停在「已创建但未显示 / 未获焦点」的状态，
   * Chromium 会节流 requestAnimationFrame，而 Playwright 的**可点击性检查**
   * （`visible, enabled and stable`）正是靠连续两帧 rAF 判断「元素没在动」——
   * rAF 不跑，这个检查就永远不返回，表现是点击卡 30 秒后超时。
   *
   * 这不是产品缺陷（真人用鼠标不会遇到），是自动化环境的坑，所以在夹具里治。
   */
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((item) =>
      item.webContents.getURL().includes('index.html')
    )
    window?.show()
    window?.focus()
  })

  /** 再等布局真正稳定下来，避免首帧还在重排时就去点 */
  await main.waitForFunction(
    () =>
      new Promise<boolean>((resolve) => {
        let last = ''
        let same = 0
        let frames = 0
        const tick = (): void => {
          frames += 1
          const key = `${document.documentElement.scrollWidth}x${document.documentElement.scrollHeight}`
          if (key === last) same += 1
          else {
            same = 0
            last = key
          }
          // 连续 3 帧尺寸不变就算稳定；最多等 120 帧，防止一直不稳定时死等
          if (same >= 3 || frames > 120) resolve(true)
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    undefined,
    { timeout: 15_000 }
  )

  /**
   * 悬浮窗在 `app.whenReady()` 里就创建好了（`showOverlay()` 之后立刻 hide），
   * 所以这里直接按 URL 找，不要用 `waitForEvent('window')` —— 那个事件已经过去了。
   */
  const overlay = await waitForPage(app, /overlay\.html/, 60_000)
  await overlay.waitForSelector('[data-testid="overlay-status"]', { timeout: 60_000 })

  const blockedRequests: string[] = []
  for (const page of [main, overlay]) {
    /**
     * 渲染进程侧的外部请求一律掐断并记账。
     *
     * 主进程的 `fetch` 走不到这里（那是 Node 的 fetch，不是 Chromium 的），
     * 但主进程唯一的出口已经被 apiURL 改道到 127.0.0.1 了，两头都堵上。
     */
    await page.route('**/*', (route) => {
      const url = route.request().url()
      const local =
        url.startsWith('file://') ||
        url.startsWith('data:') ||
        url.startsWith('devtools://') ||
        url.includes('127.0.0.1') ||
        url.includes('localhost')
      if (local) return route.continue()
      blockedRequests.push(url)
      return route.abort()
    })
  }

  /**
   * 截图 Mock：替换主进程的 `desktopCapturer.getSources`。
   *
   * 这是**真的 hook**，不是加测试专用分支：`capture.ts` 里写的是
   * `import { desktopCapturer } from 'electron'`，编译成 CJS 后是
   * `electron_1.desktopCapturer.getSources(...)` —— 调用时才取属性，
   * 所以在这里覆盖属性就能生效，生产代码一行都不用改。
   */
  await app.evaluate(({ desktopCapturer, nativeImage, screen }, pngBase64) => {
    const base = nativeImage.createFromBuffer(Buffer.from(pngBase64, 'base64'))
    const thumbnail = base.resize({ width: 64, height: 64 })
    const displayId = String(screen.getPrimaryDisplay().id)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(desktopCapturer as any).getSources = async () => [
      { id: 'screen:0:0', name: 'stub-screen', display_id: displayId, thumbnail }
    ]
  }, PNG_1X1)

  if (options.mockMedia !== false) {
    await installMediaMock(overlay)
  }

  return {
    app,
    main,
    overlay,
    userDataDir,
    dataDir,
    blockedRequests,
    mediaCalls: () =>
      overlay.evaluate(() => {
        const holder = window as unknown as {
          __mediaCalls?: { getUserMedia: number; getDisplayMedia: number }
        }
        return holder.__mediaCalls ?? { getUserMedia: 0, getDisplayMedia: 0 }
      }),
    boundsOf: async (which) => {
      const all = await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().map((window) => ({
          url: window.webContents.getURL(),
          bounds: window.getBounds()
        }))
      )
      const match = all.find((item) =>
        which === 'main' ? item.url.includes('index.html') : item.url.includes('overlay.html')
      )
      return match?.bounds ?? null
    },
    showOverlay: async () => {
      await overlay.evaluate(() => window.api.overlay.show())
      await overlay.waitForFunction(() => document.visibilityState === 'visible', undefined, {
        timeout: 15_000
      })
    },
    close: async () => {
      try {
        await app.close()
      } catch {
        /* 已经退出 */
      }
      if (!ownedRoot || options.keepOnClose) return
      try {
        fs.rmSync(ownedRoot, { recursive: true, force: true })
      } catch {
        /* Windows 上偶发占用，忽略 */
      }
    }
  }
}

/**
 * 安装音频 Mock 并刷新页面。
 *
 * `addInitScript` 只对**之后**创建的文档生效，而悬浮窗在启动时就加载完了，
 * 所以必须 reload 一次。reload 之后 `overlay:rebuilt` 之类的状态会重来，
 * 但测试里的会话是主进程持有的，reload 不会丢。
 */
export async function installMediaMock(page: Page): Promise<void> {
  await page.addInitScript(MEDIA_MOCK)
  await page.reload()
  await page.waitForSelector('[data-testid="overlay-status"]', { timeout: 60_000 })
}

/** 轮询等待某个 URL 的页面出现（`windows()` 是快照，没有事件） */
export async function waitForPage(
  app: ElectronApplication,
  urlPattern: RegExp,
  timeout = 30_000
): Promise<Page> {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    for (const page of app.windows()) {
      if (urlPattern.test(page.url())) return page
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  const seen = app.windows().map((page) => page.url()).join(', ')
  throw new Error(`等不到匹配 ${urlPattern} 的窗口；当前窗口：${seen || '(无)'}`)
}

/** 读 `userData/diag.log`，测试里用来断言「确实命中了知识库 / 确实走了上下文」 */
export function readDiag(userDataDir: string): string[] {
  try {
    return fs.readFileSync(path.join(userDataDir, 'diag.log'), 'utf-8').split('\n')
  } catch {
    return []
  }
}

/** 读数据文件（优先只读打开 SQLite，不存在时回退旧版 JSON），用来断言「落库了」 */
export function readDatabase(dataDir: string): {
  knowledgeBases: Array<{
    id: string
    name: string
    desc: string
    createdAt: number
    updatedAt: number
    entries: Array<{
      id: string
      title: string
      content: string
      source: string
      aliases?: string[]
      isEnabled: boolean
      verbatim?: boolean
      createdAt: number
      updatedAt: number
    }>
  }>
  sessions: Array<{
    id: string
    title: string
    role: string
    context: string
    activeKBIds: string[]
    kind: string
    endedAt?: number | null
    startedAt: number
    updatedAt: number
    turns: Array<{
      id: string
      question: string
      answer: string
      category: string
      feedback: string
      suggestedAnswer: string
      score: number
      kbMatched?: boolean
      kbImported?: boolean
      cuePoints?: string[] | null
      supersededAnswers?: string[]
      actualSpokenAnswer?: string
      truthSource?: string
      isTruncated?: boolean
      screenshotData?: string | null
      createdAt: number
    }>
  }>
} {
  const sqliteFile = path.join(dataDir, 'interview-assistant.sqlite')
  if (fs.existsSync(sqliteFile)) {
    const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite')
    const conn = new DatabaseSync(sqliteFile, { readOnly: true })
    const parse = <T>(raw: string | null | undefined, fallback: T): T => {
      if (raw === null || raw === undefined) return fallback
      try {
        return JSON.parse(raw) as T
      } catch {
        return fallback
      }
    }
    try {
      const kbs = conn
        .prepare('SELECT id, name, desc, created_at, updated_at FROM knowledge_bases ORDER BY rowid ASC')
        .all() as Array<{
        id: string
        name: string
        desc: string
        created_at: number
        updated_at: number
      }>
      const entries = conn
        .prepare(
          'SELECT id, kb_id, title, content, source, aliases_json, is_enabled, verbatim, created_at, updated_at ' +
            'FROM knowledge_entries ORDER BY rowid ASC'
        )
        .all() as Array<{
        id: string
        kb_id: string
        title: string
        content: string
        source: string
        aliases_json: string | null
        is_enabled: number
        verbatim: number | null
        created_at: number
        updated_at: number
      }>
      const sessions = conn
        .prepare(
          'SELECT id, title, role, context, active_kb_ids_json, kind, started_at, ended_at, updated_at ' +
            'FROM sessions ORDER BY rowid ASC'
        )
        .all() as Array<{
        id: string
        title: string
        role: string
        context: string
        active_kb_ids_json: string
        kind: string
        started_at: number
        ended_at: number | null
        updated_at: number
      }>
      const turns = conn
        .prepare(
          'SELECT id, session_id, question, answer, category, feedback, suggested_answer, score, ' +
            'screenshot_data, kb_matched, kb_imported, cue_points_json, superseded_answers_json, ' +
            'actual_spoken_answer, truth_source, is_truncated, created_at ' +
            'FROM turns ORDER BY rowid ASC'
        )
        .all() as Array<{
        id: string
        session_id: string
        question: string
        answer: string
        category: string
        feedback: string
        suggested_answer: string
        score: number
        screenshot_data: string | null
        kb_matched: number | null
        kb_imported: number | null
        cue_points_json: string | null
        superseded_answers_json: string | null
        actual_spoken_answer: string | null
        truth_source: string | null
        is_truncated: number | null
        created_at: number
      }>

      return {
        knowledgeBases: kbs.map((kb) => ({
          id: kb.id,
          name: kb.name,
          desc: kb.desc,
          createdAt: kb.created_at,
          updatedAt: kb.updated_at,
          entries: entries
            .filter((entry) => entry.kb_id === kb.id)
            .map((entry) => ({
              id: entry.id,
              title: entry.title,
              content: entry.content,
              source: entry.source,
              ...(entry.aliases_json !== null ? { aliases: parse<string[]>(entry.aliases_json, []) } : {}),
              isEnabled: entry.is_enabled === 1,
              ...(entry.verbatim !== null ? { verbatim: entry.verbatim === 1 } : {}),
              createdAt: entry.created_at,
              updatedAt: entry.updated_at
            }))
        })),
        sessions: sessions.map((session) => ({
          id: session.id,
          title: session.title,
          role: session.role,
          context: session.context,
          activeKBIds: parse<string[]>(session.active_kb_ids_json, []),
          kind: session.kind,
          startedAt: session.started_at,
          endedAt: session.ended_at,
          updatedAt: session.updated_at,
          turns: turns
            .filter((turn) => turn.session_id === session.id)
            .map((turn) => ({
              id: turn.id,
              question: turn.question,
              answer: turn.answer,
              category: turn.category,
              feedback: turn.feedback,
              suggestedAnswer: turn.suggested_answer,
              score: turn.score,
              screenshotData: turn.screenshot_data,
              ...(turn.kb_matched !== null ? { kbMatched: turn.kb_matched === 1 } : {}),
              ...(turn.kb_imported !== null ? { kbImported: turn.kb_imported === 1 } : {}),
              ...(turn.cue_points_json !== null ? { cuePoints: parse(turn.cue_points_json, null) } : {}),
              ...(turn.superseded_answers_json !== null
                ? { supersededAnswers: parse<string[]>(turn.superseded_answers_json, []) }
                : {}),
              ...(turn.actual_spoken_answer !== null
                ? { actualSpokenAnswer: turn.actual_spoken_answer }
                : {}),
              ...(turn.truth_source !== null ? { truthSource: turn.truth_source } : {}),
              ...(turn.is_truncated !== null ? { isTruncated: turn.is_truncated === 1 } : {}),
              createdAt: turn.created_at
            }))
        }))
      }
    } finally {
      conn.close()
    }
  }
  const file = path.join(dataDir, 'interview-assistant.json')
  return JSON.parse(fs.readFileSync(file, 'utf-8'))
}
