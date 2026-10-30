import { contextBridge, ipcRenderer } from 'electron'

/**
 * 预加载脚本：把主进程能力以白名单方式暴露给渲染进程。
 * 保持 contextIsolation，渲染进程拿不到 Node 能力，也拿不到 API Key 明文。
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
function invoke<T = any>(channel: string, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(channel, ...args) as Promise<T>
}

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
    clearAllData: () => invoke('settings:clearAllData')
  },

  /* ------------------------------ AI ------------------------------ */
  ai: {
    testConnection: (provider?: string) => invoke('ai:testConnection', provider),
    stream: (payload: {
      requestId: string
      systemPrompt: string
      question: string
      maxTokens?: number
      imageDataUrl?: string
    }) => invoke('ai:stream', payload),
    ask: (payload: { requestId: string; sessionId: string; question: string; saveTurn?: boolean }) =>
      invoke('ai:ask', payload),
    askScreenshot: (payload: {
      requestId: string
      sessionId: string
      imageDataUrl: string
      question?: string
      saveTurn?: boolean
    }) => invoke('ai:askScreenshot', payload),
    researchCompany: (payload: { companyName?: string; url?: string }) =>
      invoke('ai:researchCompany', payload)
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
      patch: { title?: string; content?: string; aliases?: string[]; isEnabled?: boolean }
    ) => invoke('kb:updateEntry', kbId, entryId, patch),
    deleteEntry: (kbId: string, entryId: string) => invoke('kb:deleteEntry', kbId, entryId),
    importFiles: (kbId: string) => invoke('kb:importFiles', kbId),
    importPaths: (kbId: string, paths: string[]) => invoke('kb:importPaths', kbId, paths),
    importUrl: (kbId: string, url: string) => invoke('kb:importUrl', kbId, url)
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
    }) => invoke('mock:start', payload),
    /**
     * 给一道题打分。答案先落库再评分——评分失败时返回
     * `{ ok: false, savedAnswer: true }`，用户的作答不会丢。
     */
    evaluate: (payload: { sessionId: string; turnId: string; answer: string }) =>
      invoke('mock:evaluate', payload),
    /** 整场总评，并结束这场模拟面试 */
    summary: (sessionId: string) => invoke('mock:summary', sessionId)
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
    }) => invoke('mock:start', payload),
    /**
     * 给一道题打分。答案先落库再评分——评分失败时返回
     * `{ ok: false, savedAnswer: true }`，用户的作答不会丢。
     */
    evaluate: (payload: { sessionId: string; turnId: string; answer: string }) =>
      invoke('mock:evaluate', payload),
    /** 整场总评，并结束这场模拟面试 */
    summary: (sessionId: string) => invoke('mock:summary', sessionId)
  },

  /* ------------------------------ 语音识别 ------------------------------ */
  asr: {
    start: (payload: { provider: string; audioSource: string }) => invoke('asr:start', payload),
    stop: () => invoke('asr:stop'),
    forceTrigger: () => invoke('asr:forceTrigger'),
    testConnection: (provider: string) => invoke('asr:testConnection', provider),
    /** 推送 16k / 单声道 / PCM16 音频（ArrayBuffer，走 send 不阻塞） */
    pushAudio: (buffer: ArrayBuffer) => ipcRenderer.send('asr:pushAudio', buffer)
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
    resize: (width: number, height: number) => invoke('overlay:resize', width, height),
    resizeTo: (width: number, height: number) => invoke('overlay:resizeTo', width, height),
    setContentProtection: (enabled: boolean) => invoke('overlay:setContentProtection', enabled),
    applyRenderMode: () => invoke('overlay:applyRenderMode'),
    /** 收起成小圆环 / 展开（Ctrl+Enter 走同一条路径） */
    setCollapsed: (collapsed: boolean) => invoke('overlay:setCollapsed', collapsed),
    toggleCollapsed: () => invoke('overlay:toggleCollapsed'),
    isCollapsed: () => invoke('overlay:isCollapsed'),
    isAlwaysOnTop: () => invoke('overlay:isAlwaysOnTop'),
    triggerAsrSource: (source: string) => invoke('overlay:triggerAsrSource', source),
    isContentProtected: () => invoke('overlay:isContentProtected'),
    setAlwaysOnTop: (enabled: boolean) => invoke('overlay:setAlwaysOnTop', enabled),
    move: (x: number, y: number) => invoke('overlay:move', x, y)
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
    restart: () => invoke('app:restart')
  },

  /* ------------------------------ 诊断 ------------------------------ */
  /** 写一行诊断日志到 userData/diag.log（提示板输入问题排查用） */
  diag: {
    log: (msg: string) => ipcRenderer.send('diag:log', msg)
  },

  /* ------------------------------ 事件订阅 ------------------------------ */
  on: (channel: string, callback: (...args: unknown[]) => void): void => {
    ipcRenderer.removeAllListeners(channel)
    ipcRenderer.on(channel, (_event, ...args) => callback(...args))
  },
  off: (channel: string): void => {
    ipcRenderer.removeAllListeners(channel)
  }
}

contextBridge.exposeInMainWorld('api', api)

export type WorkbuddyApi = typeof api
