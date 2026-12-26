import { contextBridge, ipcRenderer } from 'electron'
import { ALLOWED_IPC_EVENTS, type IpcEventMap, type IpcInvokeMap } from '../shared/ipcContract'
import type { UpdaterState } from '../shared/updaterState'

/**
 * 预加载脚本：把主进程能力以白名单方式暴露给渲染进程。
 * 保持 contextIsolation，渲染进程拿不到 Node 能力，也拿不到 API Key 明文。
 */

function invoke<K extends keyof IpcInvokeMap, T = IpcInvokeMap[K]['return']>(
  channel: K,
  ...args: IpcInvokeMap[K]['args']
): Promise<T> {
  return ipcRenderer.invoke(channel, ...args) as Promise<T>
}

/** 主进程广播更新状态的通道，必须与 main/updater.ts 保持一致 */
const UPDATER_STATE_CHANNEL = 'updater:state'

const api = {
  /* ------------------------------ 设置 ------------------------------ */
  settings: {
    get: () => invoke('settings:get'),
    patch: (patch: Record<string, unknown>) => invoke('settings:patch', patch),
    setApiKey: (provider: string, key: string) => invoke('settings:setApiKey', provider, key),
    setAsrCredential: (name: string, value: string) =>
      invoke('settings:setAsrCredential', name, value),
    getAsrCredentialMasked: (name: string) => invoke('settings:getAsrCredentialMasked', name),
    /**
     * 通用密钥读写。通道名里带 asr 是历史原因（最早只给语音识别用），
     * 实际就是 SecretStore 的 get/set，搜索 Key 也走这里。
     * 不改通道名是因为 ASR 那边有 17 处调用，改名纯属自找麻烦。
     */
    setSecret: (name: string, value: string) => invoke('settings:setAsrCredential', name, value),
    getSecretMasked: (name: string) => invoke('settings:getAsrCredentialMasked', name),
    chooseDataDir: () => invoke('settings:chooseDataDir'),
    clearAllData: () => invoke('settings:clearAllData'),
    exportBackup: () => invoke('settings:exportBackup'),
    importBackup: () => invoke('settings:importBackup')
  },

  /* ------------------------------ AI ------------------------------ */
  ai: {
    /**
     * Alt+X 静默中止：掐断当前在途生成并留收尾垫话。正式包里主进程全局热键也会直接 abort，
     * 这条通道给可聚焦窗口的 keydown 兜底用，两条路径都广播 overlay:clear。
     */
    abort: () => invoke('ai:abort'),
    testConnection: (provider?: string) => invoke('ai:testConnection', provider),
    // 注意：没有 `stream`。裸流式通道允许渲染进程自带 systemPrompt 直调模型，
    // 绕过主进程的单飞与取消机制（结束面试也停不下来，会跑满 120 秒继续烧 token），
    // 且渲染进程零调用方 —— 已删除。请用 ask / askScreenshot。
    ask: (payload: {
      requestId: string
      sessionId: string
      question: string
      saveTurn?: boolean
      /** 硬字数上限：目前只有 Alt+4 极简重述用（≤50 字） */
      charBudget?: number
      /** 跳过速答卡/逐字稿短路：重述的题面里带着上一段答案，会被误命中 */
      skipShortcuts?: boolean
    }) => invoke('ai:ask', payload),
    /**
     * Alt+E 纠偏：把「我刚才实际说的是什么」写到指定那一轮的双轨事实里。
     * `turnId` 省略时退化为「最后一轮」。返回 `{ ok, turnId?, question?, error? }`；
     * 写完后调用方要重刷当前追问。
     */
    overrideLastSpoken: (payload: { sessionId: string; text: string; turnId?: string }) =>
      invoke('ai:overrideLastSpoken', payload),
    askScreenshot: (payload: {
      requestId: string
      sessionId: string
      imageDataUrl?: string
      images?: string[]
      question?: string
      mode?: 'solve' | 'debug'
      saveTurn?: boolean
    }) => invoke('ai:askScreenshot', payload),
    researchCompany: (payload: { companyName?: string; url?: string }) =>
      invoke('ai:researchCompany', payload),
    prepPlan: (payload: { role?: string; jd?: string; company?: string; kbIds?: string[] }) =>
      invoke('ai:prepPlan', payload),
    generateIntro: (payload: { jd?: string; resume?: string; activeKBIds?: string[] }) =>
      invoke('ai:generateIntro', payload),
    analyzeResume: (payload: { resume?: string; jd?: string; role?: string }) =>
      invoke('ai:analyzeResume', payload),
    /** 简历 PDF → 纯文本（字节走 IPC，不依赖文件路径：Electron 已移除 File.path） */
    extractResumePdf: (payload: { name: string; data: Uint8Array }) =>
      invoke('resume:extractPdf', payload)
  },

  /* ------------------------------ 知识库 ------------------------------ */
  kb: {
    list: () => invoke('kb:list'),
    create: (name: string, desc: string) => invoke('kb:create', name, desc),
    update: (id: string, patch: { name?: string; desc?: string }) => invoke('kb:update', id, patch),
    remove: (id: string) => invoke('kb:delete', id),
    addEntry: (kbId: string, input: { title: string; content: string; source?: string }) =>
      invoke('kb:addEntry', kbId, input),
    updateEntry: (
      kbId: string,
      entryId: string,
      patch: {
        title?: string
        content?: string
        aliases?: string[]
        isEnabled?: boolean
        verbatim?: boolean
      }
    ) => invoke('kb:updateEntry', kbId, entryId, patch),
    deleteEntry: (kbId: string, entryId: string) => invoke('kb:deleteEntry', kbId, entryId),
    importFiles: (kbId: string) => invoke('kb:importFiles', kbId),
    // 注意：没有 `importPaths`。按任意本地路径导入等于把「渲染进程执行权」
    // 兑换成「读任意本地文件」，而它零调用方 —— 已删除。用 importFiles（路径由对话框决定）。
    importUrl: (kbId: string, url: string) => invoke('kb:importUrl', kbId, url)
  },

  /* ------------------------------ 内置资料 ------------------------------ */
  presets: {
    /** 只返回摘要；正文留在主进程，按需读取 */
    list: () => invoke('presets:list')
  },

  /* ------------------------------ 会话 ------------------------------ */
  session: {
    list: () => invoke('session:list'),
    create: (input: {
      title: string
      role?: string
      context?: string
      activeKBIds?: string[]
      kind?: 'formal' | 'mock'
    }) => invoke('session:create', input),
    update: (id: string, patch: Record<string, unknown>) => invoke('session:update', id, patch),
    /**
     * 结束一场面试：标记结束 + 停掉语音识别 + 中止在途生成，
     * 并广播 `session:ended` 让提示板自行收尾（停采集、清引用、收起自己）。
     * 结束面试请一律走这里，不要用 `update({ endedAt })` —— 那样不会停识别。
     */
    end: (id: string) => invoke('session:end', id),
    remove: (id: string) => invoke('session:delete', id),
    addTurn: (
      sessionId: string,
      input: { question: string; answer: string; speakerLabel?: string }
    ) => invoke('session:addTurn', sessionId, input),
    updateTurn: (sessionId: string, turnId: string, patch: Record<string, unknown>) =>
      invoke('session:updateTurn', sessionId, turnId, patch),
    deleteTurn: (sessionId: string, turnId: string) =>
      invoke('session:deleteTurn', sessionId, turnId),
    /** 按需读取某轮次的截图（data: URL；截图已外置为文件，JSON 里只存相对路径） */
    getScreenshot: (turnId: string) => invoke('session:getScreenshot', turnId),
    /**
     * 导出这一场面试。路径由主进程弹保存对话框选，渲染进程只决定格式。
     * 截图会一并复制到与导出文件同级的 `<文件名>.assets/` 目录。
     */
    exportRecord: (sessionId: string, format: 'md' | 'txt' | 'json') =>
      invoke('session:export', { sessionId, format })
  },

  /* ------------------------------ 模拟面试 ------------------------------ */
  mock: {
    /**
     * 开始一场模拟面试：出题 + 建会话 + 把题目落成待作答的轮次。
     * 题目在库里就是一轮 turn（answer 为空），所以切页面 / 重启都不会丢进度。
     */
    start: (payload: {
      role: string
      context?: string
      activeKBIds?: string[]
      count?: number
      difficulty?: 'easy' | 'normal' | 'hard'
      customQuestions?: string[]
    }) => invoke('mock:start', payload),
    /**
     * 给一道题打分。答案先落库再评分——评分失败时返回
     * `{ ok: false, savedAnswer: true }`，用户的作答不会丢。
     */
    evaluate: (payload: { sessionId: string; turnId: string; answer: string }) =>
      invoke('mock:evaluate', payload),
    /** 动态追问：基于这一题的回答再追一句，成功则追加一轮 */
    followup: (payload: { sessionId: string; turnId: string }) => invoke('mock:followup', payload),
    /** 整场总评，并结束这场模拟面试 */
    summary: (sessionId: string) => invoke('mock:summary', sessionId)
  },

  /* ------------------------------ 语音识别 ------------------------------ */
  asr: {
    start: (payload: { provider: string; audioSource: string }) => invoke('asr:start', payload),
    stop: () => invoke('asr:stop'),
    testConnection: (provider: string) => invoke('asr:testConnection', provider),
    /** 推送 16k / 单声道 / PCM16 音频（ArrayBuffer，走 send 不阻塞） */
    pushAudio: (buffer: ArrayBuffer) => ipcRenderer.send('asr:pushAudio', buffer),
    /** 双路电平（v0），只用于说话人判定 */
    pushEnergy: (payload: { micDb: number; systemDb: number }) =>
      ipcRenderer.send('asr:pushEnergy', payload),
    /** 自答内容过滤档位：off | relaxed | standard | strict */
    setAnswerFilterLevel: (level: string) => invoke('asr:setAnswerFilterLevel', level),
    /**
     * 旁听通道（候选人麦克风）开关。
     * 只写内存上下文，不触发回答、不落库；关掉即清空。
     */
    setCandidateContext: (enabled: boolean) => invoke('asr:setCandidateContext', enabled),
    /** 推送旁听通道音频（16k / 单声道 / PCM16） */
    pushCandidateAudio: (buffer: ArrayBuffer) =>
      ipcRenderer.send('asr:pushCandidateAudio', buffer),
    /**
     * 语音作答（模拟面试口述）开关。
     *
     * 与 `start` 完全独立：模拟面试页不听面试官，只要一支麦克风把口述变成文字。
     * 返回是否真的连上了识别服务。
     */
    setDictation: (enabled: boolean) => invoke('asr:setDictation', enabled),
    /** 推送语音作答音频（16k / 单声道 / PCM16） */
    pushDictationAudio: (buffer: ArrayBuffer) =>
      ipcRenderer.send('asr:pushDictationAudio', buffer)
  },

  /* ------------------------------ 截图 ------------------------------ */
  capture: {
    full: () => invoke('capture:full'),
    region: () => invoke('capture:region'),
    preset: () => invoke('capture:preset'),
    submitRegion: (region: { x: number; y: number; width: number; height: number } | null) =>
      ipcRenderer.send('capture:submitRegion', region)
  },

  /* ------------------------------ 悬浮板 ------------------------------ */
  overlay: {
    show: () => invoke('overlay:show'),
    hide: () => invoke('overlay:hide'),
    toggle: () => invoke('overlay:toggle'),
    isVisible: () => invoke('overlay:isVisible'),
    // 注意：没有 `resize`（会把窗口重新吸附到顶部居中，实际用的是 resizeTo）
    // 和 `move`（坐标无边界校验，零调用方）—— 均已删除。
    resizeTo: (width: number, height: number) => invoke('overlay:resizeTo', width, height),
    /** 主进程视角的真实窗口尺寸（DIP）：渲染端的 innerWidth 在高 DPI 透明窗口下可能不准 */
    getSize: () => invoke('overlay:getSize'),
    setContentProtection: (enabled: boolean) => invoke('overlay:setContentProtection', enabled),
    setSpeakerGating: (enabled: boolean) => invoke('overlay:setSpeakerGating', enabled),
    applyRenderMode: () => invoke('overlay:applyRenderMode'),
    /** 收起成小圆环 / 展开（Ctrl+Enter 走同一条路径） */
    setCollapsed: (collapsed: boolean) => invoke('overlay:setCollapsed', collapsed),
    toggleCollapsed: () => invoke('overlay:toggleCollapsed'),
    isCollapsed: () => invoke('overlay:isCollapsed'),
    isAlwaysOnTop: () => invoke('overlay:isAlwaysOnTop'),
    triggerAsrSource: (source: string) => invoke('overlay:triggerAsrSource', source),
    isContentProtected: () => invoke('overlay:isContentProtected'),
    setAlwaysOnTop: (enabled: boolean) => invoke('overlay:setAlwaysOnTop', enabled),
    /**
     * Alt+E 纠偏期间临时抢占键盘焦点（true）与还原（false）。
     * 提示板平时 `focusable: false`，不开这个模式输入框收不到任何按键。
     */
    setInputMode: (enabled: boolean) => invoke('overlay:setInputMode', enabled),
    setClickThrough: (enabled: boolean) => invoke('overlay:setClickThrough', enabled),
    toggleClickThrough: () => invoke('overlay:toggleClickThrough'),
    isClickThrough: () => invoke('overlay:isClickThrough')
  },

  /* ------------------------------ 快捷键提示窗 ------------------------------ */
  /**
   * 快捷键提示窗（Alt+Shift+K）。
   *
   * 只暴露「收起来」：这个窗口没有任何操作，就是一张按键清单，
   * `focusable: false` 也点不了别的。用户唯一的动作是关掉它。
   */
  shortcuts: {
    hide: () => invoke('shortcuts:hide'),
    isVisible: () => invoke('shortcuts:isVisible')
  },

  /* ------------------------------ 窗口 ------------------------------ */
  window: {
    minimize: () => invoke('window:minimize'),
    maximize: () => invoke('window:maximize'),
    close: () => invoke('window:close'),
    isMaximized: () => invoke('window:isMaximized')
  },

  /* ------------------------------ 应用 ------------------------------ */
  app: {
    version: () => invoke('app:version'),
    openDataDir: () => invoke('app:openDataDir'),
    openExternal: (url: string) => invoke('app:openExternal', url),
    setScreenshotShortcut: (accelerator: string) =>
      invoke('app:setScreenshotShortcut', accelerator),
    /** 托盘是否已就绪（未就绪时关窗＝退出，任务栏按钮保留） */
    isTrayReady: () => invoke('app:isTrayReady'),
    /** 把主窗口调回前台并聚焦（托盘左键 / 提示板引导用户去「开始面试」时用） */
    showMainWindow: () => invoke('app:showMainWindow'),
    /** 重新注册语音源全局热键，返回未生效的条目 */
    applyAsrShortcuts: () => invoke('app:applyAsrShortcuts'),
    /** 完全退出当前进程并重新启动（换到新版本后用它切过去） */
    restart: () => invoke('app:restart'),
    /** 若本次启动发生过数据损坏恢复，返回告警文案供主窗口提示 */
    getRecoveryWarning: () => invoke('app:getRecoveryWarning'),
    /** 返回启动时注册失败或被占用的静态全局热键列表 */
    getStaticShortcutConflicts: () => invoke('app:getStaticShortcutConflicts')
  },

  /* ------------------------------ 应用更新 ------------------------------ */
  /**
   * 三个动作全部由用户点击触发，没有后台自动检查 / 自动下载 / 自动重启。
   * `install()` 在下载完成之前会被主进程拒绝，见 `updaterController.ts`。
   */
  updater: {
    /** 手动检查更新；开发环境返回「当前为开发环境，跳过更新」，不报错 */
    check: () => invoke('updater:check'),
    /** 用户在「发现新版本」弹窗里点了「立即更新」 */
    download: () => invoke('updater:download'),
    /** 用户在「更新已就绪」弹窗里点了「立即重启」 */
    install: () => invoke('updater:install'),
    /** 设置页晚于事件打开时补一次当前状态 */
    getState: () => invoke('updater:state'),
    /**
     * 订阅全部 6 类事件（checking / available / not-available / progress /
     * downloaded / error）合并成的状态快照。返回取消订阅函数。
     *
     * 这里用 add/remove 单个 listener，而不是通用 `on()` 的
     * `removeAllListeners`——设置页和托盘提示可能同时订阅，不能互相顶掉。
     * 因此**不要**再用 `api.on('updater:state', ...)` 混用同一个通道。
     */
    onState: (callback: (state: UpdaterState) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: UpdaterState): void =>
        callback(state)
      ipcRenderer.on(UPDATER_STATE_CHANNEL, listener)
      return () => ipcRenderer.removeListener(UPDATER_STATE_CHANNEL, listener)
    },
    /** 只关心下载进度的便捷订阅（用户点名要的 onUpdaterProgress） */
    onUpdaterProgress: (callback: (percent: number, state: UpdaterState) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: UpdaterState): void => {
        if (state.phase === 'downloading' || state.phase === 'downloaded') {
          callback(state.percent, state)
        }
      }
      ipcRenderer.on(UPDATER_STATE_CHANNEL, listener)
      return () => ipcRenderer.removeListener(UPDATER_STATE_CHANNEL, listener)
    }
  },

  /* ------------------------------ 诊断 ------------------------------ */
  /** 写一行诊断日志到 userData/diag.log（提示板输入问题排查用） */
  diag: {
    log: (msg: string) => ipcRenderer.send('diag:log', msg)
  },

  /* ------------------------------ 手机副屏（Duo Mode） ------------------------------ */
  duo: {
    status: () => invoke('duo:status'),
    start: (preferredHost?: string) => invoke('duo:start', preferredHost),
    stop: () => invoke('duo:stop'),
    refreshToken: () => invoke('duo:refreshToken')
  },

  /* ------------------------------ V3 备战闭环（Batch 1） ------------------------------ */
  hrCard: {
    get: () => invoke('hrCard:get'),
    save: (payload: Record<string, unknown>) => invoke('hrCard:save', payload),
    clear: () => invoke('hrCard:clear')
  },
  storyBank: {
    list: () => invoke('storyBank:list'),
    upsert: (payload: Record<string, unknown>) => invoke('storyBank:upsert', payload),
    delete: (id: string) => invoke('storyBank:delete', id),
    search: (query: string, topK?: number) => invoke('storyBank:search', query, topK)
  },
  goal: {
    list: () => invoke('goal:list'),
    create: (payload: { company: string; role: string; inheritRounds?: number; notes?: string }) =>
      invoke('goal:create', payload),
    update: (
      id: string,
      patch: { company?: string; role?: string; inheritRounds?: number; notes?: string }
    ) => invoke('goal:update', id, patch),
    delete: (id: string) => invoke('goal:delete', id),
    extractPriorMemory: (sessionId: string, maxRounds?: number) =>
      invoke('goal:extractPriorMemory', sessionId, maxRounds)
  },
  qaImport: {
    parseAndCheck: (payload: { rawText: string; targetKbId?: string; useAiFormat?: boolean }) =>
      invoke('qaImport:parseAndCheck', payload),
    commit: (payload: { targetKbId: string; items: unknown[] }) => invoke('qaImport:commit', payload)
  },

  /* ------------------------------ V3 实战杀手锏（Batch 2） ------------------------------ */
  screenshotQueue: {
    list: () => invoke('screenshotQueue:list'),
    push: (dataUrl: string) => invoke('screenshotQueue:push', dataUrl),
    remove: (id: string) => invoke('screenshotQueue:remove', id),
    clear: () => invoke('screenshotQueue:clear')
  },
  clipboardCode: {
    ask: (payload: {
      requestId: string
      sessionId: string
      mode?: 'solve' | 'debug'
      extraNote?: string
      saveTurn?: boolean
    }) => invoke('clipboard:askCode', payload)
  },
  overlayScroll: (deltaY: number) => invoke('overlay:scroll', deltaY),
  stealth: {
    preflight: () => invoke('stealth:preflight'),
    verify: () => invoke('stealth:verify'),
    proctorCheck: () => invoke('stealth:proctorCheck')
  },
  recap: {
    generate: (sessionId: string) => invoke('recap:generate', sessionId)
  },

  /* ------------------------------ V3 练题闭环与甜点（Batch 3） ------------------------------ */
  customQuestions: {
    list: (includeDeleted?: boolean) => invoke('customQuestions:list', includeDeleted),
    upsert: (payload: { id?: string; question: string; tags?: string[] }) =>
      invoke('customQuestions:upsert', payload),
    softDelete: (id: string) => invoke('customQuestions:softDelete', id),
    restore: (id: string) => invoke('customQuestions:restore', id),
    pickWeighted: (count?: number) => invoke('customQuestions:pickWeighted', count)
  },
  mediaKeys: {
    status: () => invoke('mediaKeys:status'),
    setEnabled: (enabled: boolean) => invoke('mediaKeys:setEnabled', enabled)
  },

  /* ------------------------------ 事件订阅 ------------------------------ */
  /** 安全订阅：白名单校验 + 只移除自身 listener，返回取消函数，不会顶掉同通道的其他订阅者 */
  subscribe: <K extends keyof IpcEventMap>(
    channel: K,
    callback: (payload: IpcEventMap[K]) => void
  ): (() => void) => {
    if (!ALLOWED_IPC_EVENTS.has(channel)) {
      throw new Error(`不允许订阅未注册的 IPC 事件通道: ${String(channel)}`)
    }
    const listener = (_event: Electron.IpcRendererEvent, payload: IpcEventMap[K]): void =>
      callback(payload)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  },
  /**
   * 兼容旧版 on 接口：同样强制走白名单校验，不再调用 removeAllListeners，
   * 而是返回单次解绑函数，避免多订阅者互相静默顶掉。
   */
  on: (channel: string, callback: (...args: unknown[]) => void): (() => void) => {
    if (!ALLOWED_IPC_EVENTS.has(channel)) {
      throw new Error(`不允许订阅未注册的 IPC 事件通道: ${channel}`)
    }
    const listener = (_event: Electron.IpcRendererEvent, ...args: unknown[]): void =>
      callback(...args)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  },
  off: (channel: string): void => {
    if (!ALLOWED_IPC_EVENTS.has(channel)) {
      throw new Error(`不允许操作未注册的 IPC 事件通道: ${channel}`)
    }
    ipcRenderer.removeAllListeners(channel)
  }
}

contextBridge.exposeInMainWorld('api', api)

export type WorkbuddyApi = typeof api
