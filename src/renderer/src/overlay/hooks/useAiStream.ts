import { useCallback, useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import {
  buildCommandQuestion,
  buildRestateQuestion,
  mergeSupersededAnswers,
  type AskCommand
} from '@shared/askCommands'
import { pickFillerLine } from '@shared/fillerPhrases'
import { classifyQuestionType } from '@shared/promptTypes'
import { ABORT_FILLER_LINE, buildRescueAnswer, findPanicCard, PANIC_SLOTS } from '@shared/rescueCards'
import { MAX_SCREENSHOT_QUEUE } from '@shared/screenshotQueue'
import type { ConversationTurn } from '@shared/types'
import { isShortFollowUpOrPrompt } from '@shared/utterances'

function newRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `req-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export interface UseAiStreamParams {
  sessionIdRef: MutableRefObject<string | null>
  turnsRef: MutableRefObject<ConversationTurn[]>
  requireSession: () => Promise<string | null>
  refreshSession: () => Promise<void>
  showToast: (message: string) => void
  diag: (msg: string) => void
  onSilentAbortCleanup: () => void
}

export interface UseAiStreamResult {
  question: string
  answer: string
  streaming: boolean
  fillerLine: string
  abortFiller: string
  followupHint: string
  shotQueueCount: number
  questionRef: MutableRefObject<string>
  answerRef: MutableRefObject<string>
  answerVisibleRef: MutableRefObject<boolean>
  lastQuestionAtRef: MutableRefObject<number>
  showFollowupHint: (text: string) => void
  handleQuestion: (text: string) => Promise<void>
  takeScreenshot: () => Promise<void>
  enqueueScreenshot: () => Promise<void>
  sendScreenshotQueue: (mode?: 'solve' | 'debug') => Promise<void>
  debugWithScreenshot: () => Promise<void>
  clearScreenshotQueue: () => void
  triggerPanic: (slot: number) => Promise<void>
  handleAskCommand: (action: AskCommand) => Promise<void>
  runOverrideReask: (params: {
    sessionId: string
    targetQuestion: string
    currentSaved?: ConversationTurn
  }) => Promise<boolean>
  silentAbort: () => void
  resetForSessionEnd: () => void
  resetForRebuild: () => void
}

/**
 * AI 流式订阅与问答编排 Hook。
 *
 * 集中管理 `ai:token` / `ai:firstToken` / `ai:replace` / `ai:done` / `ai:kbTruncated`
 * 以及 `overlay:command` / `overlay:panic` / `overlay:clear` / `shortcut:screenshot`，
 * 所有事件监听在挂载时一次性注册，避免因状态变更触发重注册丢 token。
 */
export function useAiStream(params: UseAiStreamParams): UseAiStreamResult {
  const {
    sessionIdRef,
    turnsRef,
    requireSession,
    refreshSession,
    showToast,
    diag,
    onSilentAbortCleanup
  } = params

  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [fillerLine, setFillerLine] = useState('')
  const [abortFiller, setAbortFiller] = useState('')
  const [followupHint, setFollowupHint] = useState('')
  const [shotQueue, setShotQueue] = useState<string[]>([])
  const shotQueueRef = useRef<string[]>([])
  shotQueueRef.current = shotQueue

  const requestIdRef = useRef<string | null>(null)
  const questionRef = useRef('')
  const answerRef = useRef('')
  const answerVisibleRef = useRef(false)
  const lastQuestionAtRef = useRef(0)
  const fillerSeqRef = useRef(0)
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const showFollowupHint = useCallback((text: string): void => {
    setFollowupHint(text)
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current)
    hintTimerRef.current = setTimeout(() => setFollowupHint(''), 6000)
  }, [])

  const handleQuestion = useCallback(
    async (text: string): Promise<void> => {
      if (
        answerVisibleRef.current &&
        isShortFollowUpOrPrompt(text, lastQuestionAtRef.current)
      ) {
        diag(`短催促合并：保持上一题答案不动「${text}」`)
        showFollowupHint('对方在等你回答 · 上一题答案保持不动')
        return
      }
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current)
      setFollowupHint('')
      lastQuestionAtRef.current = Date.now()
      answerVisibleRef.current = true

      const sessionId = sessionIdRef.current ?? (await requireSession())
      if (!sessionId) return

      const requestId = newRequestId()
      requestIdRef.current = requestId
      setAbortFiller('')
      setQuestion(text)
      questionRef.current = text
      setAnswer('')
      answerRef.current = ''
      setStreaming(true)

      const type = classifyQuestionType({ text, isDuplicate: false, hasScreenshot: false })
      const filler = pickFillerLine(type, fillerSeqRef.current)
      fillerSeqRef.current += 1
      setFillerLine(filler ?? '')

      const result = (await window.api.ai.ask({
        requestId,
        sessionId,
        question: text
      })) as { ok: boolean; error?: string; skipped?: boolean }

      if (requestIdRef.current !== requestId) return

      if (result.skipped) {
        setStreaming(false)
        setQuestion('')
        setFillerLine('')
        return
      }

      if (!result.ok && result.error) {
        setStreaming(false)
        showToast(result.error)
      }
    },
    [diag, requireSession, sessionIdRef, showFollowupHint, showToast]
  )

  const triggerPanic = useCallback(
    async (slot: number): Promise<void> => {
      if (slot === 4) {
        const screen = answerRef.current.trim()
        if (!screen) {
          showToast('屏幕上还没有可以重述的答案')
          return
        }
        const sessionId = sessionIdRef.current ?? (await requireSession())
        if (!sessionId) return

        const requestId = newRequestId()
        requestIdRef.current = requestId
        setAnswer('')
        answerRef.current = ''
        setStreaming(true)
        setFillerLine('')
        diag(`极简重述：原文 ${screen.length} 字`)

        const result = (await window.api.ai.ask({
          requestId,
          sessionId,
          question: buildRestateQuestion(screen),
          saveTurn: false,
          charBudget: 50,
          skipShortcuts: true
        })) as { ok: boolean; error?: string; skipped?: boolean }

        if (requestIdRef.current !== requestId) return
        if (result.skipped) {
          setStreaming(false)
          return
        }
        if (!result.ok && result.error) {
          setStreaming(false)
          showToast(result.error)
        }
        return
      }

      const card = findPanicCard(slot)
      if (!card) {
        showToast('这张急救卡还没配置')
        return
      }
      const spec = PANIC_SLOTS.find((item) => item.slot === slot)
      const label = spec?.label ?? '急救卡'
      const text = buildRescueAnswer(card)
      diag(`急救卡 slot=${slot} id=${card.id} chars=${text.length}`)

      setStreaming(false)
      setFillerLine('')
      setAbortFiller('')
      setQuestion(`［${label}］${card.title}`)
      setAnswer(text)
      answerRef.current = text
      answerVisibleRef.current = true
      lastQuestionAtRef.current = Date.now()
    },
    [diag, requireSession, sessionIdRef, showToast]
  )

  const handleAskCommand = useCallback(
    async (action: AskCommand): Promise<void> => {
      const sessionId = sessionIdRef.current
      const lastTurn = turnsRef.current.at(-1)
      if (!sessionId || !lastTurn) {
        showToast('还没有可重答的问题')
        return
      }

      const requestId = newRequestId()
      requestIdRef.current = requestId
      setQuestion(lastTurn.question)
      questionRef.current = lastTurn.question
      setAnswer('')
      answerRef.current = ''
      setStreaming(true)

      const result = (await window.api.ai.ask({
        requestId,
        sessionId,
        question: buildCommandQuestion(action, lastTurn.question),
        saveTurn: false
      })) as { ok: boolean; error?: string; skipped?: boolean; text?: string }

      if (requestIdRef.current !== requestId) return
      if (result.skipped) {
        setStreaming(false)
        return
      }
      if (!result.ok) {
        setStreaming(false)
        showToast(result.error || '重新生成失败')
        return
      }
      if (result.text && sessionIdRef.current === sessionId) {
        await window.api.session.updateTurn(sessionId, lastTurn.id, {
          answer: result.text,
          supersededAnswers: mergeSupersededAnswers(lastTurn.supersededAnswers, lastTurn.answer)
        })
        void refreshSession()
      }
      showToast(action === 'regenerate' ? '已换角度重答' : '已展开技术细节')
    },
    [refreshSession, sessionIdRef, showToast, turnsRef]
  )

  const runOverrideReask = useCallback(
    async (args: {
      sessionId: string
      targetQuestion: string
      currentSaved?: ConversationTurn
    }): Promise<boolean> => {
      const { sessionId, targetQuestion, currentSaved } = args
      const requestId = newRequestId()
      requestIdRef.current = requestId
      setAnswer('')
      answerRef.current = ''
      setStreaming(true)
      setFillerLine('')

      const result = (await window.api.ai.ask({
        requestId,
        sessionId,
        question: targetQuestion,
        saveTurn: !currentSaved
      })) as { ok: boolean; error?: string; skipped?: boolean; text?: string }

      if (requestIdRef.current !== requestId) return false
      if (result.skipped) {
        setStreaming(false)
        return false
      }
      if (!result.ok) {
        setStreaming(false)
        showToast(result.error || '按口述重刷失败')
        return false
      }
      if (currentSaved && result.text) {
        await window.api.session.updateTurn(sessionId, currentSaved.id, {
          answer: result.text,
          supersededAnswers: mergeSupersededAnswers(
            currentSaved.supersededAnswers,
            currentSaved.answer
          )
        })
        void refreshSession()
      }
      return true
    },
    [refreshSession, showToast]
  )

  const captureOne = useCallback(async (): Promise<string | null> => {
    const settings = await window.api.settings.get()
    const shot =
      settings.screenshotMode === 'preset'
        ? ((await window.api.capture.preset()) as { dataUrl: string } | null)
        : ((await window.api.capture.region()) as { dataUrl: string } | null)
    return shot?.dataUrl ?? null
  }, [])

  const submitScreenshots = useCallback(
    async (
      sessionId: string,
      images: string[],
      mode: 'solve' | 'debug',
      extraQuestion?: string
    ): Promise<boolean> => {
      const requestId = newRequestId()
      requestIdRef.current = requestId
      const label =
        mode === 'debug'
          ? '［截图排错］'
          : images.length > 1
            ? `［截图问答 ×${images.length}］`
            : '［截图问答］'
      setQuestion(label)
      setAnswer('')
      setStreaming(true)

      const result = (await window.api.ai.askScreenshot({
        requestId,
        sessionId,
        imageDataUrl: images[0],
        images,
        mode,
        question: extraQuestion
      })) as { ok: boolean; error?: string }

      if (requestIdRef.current !== requestId) return true
      if (!result.ok && result.error) {
        setStreaming(false)
        showToast(result.error)
        return false
      }
      return true
    },
    [showToast]
  )

  const takeScreenshot = useCallback(async (): Promise<void> => {
    diag('takeScreenshot 进入处理器')
    const sessionId = await requireSession()
    if (!sessionId) return
    try {
      const dataUrl = await captureOne()
      if (!dataUrl) return
      await submitScreenshots(sessionId, [dataUrl], 'solve')
    } catch (error) {
      setStreaming(false)
      showToast(error instanceof Error ? error.message : '截图失败')
    }
  }, [captureOne, diag, requireSession, showToast, submitScreenshots])

  const clearScreenshotQueue = useCallback((): void => {
    shotQueueRef.current = []
    setShotQueue([])
  }, [])

  const enqueueScreenshot = useCallback(async (): Promise<void> => {
    if (shotQueueRef.current.length >= MAX_SCREENSHOT_QUEUE) {
      showToast(`截图队列已满（最多 ${MAX_SCREENSHOT_QUEUE} 张），请按 Alt+Shift+G 发送`)
      return
    }
    try {
      const dataUrl = await captureOne()
      if (!dataUrl) return
      const next = [...shotQueueRef.current, dataUrl].slice(0, MAX_SCREENSHOT_QUEUE)
      shotQueueRef.current = next
      setShotQueue(next)
      showToast(`已暂存截图 ${next.length}/${MAX_SCREENSHOT_QUEUE}（Alt+Shift+G 合并求解）`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : '截图失败')
    }
  }, [captureOne, showToast])

  const sendScreenshotQueue = useCallback(
    async (mode: 'solve' | 'debug' = 'solve'): Promise<void> => {
      if (shotQueueRef.current.length === 0) {
        showToast('截图队列为空，请先按 Alt+Shift+A 截图入队')
        return
      }
      const sessionId = await requireSession()
      if (!sessionId) return
      const batch = [...shotQueueRef.current]
      try {
        const ok = await submitScreenshots(sessionId, batch, mode)
        // 失败时保留队列，方便重试或切备机
        if (ok) clearScreenshotQueue()
      } catch (error) {
        setStreaming(false)
        showToast(error instanceof Error ? error.message : '多图问答失败')
      }
    },
    [clearScreenshotQueue, requireSession, showToast, submitScreenshots]
  )

  const debugWithScreenshot = useCallback(async (): Promise<void> => {
    const sessionId = await requireSession()
    if (!sessionId) return
    try {
      const dataUrl = await captureOne()
      if (!dataUrl) return
      const queued = shotQueueRef.current
      const images = [...queued, dataUrl].slice(-MAX_SCREENSHOT_QUEUE)
      const prevQuestion = queued.length === 0 && questionRef.current ? `上一题背景：${questionRef.current}\n` : ''
      const ok = await submitScreenshots(
        sessionId,
        images,
        'debug',
        prevQuestion
          ? `${prevQuestion}请结合截图中的报错与代码给出 1 句根因、最小修复代码与修改点。`
          : undefined
      )
      if (ok && queued.length > 0) clearScreenshotQueue()
    } catch (error) {
      setStreaming(false)
      showToast(error instanceof Error ? error.message : '报错截图失败')
    }
  }, [captureOne, clearScreenshotQueue, requireSession, showToast, submitScreenshots])

  const silentAbort = useCallback((): void => {
    requestIdRef.current = null
    setStreaming(false)
    setQuestion('')
    setAnswer('')
    answerRef.current = ''
    answerVisibleRef.current = false
    setFillerLine('')
    setFollowupHint('')
    onSilentAbortCleanup()
    setAbortFiller(ABORT_FILLER_LINE)
    diag('Alt+X 静默中止：已停止生成，保留收尾垫话')
  }, [diag, onSilentAbortCleanup])

  const resetForSessionEnd = useCallback((): void => {
    requestIdRef.current = null
    setStreaming(false)
    setQuestion('')
    setAnswer('')
    answerRef.current = ''
    answerVisibleRef.current = false
    lastQuestionAtRef.current = 0
    setFillerLine('')
    setAbortFiller('')
    setFollowupHint('')
    clearScreenshotQueue()
  }, [clearScreenshotQueue])

  const resetForRebuild = useCallback((): void => {
    requestIdRef.current = null
    setStreaming(false)
    setQuestion('')
    questionRef.current = ''
    setAnswer('')
    answerRef.current = ''
    answerVisibleRef.current = false
    setFillerLine('')
    setAbortFiller('')
    setFollowupHint('')
    clearScreenshotQueue()
  }, [clearScreenshotQueue])

  /* 稳定 ref，保证事件订阅只在挂载时注册一次 */
  const showToastRef = useRef(showToast)
  showToastRef.current = showToast
  const refreshSessionRef = useRef(refreshSession)
  refreshSessionRef.current = refreshSession
  const triggerPanicRef = useRef(triggerPanic)
  triggerPanicRef.current = triggerPanic
  const handleAskCommandRef = useRef(handleAskCommand)
  handleAskCommandRef.current = handleAskCommand
  const takeScreenshotRef = useRef(takeScreenshot)
  takeScreenshotRef.current = takeScreenshot
  const enqueueScreenshotRef = useRef(enqueueScreenshot)
  enqueueScreenshotRef.current = enqueueScreenshot
  const sendScreenshotQueueRef = useRef(sendScreenshotQueue)
  sendScreenshotQueueRef.current = sendScreenshotQueue
  const debugWithScreenshotRef = useRef(debugWithScreenshot)
  debugWithScreenshotRef.current = debugWithScreenshot
  const silentAbortRef = useRef(silentAbort)
  silentAbortRef.current = silentAbort

  useEffect(() => {
    const unsubscribers = [
      window.api.subscribe('ai:token', (payload) => {
        const { requestId, token } = payload as { requestId: string; token: string }
        if (requestId !== requestIdRef.current) return
        // 先同步更新 ref，避免 StrictMode 双调或批处理延迟导致 triggerPanic/silentAbort 读到旧稿
        answerRef.current += token
        setAnswer(answerRef.current)
      }),

      window.api.subscribe('ai:firstToken', (payload) => {
        const { requestId } = payload as { requestId: string }
        if (requestId !== requestIdRef.current) return
        setFillerLine('')
      }),

      window.api.subscribe('ai:replace', (payload) => {
        const { requestId, text } = payload as { requestId: string; text: string }
        if (requestId !== requestIdRef.current) return
        answerRef.current = text
        setAnswer(text)
      }),

      window.api.subscribe('ai:done', (payload) => {
        const { requestId, error, turnId, aborted } = payload as {
          requestId: string
          error?: string
          turnId?: string
          aborted?: boolean
        }
        if (requestId !== requestIdRef.current) return
        setStreaming(false)
        if (aborted) {
          setQuestion('')
          questionRef.current = ''
          setAnswer('')
          answerRef.current = ''
          setFillerLine('')
          return
        }
        if (error) {
          showToastRef.current(error)
          return
        }
        if (!turnId) return
        void refreshSessionRef.current().then(() => {
          if (requestIdRef.current !== requestId) return
          // 仅清空临时实时流 state（已转入 historyItems），保留 questionRef / answerRef 供 Alt+E 纠偏与 Alt+4 极简重述引用
          setQuestion('')
          setAnswer('')
          setFillerLine('')
        })
      }),

      window.api.subscribe('ai:kbTruncated', (payload) => {
        const info = payload as {
          usedEntries: number
          totalEntries: number
          cutChars?: number
          contentLimit?: number
          shrunkByBudget?: boolean
        }
        const parts: string[] = []
        if (info.usedEntries < info.totalEntries) {
          parts.push(`只注入了 ${info.usedEntries}/${info.totalEntries} 条`)
        }
        if ((info.cutChars ?? 0) > 0) {
          parts.push(`每条最多 ${info.contentLimit ?? '?'} 字，共裁掉 ${info.cutChars} 字`)
        }
        if (info.shrunkByBudget) {
          parts.push('总预算不足已进一步压缩')
        }
        showToastRef.current(
          parts.length
            ? `知识库已截断（${parts.join('；')}），回答可能未覆盖全部资料`
            : '知识库上下文过长，已按预算自动截断'
        )
      }),

      window.api.subscribe('overlay:command', (payload) => {
        const action = (payload as { action?: AskCommand }).action
        if (action === 'regenerate' || action === 'expand') void handleAskCommandRef.current(action)
      }),

      window.api.subscribe('overlay:panic', (payload) => {
        const slot = Number((payload as { slot?: number }).slot ?? 0)
        if (slot < 1 || slot > 5) return
        void triggerPanicRef.current(slot)
      }),

      window.api.subscribe('overlay:clear', () => silentAbortRef.current()),

      window.api.subscribe('shortcut:screenshot', () => {
        void takeScreenshotRef.current()
      }),

      window.api.subscribe('overlay:capture-queue', (payload) => {
        const mode = (payload as { mode?: 'append' | 'send' | 'debug' })?.mode
        if (mode === 'append') void enqueueScreenshotRef.current()
        else if (mode === 'send') void sendScreenshotQueueRef.current('solve')
        else if (mode === 'debug') void debugWithScreenshotRef.current()
      })
    ]

    return () => {
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current)
      for (const unsubscribe of unsubscribers) unsubscribe()
    }
  }, [])

  /* 渲染端键盘兜底：Alt+X 静默中止 */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const isAltX =
        event.altKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        (event.code === 'KeyX' || event.key.toLowerCase() === 'x')
      if (isAltX) {
        event.preventDefault()
        void window.api.ai.abort()
        silentAbortRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return {
    question,
    answer,
    streaming,
    fillerLine,
    abortFiller,
    followupHint,
    shotQueueCount: shotQueue.length,
    questionRef,
    answerRef,
    answerVisibleRef,
    lastQuestionAtRef,
    showFollowupHint,
    handleQuestion,
    takeScreenshot,
    enqueueScreenshot,
    sendScreenshotQueue,
    debugWithScreenshot,
    clearScreenshotQueue,
    triggerPanic,
    handleAskCommand,
    runOverrideReask,
    silentAbort,
    resetForSessionEnd,
    resetForRebuild
  }
}
