import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { logger } from './logger'
import { AsrManager } from './asr'
import { warmPresets } from './knowledge/presets'
import { Database } from './store/database'
import { SecretStore } from './store/secrets'
import { SettingsStore } from './store/settings'
import { ScreenshotStore } from './store/shots'
import {
  applyContentProtection,
  broadcastToAll,
  rememberOverlaySize,
  setBroadcastObserver,
  setOverlayAlwaysOnTop,
  setOverlayOpaque,
  setOverlayRebuildHandler
} from './windows'
import { DuoServer, type DuoCommand, type DuoStatus } from './duo/server'
import { MAX_TURN_TEXT } from './ipc/guards'
import {
  applyAsrShortcuts,
  registerAllStaticShortcuts,
  triggerOverlayCommand,
  triggerOverlayPanic,
  triggerScreenshotCapture
} from './services/hotkeyManager'
import { warmKbCache } from '../shared/kbMatch'
import { redactSensitive } from '../shared/redact'
import { selectActiveSession } from '../shared/sessions'
import type { AppSettings } from '../shared/types'

export interface MainServiceContainer {
  database: Database
  settings: SettingsStore
  shots: ScreenshotStore
  secrets: SecretStore
  asr: AsrManager
}

let _database: Database
let _settings: SettingsStore
let _shots: ScreenshotStore
let _secrets: SecretStore
let _asr: AsrManager

/** 统一服务容器：通过 getter 暴露当前实例，切换数据目录时无需到处同步变量 */
export const services: MainServiceContainer = {
  get database(): Database {
    return _database
  },
  set database(next: Database) {
    _database = next
  },
  get settings(): SettingsStore {
    return _settings
  },
  set settings(next: SettingsStore) {
    _settings = next
  },
  get shots(): ScreenshotStore {
    return _shots
  },
  set shots(next: ScreenshotStore) {
    _shots = next
  },
  get secrets(): SecretStore {
    return _secrets
  },
  set secrets(next: SecretStore) {
    _secrets = next
  },
  get asr(): AsrManager {
    return _asr
  },
  set asr(next: AsrManager) {
    _asr = next
  }
}

/** 切换数据目录时原子替换存储实例，并关闭旧 SQLite 句柄释放文件锁 */
export function replaceStorage(nextDatabase: Database, nextShots: ScreenshotStore): void {
  const prevDatabase = _database
  _database = nextDatabase
  _shots = nextShots
  try {
    prevDatabase?.close()
  } catch {
    /* ignore */
  }
}

/* ============================== 在途生成取消控制 ============================== */

let activeAskController: AbortController | null = null

/** 开始一次新的生成，并中止上一次未完成的生成；返回本次的取消信号 */
export function beginAskRequest(): AbortSignal {
  activeAskController?.abort()
  const controller = new AbortController()
  activeAskController = controller
  return controller.signal
}

/** 生成结束（成功 / 失败 / 被取消）：只有仍是当前那一次时才清空 */
export function endAskRequest(signal: AbortSignal): void {
  if (activeAskController?.signal === signal) activeAskController = null
}

/** Alt+X 静默中止：掐断当前在途的 LLM 流式输出 */
export function abortActiveAsk(): boolean {
  const active = activeAskController
  if (!active) return false
  active.abort()
  return true
}

/* ============================== 诊断日志（异步批量落盘） ============================== */

const DIAG_MAX_BYTES = 300 * 1024
const DIAG_FLUSH_MS = 250
const DIAG_BATCH_LIMIT = 32
let diagQueue: string[] = []
let diagTimer: NodeJS.Timeout | null = null
let diagFlushing = false
let diagApproxBytes = -1

function getDiagFile(): string | null {
  try {
    return path.join(app.getPath('userData'), 'diag.log')
  } catch {
    return null
  }
}

async function flushDiagLogAsync(): Promise<void> {
  if (diagTimer) {
    clearTimeout(diagTimer)
    diagTimer = null
  }
  if (diagFlushing || diagQueue.length === 0) return
  const file = getDiagFile()
  if (!file) {
    diagQueue = []
    return
  }
  diagFlushing = true
  const batch = diagQueue.join('')
  const lastLine = diagQueue[diagQueue.length - 1] ?? ''
  diagQueue = []
  try {
    if (diagApproxBytes < 0) {
      try {
        const st = await fs.promises.stat(file)
        diagApproxBytes = st.size
      } catch {
        diagApproxBytes = 0
      }
    }
    const batchBytes = Buffer.byteLength(batch, 'utf-8')
    if (diagApproxBytes + batchBytes > DIAG_MAX_BYTES) {
      await fs.promises.writeFile(file, lastLine, 'utf-8')
      diagApproxBytes = Buffer.byteLength(lastLine, 'utf-8')
    } else {
      await fs.promises.appendFile(file, batch, 'utf-8')
      diagApproxBytes += batchBytes
    }
  } catch {
    /* 诊断日志写失败不影响功能 */
  } finally {
    diagFlushing = false
    if (diagQueue.length > 0 && !diagTimer) {
      diagTimer = setTimeout(() => void flushDiagLogAsync(), DIAG_FLUSH_MS)
    }
  }
}

export function flushDiagLog(): void {
  if (diagTimer) {
    clearTimeout(diagTimer)
    diagTimer = null
  }
  if (diagQueue.length === 0) return
  const file = getDiagFile()
  const batch = diagQueue.join('')
  diagQueue = []
  if (!file) return
  try {
    fs.appendFileSync(file, batch, 'utf-8')
  } catch {
    /* 诊断日志写失败不影响功能 */
  }
}

export function writeDiagLog(message: string): void {
  try {
    const safe = redactSensitive(String(message))
    const line = `[${new Date().toISOString()}] ${safe.slice(0, 500)}\n`
    diagQueue.push(line)
    if (diagQueue.length >= DIAG_BATCH_LIMIT) {
      void flushDiagLogAsync()
    } else if (!diagTimer) {
      diagTimer = setTimeout(() => void flushDiagLogAsync(), DIAG_FLUSH_MS)
    }
  } catch {
    /* 诊断日志写失败不影响功能 */
  }
}

/* ============================== 说话人上下文 & 尺寸落盘 ============================== */

const SPEAKER_ANSWER_CONTEXT_CHARS = 2000

export function rememberAnswerForSpeaker(question: string | undefined, answer: string): void {
  if (!answer.trim()) return
  _asr?.setAnswerContext({
    lastQuestion: (question ?? '').slice(0, SPEAKER_ANSWER_CONTEXT_CHARS),
    lastAnswer: answer.slice(0, SPEAKER_ANSWER_CONTEXT_CHARS)
  })
}

let overlaySizeSaveTimer: NodeJS.Timeout | null = null
let pendingOverlaySize: { width: number; height: number } | null = null

export function scheduleOverlaySizePersist(width: number, height: number): void {
  pendingOverlaySize = { width: Math.round(width), height: Math.round(height) }
  if (overlaySizeSaveTimer) clearTimeout(overlaySizeSaveTimer)
  overlaySizeSaveTimer = setTimeout(flushOverlaySizePersist, 400)
}

export function flushOverlaySizePersist(): void {
  if (overlaySizeSaveTimer) {
    clearTimeout(overlaySizeSaveTimer)
    overlaySizeSaveTimer = null
  }
  const size = pendingOverlaySize
  pendingOverlaySize = null
  if (!size) return
  _settings.patch({ overlayWidth: size.width, overlayHeight: size.height })
  broadcastToAll('settings:changed')
}

export function flushDatabase(): void {
  _database?.flush()
  flushOverlaySizePersist()
  flushDiagLog()
}

export function closeDatabase(): void {
  flushDatabase()
  _database?.close()
}

export function readSettings(): AppSettings | null {
  return _settings ? _settings.all() : null
}

/** 隐藏提示板时统一收掉识别（保证提示板不可见 ⇒ 识别已停） */
export function stopRecognitionAndNotify(): void {
  _asr.stop()
  broadcastToAll('overlay:hidden')
}

/* ============================== 服务初始化 ============================== */

export function initServices(): void {
  _settings = new SettingsStore()
  rememberOverlaySize(_settings.get('overlayWidth'), _settings.get('overlayHeight'))
  _secrets = new SecretStore()
  _database = new Database(_settings.get('dataDir'))
  warmPresets()

  setImmediate(() => {
    const stats = warmKbCache(_database.listKnowledgeBases())
    writeDiagLog(
      `[kb_cache] entries=${stats.entries} chars=${stats.chars} approxKB=${stats.approxKB}`
    )
  })

  _shots = new ScreenshotStore(_settings.get('dataDir'))

  setOverlayOpaque(_settings.get('overlayOpaque'))
  applyContentProtection(_settings.get('hiddenFromScreenCapture'))
  setOverlayAlwaysOnTop(_settings.get('overlayPinned'))

  registerAllStaticShortcuts({ writeDiagLog, abortActiveAsk })

  const asrKeyConflicts = applyAsrShortcuts(_settings.get('asrShortcuts'))
  if (asrKeyConflicts.length) {
    logger.warn('[hotkey] 以下语音热键未注册：' + asrKeyConflicts.join('、'))
  }

  const staleSessions = _database.endStaleSessions()
  if (staleSessions > 0) {
    logger.warn(`[db] 已自动结束 ${staleSessions} 个上次未正常收尾的会话`)
  }

  _asr = new AsrManager({
    onStatus: (event) => {
      if (event.state === 'error') writeDiagLog(`[asr_error] ${event.message}`)
      broadcastToAll('asr:status', event)
    },
    onUtterance: (text) => broadcastToAll('asr:utterance', { text, isFinal: true }),
    onLevel: (level) => broadcastToAll('asr:level', level),
    onDropped: (text, reason) => broadcastToAll('asr:dropped', { text, reason }),
    onSpeaker: (speaker, text, db) => {
      writeDiagLog(
        `[speaker] label=${speaker} micDb=${db.micDb.toFixed(1)} systemDb=${db.systemDb.toFixed(1)} text=${text.slice(0, 24)}`
      )
    },
    onCandidate: (text) => {
      const active = selectActiveSession(_database.listSessions())
      if (!active) return
      _database.appendCandidateTranscript(active.id, text)

      const turns = [...active.turns].sort((a, b) => a.createdAt - b.createdAt)
      const lastTurn = turns.at(-1)
      if (lastTurn && lastTurn.truthSource !== 'manual_override') {
        const piece = text.trim()
        const merged = `${lastTurn.actualSpokenAnswer ?? ''}${piece}`
        if (piece && !(lastTurn.actualSpokenAnswer ?? '').includes(piece)) {
          _database.updateTurn(active.id, lastTurn.id, {
            actualSpokenAnswer: merged.slice(0, MAX_TURN_TEXT),
            truthSource: 'mic_captured'
          })
          writeDiagLog(`[truth] turn=${lastTurn.id} source=mic chars=${merged.length}`)
        }
      }

      broadcastToAll('data:changed')
    },
    onDictation: (text) => {
      broadcastToAll('asr:dictation', { text })
    },
    onWarning: (droppedCount, message) => {
      writeDiagLog(`[asr_drop] count=${droppedCount} msg=${message}`)
      broadcastToAll('asr:warning', { droppedCount, message })
    }
  })
  _asr.setSpeakerGating(_settings.get('speakerGating'))
  _asr.setAnswerFilterLevel(_settings.get('answerFilterLevel'))

  setOverlayRebuildHandler(() => {
    _asr?.stop()
  })

  initDuoServer()
}

let _duoServer: DuoServer | null = null

function handleDuoCommand(command: DuoCommand): void {
  writeDiagLog(`[duo] cmd action=${command.action}${command.slot ? ` slot=${command.slot}` : ''}`)
  if (command.action === 'regenerate' || command.action === 'expand') {
    triggerOverlayCommand(command.action)
  } else if (command.action === 'panic' && command.slot) {
    triggerOverlayPanic(command.slot)
  } else if (command.action === 'screenshot') {
    triggerScreenshotCapture()
  } else if (command.action === 'abort') {
    abortActiveAsk()
    broadcastToAll('overlay:clear')
  }
}

function initDuoServer(): void {
  if (_duoServer) return
  _duoServer = new DuoServer({
    onCommand: handleDuoCommand,
    onStatusChange: (status) => {
      broadcastToAll('duo:status-changed', status)
    }
  })
  setBroadcastObserver((channel, payload) => {
    _duoServer?.broadcastEvent(channel, payload)
  })
}

export function getDuoStatus(): DuoStatus {
  if (!_duoServer) initDuoServer()
  return _duoServer!.getStatus()
}

export async function startDuoServer(preferredHost?: string): Promise<DuoStatus> {
  if (!_duoServer) initDuoServer()
  return _duoServer!.start(preferredHost)
}

export async function stopDuoServer(): Promise<DuoStatus> {
  if (!_duoServer) {
    return {
      running: false,
      port: null,
      host: null,
      hosts: [],
      url: null,
      qrSvg: null,
      connectedClients: 0
    }
  }
  return _duoServer.stop()
}

export function refreshDuoToken(): DuoStatus {
  if (!_duoServer) initDuoServer()
  return _duoServer!.refreshToken()
}
