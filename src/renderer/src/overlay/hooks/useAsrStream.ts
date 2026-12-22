import { useCallback, useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import {
  FRAGMENT_MERGE_MS,
  isImmediateQuestion,
  isRepeatingAnswer,
  isShortFollowUpOrPrompt,
  MAX_PENDING_MS
} from '@shared/utterances'
import { useAudioCapture } from '../useAudioCapture'

export type AudioSource = 'microphone' | 'system' | 'mute'

export interface AsrStatus {
  state: 'idle' | 'connecting' | 'listening' | 'error'
  message: string
  partialText?: string
}

export interface UseAsrStreamParams {
  candidateContextEnabled: boolean
  requireSession: () => Promise<string | null>
  showToast: (message: string) => void
  showFollowupHint: (message: string) => void
  diag: (msg: string) => void
  onQuestionReady: (text: string) => Promise<void>
  answerRef: MutableRefObject<string>
  answerVisibleRef: MutableRefObject<boolean>
  lastQuestionAtRef: MutableRefObject<number>
}

export interface UseAsrStreamResult {
  capture: ReturnType<typeof useAudioCapture>
  status: AsrStatus
  level: number
  switchSource: (next: AudioSource) => Promise<void>
  clearPendingFragments: () => void
  resetAsrStatus: (message?: string) => void
}

/**
 * 语音采集、ASR 状态/电平订阅与转写碎片聚合 Hook。
 *
 * 订阅 `asr:status` / `asr:level` / `asr:utterance` / `asr:dropped` / `overlay:setSource`，
 * 通过 ref 保持回调最新，确保 IPC 监听只在挂载时注册一次，避免重注册丢事件。
 */
export function useAsrStream(params: UseAsrStreamParams): UseAsrStreamResult {
  const {
    candidateContextEnabled,
    requireSession,
    showToast,
    showFollowupHint,
    diag,
    onQuestionReady,
    answerRef,
    answerVisibleRef,
    lastQuestionAtRef
  } = params

  const [status, setStatus] = useState<AsrStatus>({ state: 'idle', message: '' })
  const [level, setLevel] = useState(0)

  const capture = useAudioCapture(showToast)
  const captureRef = useRef(capture)
  captureRef.current = capture

  /* 旁听开关实时同步到采集侧与主进程 */
  useEffect(() => {
    captureRef.current.setCandidateContext(candidateContextEnabled)
    void window.api.asr.setCandidateContext(candidateContextEnabled)
  }, [candidateContextEnabled])

  /* ---------------------------- 转写碎片合并 ---------------------------- */

  const pendingRef = useRef('')
  const pendingStartRef = useRef(0)
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearPendingFragments = useCallback((): void => {
    if (pendingTimerRef.current) {
      clearTimeout(pendingTimerRef.current)
      pendingTimerRef.current = null
    }
    pendingRef.current = ''
    pendingStartRef.current = 0
  }, [])

  const onQuestionReadyRef = useRef(onQuestionReady)
  onQuestionReadyRef.current = onQuestionReady

  const flushPendingFragments = useCallback(
    (reason: string): void => {
      if (pendingTimerRef.current) {
        clearTimeout(pendingTimerRef.current)
        pendingTimerRef.current = null
      }
      const text = pendingRef.current.trim()
      pendingRef.current = ''
      pendingStartRef.current = 0
      if (!text) return
      diag(`碎片聚合(${reason}) → 提问：「${text.slice(0, 40)}」共 ${text.length} 字`)
      void onQuestionReadyRef.current(text)
    },
    [diag]
  )

  const feedUtterance = useCallback(
    (raw: string): void => {
      const text = String(raw ?? '').trim()
      if (!text) return

      if (answerVisibleRef.current && isRepeatingAnswer(text, answerRef.current)) {
        diag(`回声丢弃：与屏幕答案重合过高「${text.slice(0, 36)}」`)
        showFollowupHint('已忽略与答案重复的语音（可能是您在念稿）')
        return
      }

      if (answerVisibleRef.current && isShortFollowUpOrPrompt(text, lastQuestionAtRef.current)) {
        diag(`短催促合并：不新建题目卡片「${text}」`)
        showFollowupHint('对方在等你回答 · 上一题答案保持不动')
        return
      }

      const now = Date.now()
      if (!pendingRef.current) pendingStartRef.current = now
      const merged = `${pendingRef.current}${text}`

      if (pendingTimerRef.current) {
        clearTimeout(pendingTimerRef.current)
        pendingTimerRef.current = null
      }

      const heldTooLong = now - pendingStartRef.current >= MAX_PENDING_MS
      if (isImmediateQuestion(merged) || merged.length >= 140 || heldTooLong) {
        pendingRef.current = ''
        pendingStartRef.current = 0
        diag(`完整句 → 立即提问：「${merged.slice(0, 40)}」共 ${merged.length} 字`)
        void onQuestionReadyRef.current(merged)
        return
      }

      pendingRef.current = merged
      diag(
        `半句暂存：「${merged.slice(0, 40)}」共 ${merged.length} 字，等 ${FRAGMENT_MERGE_MS}ms`
      )
      pendingTimerRef.current = setTimeout(
        () => flushPendingFragments('静默到期'),
        FRAGMENT_MERGE_MS
      )
    },
    [answerRef, answerVisibleRef, diag, flushPendingFragments, lastQuestionAtRef, showFollowupHint]
  )

  const feedUtteranceRef = useRef(feedUtterance)
  feedUtteranceRef.current = feedUtterance

  /* ------------------------------ 语音源切换 ------------------------------ */

  const switchSource = useCallback(
    async (next: AudioSource): Promise<void> => {
      diag(`switchSource(${next}) 进入处理器`)
      if (next === 'mute') {
        captureRef.current.stop()
        await window.api.asr.stop()
        setStatus({ state: 'idle', message: '已静音' })
        diag('switchSource(mute) 完成')
        return
      }

      const sessionId = await requireSession()
      diag(`switchSource(${next}) sessionId=${sessionId ?? 'null'}`)
      if (!sessionId) return

      const ok = await captureRef.current.start(next, {
        candidateContext: candidateContextEnabled
      })
      diag(`switchSource(${next}) capture.start=${ok}`)
      if (!ok) {
        void window.api.asr.stop()
        setStatus({ state: 'idle', message: '音频采集未启动' })
        return
      }

      const settings = await window.api.settings.get()
      const t0 = Date.now()
      const started = (await window.api.asr.start({
        provider: settings.asrProvider,
        audioSource: next
      })) as boolean
      diag(
        `switchSource(${next}) asr.start=${started}（耗时 ${Date.now() - t0}ms, provider=${settings.asrProvider}）`
      )

      if (!started) {
        showToast('语音识别启动失败，请检查设置中的语音识别配置')
        captureRef.current.stop()
        return
      }
      void window.api.asr.setCandidateContext(candidateContextEnabled)
    },
    [candidateContextEnabled, diag, requireSession, showToast]
  )

  const switchSourceRef = useRef(switchSource)
  switchSourceRef.current = switchSource
  const showToastRef = useRef(showToast)
  showToastRef.current = showToast
  const diagRef = useRef(diag)
  diagRef.current = diag

  /* ------------------------------ IPC 订阅 ------------------------------ */

  const lastWarningAtRef = useRef(0)

  useEffect(() => {
    const unsubscribers = [
      window.api.subscribe('asr:status', (payload) => {
        const event = payload as AsrStatus
        setStatus(event)
        if (event.state === 'error') showToastRef.current(event.message)
      }),

      window.api.subscribe('asr:warning', (payload) => {
        const now = Date.now()
        if (now - lastWarningAtRef.current < 10_000) return
        lastWarningAtRef.current = now
        const message = (payload as { message?: string })?.message
        if (message) showToastRef.current(message)
      }),

      window.api.subscribe('asr:level', (payload) => setLevel(payload as number)),

      window.api.subscribe('asr:utterance', (payload) => {
        const { text } = payload as { text: string }
        diagRef.current(`收到转写：「${String(text ?? '').slice(0, 40)}」`)
        feedUtteranceRef.current(text)
      }),

      window.api.subscribe('asr:dropped', (payload) => {
        const { text, reason } = payload as { text: string; reason: string }
        diagRef.current(`丢弃(${reason})：「${text}」`)
      }),

      window.api.subscribe('overlay:setSource', (payload) => {
        const source = (payload as { source: AudioSource }).source
        diagRef.current(`收到语音源热键: ${source}（当前 ${captureRef.current.source}）`)
        void switchSourceRef.current(captureRef.current.source === source ? 'mute' : source)
      })
    ]

    return () => {
      clearPendingFragments()
      for (const unsubscribe of unsubscribers) unsubscribe()
    }
  }, [clearPendingFragments])

  const resetAsrStatus = useCallback((message = ''): void => {
    setStatus({ state: 'idle', message })
  }, [])

  return {
    capture,
    status,
    level,
    switchSource,
    clearPendingFragments,
    resetAsrStatus
  }
}
