/**
 * IPC 契约常量单一真相源（主进程护栏、预加载桥、测试共用）。
 */

import type { ActionResult } from './updaterController'
import type { UpdaterState } from './updaterState'

export const MAX_TURN_TEXT = 20_000

export const SESSION_WRITABLE_KEYS = new Set([
  'title',
  'role',
  'context',
  'activeKBIds',
  'endedAt',
  'overallScore',
  'summaryFeedback',
  'strengthsText',
  'improvementsText'
])

export const TURN_WRITABLE_KEYS = new Set([
  'answer',
  'score',
  'feedback',
  'suggestedAnswer',
  'dimensions',
  'speakerLabel',
  'category',
  'supersededAnswers',
  'kbMatched',
  'kbImported',
  'shadowCorrection'
])

export const TURN_TEXT_KEYS = new Set(['answer', 'feedback', 'suggestedAnswer'])

export const ALLOWED_SECRET_KEYS = new Set<string>([
  'asr-volcano-api-key',
  'asr-volcano-app-key',
  'asr-volcano-access-key',
  'asr-whisper-api-key',
  'search-api-key-deepseek'
])

/**
 * IPC invoke 频道强类型契约（主进程 handleTyped 与预加载 invoke 共用）。
 * 未逐步收紧返回类型的通道暂保留 any，重点锁死频道名与参数元组，零第三方依赖。
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface IpcInvokeMap {
  'settings:get': { args: []; return: any }
  'settings:patch': { args: [patch: Record<string, unknown>]; return: any }
  'settings:setApiKey': { args: [provider: string, key: string]; return: any }
  'settings:setAsrCredential': { args: [name: string, value: string]; return: any }
  'settings:getAsrCredentialMasked': { args: [name: string]; return: any }
  'settings:chooseDataDir': { args: []; return: any }
  'settings:clearAllData': { args: []; return: any }
  'settings:exportBackup': {
    args: []
    return:
      | { ok: true; path: string; kbCount: number; sessionCount: number; hasShotsDir: boolean }
      | { ok: false; canceled?: boolean; error?: string }
  }
  'settings:importBackup': {
    args: []
    return:
      | { ok: true; kbCount: number; sessionCount: number; backupFile: string | null }
      | { ok: false; canceled?: boolean; error?: string }
  }

  'ai:abort': { args: []; return: { ok: boolean; aborted: boolean } }
  'ai:testConnection': { args: [provider?: string]; return: any }
  'ai:ask': {
    args: [
      payload: {
        requestId: string
        sessionId: string
        question: string
        saveTurn?: boolean
        charBudget?: number
        skipShortcuts?: boolean
      }
    ]
    return: any
  }
  'ai:overrideLastSpoken': {
    args: [payload: { sessionId: string; text: string; turnId?: string }]
    return: any
  }
  'ai:askScreenshot': {
    args: [
      payload: {
        requestId: string
        sessionId: string
        imageDataUrl?: string
        images?: string[]
        question?: string
        mode?: 'solve' | 'debug'
        saveTurn?: boolean
      }
    ]
    return: any
  }
  'ai:researchCompany': {
    args: [payload: { companyName?: string; url?: string }]
    return: any
  }
  'ai:prepPlan': {
    args: [payload: { role?: string; jd?: string; company?: string; kbIds?: string[] }]
    return: any
  }
  'ai:generateIntro': {
    args: [payload: { jd?: string; resume?: string; activeKBIds?: string[] }]
    return: any
  }
  'ai:analyzeResume': {
    args: [payload: { resume?: string; jd?: string; role?: string }]
    return: any
  }
  'resume:extractPdf': {
    args: [payload: { name: string; data: Uint8Array }]
    return: any
  }

  'kb:list': { args: []; return: any }
  'kb:create': { args: [name: string, desc: string]; return: any }
  'kb:update': { args: [id: string, patch: { name?: string; desc?: string }]; return: any }
  'kb:delete': { args: [id: string]; return: any }
  'kb:addEntry': {
    args: [kbId: string, input: { title: string; content: string; source?: string }]
    return: any
  }
  'kb:updateEntry': {
    args: [
      kbId: string,
      entryId: string,
      patch: {
        title?: string
        content?: string
        aliases?: string[]
        isEnabled?: boolean
        verbatim?: boolean
      }
    ]
    return: any
  }
  'kb:deleteEntry': { args: [kbId: string, entryId: string]; return: any }
  'kb:importFiles': { args: [kbId: string]; return: any }
  'kb:importUrl': { args: [kbId: string, url: string]; return: any }

  'presets:list': { args: []; return: any }

  'session:list': { args: []; return: any }
  'session:create': {
    args: [
      input: {
        title: string
        role?: string
        context?: string
        activeKBIds?: string[]
        kind?: 'formal' | 'mock'
      }
    ]
    return: any
  }
  'session:update': { args: [id: string, patch: Record<string, unknown>]; return: any }
  'session:end': { args: [id: string]; return: any }
  'session:delete': { args: [id: string]; return: any }
  'session:addTurn': {
    args: [
      sessionId: string,
      input: { question: string; answer: string; speakerLabel?: string }
    ]
    return: any
  }
  'session:updateTurn': {
    args: [sessionId: string, turnId: string, patch: Record<string, unknown>]
    return: any
  }
  'session:deleteTurn': { args: [sessionId: string, turnId: string]; return: any }
  'session:getScreenshot': { args: [turnId: string]; return: any }
  'session:export': {
    args: [payload: { sessionId: string; format: 'md' | 'txt' | 'json' }]
    return: any
  }

  'mock:start': {
    args: [
      payload: {
        role: string
        context?: string
        activeKBIds?: string[]
        count?: number
        difficulty?: 'easy' | 'normal' | 'hard'
        customQuestions?: string[]
      }
    ]
    return: any
  }
  'mock:evaluate': {
    args: [payload: { sessionId: string; turnId: string; answer: string }]
    return: any
  }
  'mock:followup': {
    args: [payload: { sessionId: string; turnId: string }]
    return: any
  }
  'mock:summary': { args: [sessionId: string]; return: any }

  'asr:start': { args: [payload: { provider: string; audioSource: string }]; return: any }
  'asr:stop': { args: []; return: any }
  'asr:testConnection': { args: [provider: string]; return: any }
  'asr:setAnswerFilterLevel': { args: [level: string]; return: any }
  'asr:setCandidateContext': { args: [enabled: boolean]; return: any }
  'asr:setDictation': { args: [enabled: boolean]; return: boolean }

  'capture:full': { args: []; return: any }
  'capture:region': { args: []; return: any }
  'capture:preset': { args: []; return: any }

  'overlay:show': { args: []; return: any }
  'overlay:hide': { args: []; return: any }
  'overlay:toggle': { args: []; return: any }
  'overlay:isVisible': { args: []; return: any }
  'overlay:resizeTo': { args: [width: number, height: number]; return: any }
  'overlay:getSize': { args: []; return: any }
  'overlay:setContentProtection': { args: [enabled: boolean]; return: any }
  'overlay:setSpeakerGating': { args: [enabled: boolean]; return: any }
  'overlay:applyRenderMode': { args: []; return: any }
  'overlay:setCollapsed': { args: [collapsed: boolean]; return: any }
  'overlay:toggleCollapsed': { args: []; return: any }
  'overlay:isCollapsed': { args: []; return: any }
  'overlay:isAlwaysOnTop': { args: []; return: any }
  'overlay:triggerAsrSource': { args: [source: string]; return: any }
  'overlay:isContentProtected': { args: []; return: any }
  'overlay:setAlwaysOnTop': { args: [enabled: boolean]; return: any }
  'overlay:setInputMode': { args: [enabled: boolean]; return: any }
  'overlay:setClickThrough': { args: [enabled: boolean]; return: boolean }
  'overlay:toggleClickThrough': { args: []; return: boolean }
  'overlay:isClickThrough': { args: []; return: boolean }

  'shortcuts:hide': { args: []; return: any }
  'shortcuts:isVisible': { args: []; return: any }

  'window:minimize': { args: []; return: any }
  'window:maximize': { args: []; return: any }
  'window:close': { args: []; return: any }
  'window:isMaximized': { args: []; return: any }

  'app:version': { args: []; return: any }
  'app:openDataDir': { args: []; return: any }
  'app:openExternal': { args: [url: string]; return: any }
  'app:setScreenshotShortcut': { args: [accelerator: string]; return: any }
  'app:isTrayReady': { args: []; return: any }
  'app:showMainWindow': { args: []; return: any }
  'app:applyAsrShortcuts': { args: []; return: any }
  'app:restart': { args: []; return: any }
  'app:getRecoveryWarning': { args: []; return: string | null }
  'app:getStaticShortcutConflicts': { args: []; return: string[] }

  'updater:check': { args: []; return: ActionResult }
  'updater:download': { args: []; return: ActionResult }
  'updater:install': { args: []; return: ActionResult }
  'updater:state': { args: []; return: UpdaterState }

  'duo:status': { args: []; return: any }
  'duo:start': { args: [preferredHost?: string]; return: any }
  'duo:stop': { args: []; return: any }
  'duo:refreshToken': { args: []; return: any }

  'hrCard:get': { args: []; return: any }
  'hrCard:save': { args: [payload: any]; return: any }
  'hrCard:clear': { args: []; return: any }

  'storyBank:list': { args: []; return: any }
  'storyBank:upsert': { args: [payload: any]; return: any }
  'storyBank:delete': { args: [id: string]; return: any }
  'storyBank:search': { args: [query: string, topK?: number]; return: any }

  'goal:list': { args: []; return: any }
  'goal:create': { args: [payload: any]; return: any }
  'goal:update': { args: [id: string, patch: any]; return: any }
  'goal:delete': { args: [id: string]; return: any }
  'goal:extractPriorMemory': { args: [sessionId: string, maxRounds?: number]; return: any }

  'qaImport:parseAndCheck': { args: [payload: any]; return: any }
  'qaImport:commit': { args: [payload: any]; return: any }

  'screenshotQueue:list': { args: []; return: any }
  'screenshotQueue:push': { args: [dataUrl: string]; return: any }
  'screenshotQueue:remove': { args: [id: string]; return: any }
  'screenshotQueue:clear': { args: []; return: any }
  'clipboard:askCode': { args: [payload: any]; return: any }
  'overlay:scroll': { args: [deltaY: number]; return: any }

  'stealth:preflight': { args: []; return: any }
  'stealth:verify': { args: []; return: any }
  'stealth:proctorCheck': { args: []; return: any }

  'recap:generate': { args: [sessionId: string]; return: any }

  'customQuestions:list': { args: [includeDeleted?: boolean]; return: any }
  'customQuestions:upsert': { args: [payload: any]; return: any }
  'customQuestions:softDelete': { args: [id: string]; return: any }
  'customQuestions:restore': { args: [id: string]; return: any }
  'customQuestions:pickWeighted': { args: [count?: number]; return: any }

  'mediaKeys:status': { args: []; return: any }
  'mediaKeys:setEnabled': { args: [enabled: boolean]; return: any }
}

/**
 * 主进程广播事件契约（渲染端 subscribe 强类型校验频道名）。
 */
export interface IpcEventMap {
  'data:changed': unknown
  'settings:changed': unknown
  'shortcut:screenshot': unknown
  'session:ended': unknown
  'overlay:visibility': unknown
  'overlay:hidden': unknown
  'overlay:collapsed-changed': unknown
  'overlay:click-through-changed': boolean
  'overlay:rebuilt': unknown
  'overlay:override-open': unknown
  'overlay:size': unknown
  'overlay:command': unknown
  'overlay:panic': unknown
  'overlay:clear': unknown
  'overlay:setSource': unknown
  'overlay:capture-queue': { mode: 'append' | 'send' | 'debug' }
  'ai:token': unknown
  'ai:firstToken': unknown
  'ai:replace': unknown
  'ai:done': unknown
  'ai:kbTruncated': unknown
  'asr:status': unknown
  'asr:warning': { droppedCount: number; message: string }
  'asr:level': unknown
  'asr:utterance': unknown
  'asr:dropped': unknown
  'asr:dictation': unknown
  'shortcuts:refresh': unknown
  'updater:state': unknown
  'duo:status-changed': unknown
  'overlay:scroll': { deltaY: number }
  'overlay:recap': unknown
  'overlay:model-slot-changed': unknown
}

/**
 * 渲染端允许订阅的主进程事件通道白名单（与 IpcEventMap 严格一一对应）。
 * preload 的 subscribe / on / off 均以此集合为准，非白名单通道直接抛错。
 */
export const ALLOWED_IPC_EVENTS: ReadonlySet<string> = new Set<keyof IpcEventMap>([
  'data:changed',
  'settings:changed',
  'shortcut:screenshot',
  'session:ended',
  'overlay:visibility',
  'overlay:hidden',
  'overlay:collapsed-changed',
  'overlay:click-through-changed',
  'overlay:rebuilt',
  'overlay:override-open',
  'overlay:size',
  'overlay:command',
  'overlay:panic',
  'overlay:clear',
  'overlay:setSource',
  'overlay:capture-queue',
  'ai:token',
  'ai:firstToken',
  'ai:replace',
  'ai:done',
  'ai:kbTruncated',
  'asr:status',
  'asr:warning',
  'asr:level',
  'asr:utterance',
  'asr:dropped',
  'asr:dictation',
  'shortcuts:refresh',
  'updater:state',
  'duo:status-changed',
  'overlay:scroll',
  'overlay:recap',
  'overlay:model-slot-changed'
])
/* eslint-enable @typescript-eslint/no-explicit-any */
