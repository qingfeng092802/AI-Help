import { clipboard } from 'electron'
import {
  buildClipboardCodePrompt,
  extractQuestionSummaryFromAnswer,
  MAX_SCREENSHOT_QUEUE
} from '../../../shared/screenshotQueue'
import { streamResponse } from '../../ai'
import { buildStructuredTechnicalSystemPrompt, DEFAULT_KB_LIMITS } from '../../ai/prompts'
import {
  beginAskRequest,
  endAskRequest,
  rememberAnswerForSpeaker,
  services,
  writeDiagLog
} from '../../container'
import {
  buildSessionContext,
  currentAPIConfig,
  fallbackAPIConfigs
} from '../../services/configBuilder'
import { broadcastToAll, getOverlayWindow } from '../../windows'
import { DATA_CHANGED, mutatingAsync } from '../guards'
import { TokenBatcher } from '../tokenBatcher'
import { handleTyped } from '../typedIpc'

export interface QueuedScreenshotItem {
  id: string
  dataUrl: string
  capturedAt: number
}

/** 主进程多图暂存队列（最多 4 张，答完自动清空） */
let screenshotQueue: QueuedScreenshotItem[] = []

export function getScreenshotQueue(): QueuedScreenshotItem[] {
  return [...screenshotQueue]
}

export function clearScreenshotQueue(): void {
  screenshotQueue = []
}

export function registerScreenshotQueueHandlers(): void {
  handleTyped('screenshotQueue:list', () => getScreenshotQueue())

  handleTyped('screenshotQueue:push', (_event, dataUrl: string) => {
    const trimmed = String(dataUrl ?? '').trim()
    if (!trimmed.startsWith('data:image/')) {
      throw new Error('无效的截图数据')
    }
    if (screenshotQueue.length >= MAX_SCREENSHOT_QUEUE) {
      screenshotQueue.shift()
    }
    const item: QueuedScreenshotItem = {
      id: `shot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      dataUrl: trimmed,
      capturedAt: Date.now()
    }
    screenshotQueue.push(item)
    return getScreenshotQueue()
  })

  handleTyped('screenshotQueue:remove', (_event, id: string) => {
    screenshotQueue = screenshotQueue.filter((item) => item.id !== String(id ?? ''))
    return getScreenshotQueue()
  })

  handleTyped('screenshotQueue:clear', () => {
    clearScreenshotQueue()
    return []
  })

  /**
   * B2-2：剪贴板代码直传 + 3 组边界用例 Dry-run 表（零 OCR 误差、不怕 IDE 折叠）。
   */
  handleTyped(
    'clipboard:askCode',
    mutatingAsync(
      DATA_CHANGED,
      async (
        _event,
        payload: {
          requestId: string
          sessionId: string
          mode?: 'solve' | 'debug'
          extraNote?: string
          saveTurn?: boolean
        }
      ) => {
        const { requestId, sessionId, mode = 'debug', extraNote, saveTurn = true } = payload
        const code = (await Promise.resolve(clipboard.readText())).trim()
        if (!code) {
          const error = '剪贴板为空，请先在 IDE 中复制完整代码再触发'
          broadcastToAll('ai:done', { requestId, text: '', error })
          return { ok: false, error }
        }

        const config = currentAPIConfig(services)
        const session = services.database.listSessions().find((item) => item.id === sessionId)
        const systemPrompt = buildStructuredTechnicalSystemPrompt({
          context: buildSessionContext(services.database, sessionId),
          knowledgeBases: services.database.listKnowledgeBases(),
          activeIDs: session?.activeKBIds ?? [],
          kbLimits: DEFAULT_KB_LIMITS,
          answerOnly: Boolean(services.settings.get('answerOnlyMode'))
        })
        const promptText = buildClipboardCodePrompt(code, mode, extraNote)
        const signal = beginAskRequest()
        const batcher = new TokenBatcher({ requestId })

        try {
          const answer = await streamResponse(config, systemPrompt, promptText, 1800, {
            onToken: (token) => batcher.push(token),
            signal,
            fallbackConfigs: fallbackAPIConfigs(services),
            firstTokenTimeoutMs: Number(services.settings.get('fallbackFirstTokenTimeoutMs') ?? 4500)
          })
          batcher.flush()

          const resolvedQuestion = extractQuestionSummaryFromAnswer(answer, '［剪贴板代码］')
          let turnId: string | undefined
          const liveSession = services.database.listSessions().find((item) => item.id === sessionId)
          if (saveTurn && liveSession && !liveSession.endedAt) {
            const turn = services.database.addTurn(sessionId, {
              question: resolvedQuestion,
              answer,
              speakerLabel: 'interviewer'
            })
            turnId = turn?.id
          }
          broadcastToAll('ai:done', { requestId, text: answer, turnId })
          rememberAnswerForSpeaker(resolvedQuestion, answer)
          writeDiagLog(`[clipboard_code] mode=${mode} codeChars=${code.length} answerChars=${answer.length}`)
          return { ok: true, text: answer, turnId }
        } catch (error) {
          batcher.cancel()
          const message = error instanceof Error ? error.message : '剪贴板代码分析失败'
          broadcastToAll('ai:done', { requestId, text: '', error: message })
          return { ok: false, error: message }
        } finally {
          endAskRequest(signal)
        }
      },
      (result) => Boolean((result as { turnId?: string } | null)?.turnId)
    )
  )

  /**
   * B2-3：纯键盘静音滚屏 —— 直接向 overlayWindow 发送滚屏偏移量，不移鼠标、不触发点击。
   */
  handleTyped('overlay:scroll', (_event, deltaY: number) => {
    const win = getOverlayWindow()
    if (!win || win.isDestroyed()) return { ok: false }
    const clamped = Math.max(-600, Math.min(600, Math.round(Number(deltaY) || 0)))
    win.webContents.send('overlay:scroll', { deltaY: clamped })
    return { ok: true, deltaY: clamped }
  })
}
