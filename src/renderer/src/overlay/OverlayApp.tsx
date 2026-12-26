import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { selectActiveSession } from '@shared/sessions'
import type { ConversationTurn, InterviewSession } from '@shared/types'
import { parseHexColor, pickReadableTextColor, relativeLuminance } from '@shared/overlayColor'
import { DIM_FACTOR } from '@shared/overlayIdle'
import { OverlayOverrideBar } from './components/OverlayOverrideBar'
import { OverlayToolbar } from './components/OverlayToolbar'
import { OverlayTurnList, type OverlayTurnItem } from './components/OverlayTurnList'
import { useAiStream } from './hooks/useAiStream'
import { useAsrStream, type AudioSource } from './hooks/useAsrStream'
import { hexToRgba, hexToRgbTriplet, useOverlaySettings } from './hooks/useOverlaySettings'

/** 与主进程 OVERLAY_MIN 保持一致，用于本地钳位，避免每动一像素就发一次越界请求 */
const MIN_SIZE = { width: 360, height: 160 }
const LIVE_TURN_ID = '__live__'

export default function OverlayApp(): JSX.Element {
  /* ------------------------------ 窗口与会话状态 ------------------------------ */

  const [collapsed, setCollapsed] = useState(false)
  const [pinned, setPinned] = useState(true)
  const [clickThrough, setClickThrough] = useState(false)
  const [turns, setTurns] = useState<ConversationTurn[]>([])
  const turnsRef = useRef<ConversationTurn[]>([])
  turnsRef.current = turns

  const [hasSession, setHasSession] = useState(false)
  const [sessionTitle, setSessionTitle] = useState('')
  const [blockedHint, setBlockedHint] = useState(false)
  const [toastText, setToastText] = useState('')
  const [recapLines, setRecapLines] = useState<string[]>([])

  const sessionIdRef = useRef<string | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const liveRef = useRef<HTMLDivElement | null>(null)
  const followTailRef = useRef(true)

  /* Alt+E 极速纠偏状态 */
  const [overrideOpen, setOverrideOpen] = useState(false)
  const [overrideText, setOverrideText] = useState('')
  const [overrideSecondsLeft, setOverrideSecondsLeft] = useState(0)
  const overrideInputRef = useRef<HTMLInputElement | null>(null)
  const overrideOpenRef = useRef(false)
  overrideOpenRef.current = overrideOpen
  const overrideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const overrideTickRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const showToast = useCallback((message: string): void => {
    setToastText(message)
    window.setTimeout(() => {
      setToastText((current) => (current === message ? '' : current))
    }, 4000)
  }, [])

  const diag = useCallback((msg: string): void => {
    try {
      window.api.diag.log(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${msg}`)
    } catch {
      /* 诊断日志失败不影响功能 */
    }
  }, [])

  /* 挂载时同步主进程收起/置顶态 */
  useEffect(() => {
    void window.api.overlay.isCollapsed().then((value) => setCollapsed(value === true))
    void window.api.overlay.isAlwaysOnTop().then((value) => setPinned(value === true))
    void window.api.overlay.isClickThrough().then((value) => setClickThrough(value === true))
  }, [])

  useEffect(() => {
    document.body.classList.toggle('ring-mode', collapsed)
  }, [collapsed])

  /* 仅调试模式挂载全局鼠标命中诊断，消除生产态 getComputedStyle 强制回流 */
  useEffect(() => {
    const debugEnabled =
      window.location.search.includes('diag=1') ||
      window.localStorage.getItem('ia-debug-clicks') === '1'
    if (!debugEnabled) return
    diag('overlay 挂载，开始记录输入事件（debug）')
    const describe = (target: EventTarget | null): string => {
      if (!(target instanceof Element)) return String(target)
      const tag = target.tagName.toLowerCase()
      const cls = typeof target.className === 'string' ? target.className.slice(0, 70) : ''
      const text = (target.textContent || '').trim().slice(0, 24)
      let region = ''
      try {
        const cs = window.getComputedStyle(target)
        region =
          cs.getPropertyValue('-webkit-app-region') ||
          (cs as unknown as { webkitAppRegion?: string }).webkitAppRegion ||
          ''
      } catch {
        /* ignore */
      }
      return `<${tag} class="${cls}" text="${text}" app-region="${region}">`
    }

    const onDown = (event: MouseEvent): void => diag(`mousedown ${describe(event.target)}`)
    const onClick = (event: MouseEvent): void => diag(`click     ${describe(event.target)}`)

    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('click', onClick, true)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('click', onClick, true)
    }
  }, [diag])

  /* ------------------------------ Alt+E 极速纠偏 ------------------------------ */

  const clearOverrideTimer = useCallback((): void => {
    if (overrideTimerRef.current) {
      clearTimeout(overrideTimerRef.current)
      overrideTimerRef.current = null
    }
    if (overrideTickRef.current) {
      clearInterval(overrideTickRef.current)
      overrideTickRef.current = null
    }
    setOverrideSecondsLeft(0)
  }, [])

  const closeOverride = useCallback((): void => {
    clearOverrideTimer()
    setOverrideOpen(false)
    setOverrideText('')
    void window.api.overlay.setInputMode(false)
  }, [clearOverrideTimer])

  const startOverrideCountdown = useCallback((): void => {
    clearOverrideTimer()
    setOverrideSecondsLeft(60)
    overrideTimerRef.current = setTimeout(() => closeOverride(), 60000)
    overrideTickRef.current = setInterval(() => {
      setOverrideSecondsLeft((prev) => (prev > 1 ? prev - 1 : 0))
    }, 1000)
  }, [clearOverrideTimer, closeOverride])

  const openOverride = useCallback((): void => {
    if (!turnsRef.current.length) {
      showToast('还没有可以纠偏的上一题')
      return
    }
    setOverrideText('')
    setOverrideOpen(true)
    void window.api.overlay.setInputMode(true)
    startOverrideCountdown()
    diag('Alt+E 打开纠偏输入框')
  }, [diag, showToast, startOverrideCountdown])

  const handleOverrideChange = useCallback(
    (next: string): void => {
      setOverrideText(next)
      if (overrideOpenRef.current) startOverrideCountdown()
    },
    [startOverrideCountdown]
  )

  useEffect(() => {
    if (!overrideOpen) return
    const id = window.setTimeout(() => overrideInputRef.current?.focus(), 30)
    return () => window.clearTimeout(id)
  }, [overrideOpen])

  /* ------------------------------ 会话刷新 ------------------------------ */

  const clearAnswerLockRef = useRef<() => void>(() => {})

  const refreshSession = useCallback(async (): Promise<void> => {
    const sessions = (await window.api.session.list()) as InterviewSession[]
    const active = selectActiveSession(sessions, 'formal')
    sessionIdRef.current = active?.id ?? null
    setHasSession(!!active)
    if (!active) clearAnswerLockRef.current()
    setSessionTitle(active?.title ?? '')
    setTurns(active?.turns ?? [])
  }, [])

  const requireSession = useCallback(async (): Promise<string | null> => {
    await refreshSession()
    if (sessionIdRef.current) {
      setBlockedHint(false)
      return sessionIdRef.current
    }
    setBlockedHint(true)
    showToast('还没有进行中的面试，请先在主窗口点击「开始面试」')
    return null
  }, [refreshSession, showToast])

  /* ------------------------------ 核心自定义 Hooks ------------------------------ */

  const clearPendingFragmentsRef = useRef<() => void>(() => {})
  const resetAsrStatusRef = useRef<(message?: string) => void>(() => {})

  const onSilentAbortCleanup = useCallback((): void => {
    resetAsrStatusRef.current('')
    clearPendingFragmentsRef.current()
    if (overrideOpenRef.current) closeOverride()
  }, [closeOverride])

  const ai = useAiStream({
    sessionIdRef,
    turnsRef,
    requireSession,
    refreshSession,
    showToast,
    diag,
    onSilentAbortCleanup
  })

  clearAnswerLockRef.current = () => {
    ai.answerVisibleRef.current = false
    ai.lastQuestionAtRef.current = 0
  }

  const settings = useOverlaySettings({
    answer: ai.answer,
    streaming: ai.streaming
  })

  const asr = useAsrStream({
    candidateContextEnabled: settings.candidateContextEnabled,
    requireSession,
    showToast,
    showFollowupHint: ai.showFollowupHint,
    diag,
    onQuestionReady: ai.handleQuestion,
    answerRef: ai.answerRef,
    answerVisibleRef: ai.answerVisibleRef,
    lastQuestionAtRef: ai.lastQuestionAtRef
  })

  clearPendingFragmentsRef.current = asr.clearPendingFragments
  resetAsrStatusRef.current = asr.resetAsrStatus

  const captureRef = useRef(asr.capture)
  captureRef.current = asr.capture

  const submitOverride = useCallback(async (): Promise<void> => {
    const said = overrideText.replace(/\s+/g, ' ').trim()
    if (!said) {
      showToast('请先输入你实际说的话')
      return
    }
    const target = ai.questionRef.current
    if (!target) {
      showToast('还没有可重刷的题目')
      return
    }
    const sessionId = sessionIdRef.current ?? (await requireSession())
    if (!sessionId) return

    const list = turnsRef.current
    const currentSaved = list.at(-1)?.question === target ? list.at(-1) : undefined
    const targetTurn = currentSaved ? list.at(-2) : list.at(-1)
    if (!targetTurn) {
      showToast('这是第一题，前面没有可纠正的口述')
      return
    }

    const written = (await window.api.ai.overrideLastSpoken({
      sessionId,
      turnId: targetTurn.id,
      text: said
    })) as { ok: boolean; error?: string }
    if (!written?.ok) {
      showToast(written?.error || '纠偏写入失败')
      return
    }

    diag(`纠偏 turn=${targetTurn.id}「${said.slice(0, 40)}」→ 重刷「${target.slice(0, 30)}」`)
    closeOverride()
    await refreshSession()

    const ok = await ai.runOverrideReask({
      sessionId,
      targetQuestion: target,
      currentSaved
    })
    if (ok) showToast('已按你的实际口述重刷这一题')
  }, [ai, closeOverride, diag, overrideText, refreshSession, requireSession, showToast])

  /* ------------------------------ 窗口控制 ------------------------------ */

  const toggleCollapsed = useCallback((): void => {
    diag('toggleCollapsed 进入处理器')
    void window.api.overlay.toggleCollapsed()
  }, [diag])

  const togglePin = useCallback((): void => {
    diag('togglePin 进入处理器')
    setPinned((current) => {
      const next = !current
      void window.api.overlay.setAlwaysOnTop(next)
      showToast(next ? '提示板已置顶' : '提示板已取消置顶')
      return next
    })
  }, [showToast, diag])

  const closeOverlay = useCallback((): void => {
    diag('closeOverlay 进入处理器')
    captureRef.current.stop()
    void window.api.asr.stop().then(() => window.api.overlay.hide())
  }, [diag])

  const handleSwitchSource = useCallback(
    (next: AudioSource): void => {
      void asr.switchSource(next)
    },
    [asr.switchSource]
  )

  const handleTakeScreenshot = useCallback((): void => {
    void ai.takeScreenshot()
  }, [ai.takeScreenshot])

  const handleLinkBlocked = useCallback(
    (url: string): void => {
      showToast(`已拦截非 http(s) 链接：${url}`)
    },
    [showToast]
  )

  const handleSubmitOverride = useCallback((): void => {
    void submitOverride()
  }, [submitOverride])

  const onResizePointerDown = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault()
    if (event.detail >= 2) {
      void window.api.overlay.resizeTo(0, 0)
      return
    }
    const startX = event.screenX
    const startY = event.screenY
    const startW = window.innerWidth
    const startH = window.innerHeight

    const onMove = (move: PointerEvent): void => {
      const width = Math.max(MIN_SIZE.width, startW + (move.screenX - startX))
      const height = Math.max(MIN_SIZE.height, startH + (move.screenY - startY))
      void window.api.overlay.resizeTo(width, height)
    }
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      document.body.classList.remove('resizing')
    }
    document.body.classList.add('resizing')
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }, [])

  /* ------------------------------ 窗口生命周期副作用 ------------------------------ */

  useEffect(() => {
    void refreshSession()
  }, [refreshSession])

  useEffect(() => {
    const report = (tag: string): void => {
      const shell = document.querySelector('[data-testid="overlay-shell"]')
      const shellWidth = shell ? Math.round(shell.getBoundingClientRect().width) : 0
      diag(
        `layout(${tag}) shell=${shellWidth} inner=${window.innerWidth}x${window.innerHeight} ` +
          `dpr=${window.devicePixelRatio}`
      )
    }
    const raf = requestAnimationFrame(() => report('raf'))
    const timers = [500, 1500].map((ms) => window.setTimeout(() => report(`${ms}ms`), ms))
    const onResize = (): void => report('resize')
    window.addEventListener('resize', onResize)
    return () => {
      cancelAnimationFrame(raf)
      for (const timer of timers) window.clearTimeout(timer)
      window.removeEventListener('resize', onResize)
    }
  }, [diag])

  const openOverrideRef = useRef(openOverride)
  openOverrideRef.current = openOverride
  const closeOverrideRef = useRef(closeOverride)
  closeOverrideRef.current = closeOverride
  const refreshSessionRef = useRef(refreshSession)
  refreshSessionRef.current = refreshSession
  const showToastRef = useRef(showToast)
  showToastRef.current = showToast
  const resetForSessionEndRef = useRef(ai.resetForSessionEnd)
  resetForSessionEndRef.current = ai.resetForSessionEnd
  const resetForRebuildRef = useRef(ai.resetForRebuild)
  resetForRebuildRef.current = ai.resetForRebuild

  useEffect(() => {
    const unsubscribers = [
      window.api.subscribe('session:ended', () => {
        captureRef.current.stop()
        void window.api.asr.stop()
        clearPendingFragmentsRef.current()
        sessionIdRef.current = null
        setHasSession(false)
        setSessionTitle('')
        resetAsrStatusRef.current('')
        resetForSessionEndRef.current()
        void window.api.overlay.hide()
      }),

      window.api.subscribe('data:changed', () => {
        void refreshSessionRef.current()
      }),

      window.api.subscribe('overlay:hidden', () => {
        captureRef.current.stop()
        clearPendingFragmentsRef.current()
        if (overrideOpenRef.current) closeOverrideRef.current()
      }),

      window.api.subscribe('overlay:collapsed-changed', (value) => {
        setCollapsed(value === true)
      }),

      window.api.subscribe('overlay:click-through-changed', (value) => {
        setClickThrough(value === true)
      }),

      window.api.subscribe('overlay:rebuilt', () => {
        clearPendingFragmentsRef.current()
        resetAsrStatusRef.current('')
        resetForRebuildRef.current()
        showToastRef.current('提示板已重建，语音识别已停止，请重新点击「麦克风」或「系统音频」')
      }),

      window.api.subscribe('overlay:override-open', () => openOverrideRef.current()),

      window.api.subscribe('overlay:visibility', () => {
        void refreshSessionRef.current()
      }),

      window.api.subscribe('overlay:scroll', (payload) => {
        const box = scrollRef.current
        if (!box) return
        followTailRef.current = false
        const delta = payload && typeof payload === 'object' && 'direction' in payload && (payload as { direction?: string }).direction === 'up' ? -180 : 180
        box.scrollBy({ top: delta, behavior: 'smooth' })
      }),

      window.api.subscribe('overlay:recap', (payload) => {
        if (payload && typeof payload === 'object' && 'lines' in payload && Array.isArray((payload as { lines?: unknown }).lines)) {
          const lines = ((payload as { lines: unknown[] }).lines).map((item) => String(item ?? '').trim()).filter(Boolean)
          if (lines.length > 0) setRecapLines(lines.slice(0, 3))
        }
      })
    ]

    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe()
    }
  }, [])

  /* ------------------------------ 聊天流数据源与自动滚动 ------------------------------ */

  const historyItems = useMemo<OverlayTurnItem[]>(
    () =>
      turns.map((turn) => ({
        id: turn.id,
        question: turn.question,
        answer: turn.answer
      })),
    [turns]
  )

  const items = useMemo<OverlayTurnItem[]>(
    () =>
      ai.question
        ? [...historyItems, { id: LIVE_TURN_ID, question: ai.question, answer: ai.answer }]
        : historyItems,
    [historyItems, ai.question, ai.answer]
  )

  useEffect(() => {
    const box = scrollRef.current
    if (!box || !followTailRef.current) return
    box.scrollTop = box.scrollHeight
  }, [items.length, ai.answer])

  /* ------------------------------ 渲染 ------------------------------ */

  const statusLabel = useMemo(() => {
    if (asr.status.state === 'error') return asr.status.message
    if (asr.capture.source === 'mute') {
      return '已静音'
    }
    if (ai.streaming) return '正在生成回答…'
    if (asr.status.message) return asr.status.message
    if (asr.capture.running) return '正在聆听…'
    return '等待语音…'
  }, [asr.status, asr.capture.source, asr.capture.running, ai.streaming, hasSession])

  const statusTone =
    asr.status.state === 'error'
      ? 'bg-status-danger'
      : asr.capture.running
        ? 'bg-accent'
        : 'bg-app-muted/45'

  if (collapsed) {
    return (
      <div className="flex h-screen w-screen items-center justify-center">
        <button
          type="button"
          data-testid="overlay-expand-ring"
          onClick={toggleCollapsed}
          aria-label="展开提示板（Ctrl+Enter）"
          className={`flex h-8 w-8 items-center justify-center rounded-full border-2 bg-transparent transition-colors duration-150 hover:border-accent hover:bg-accent/10 ${
            asr.status.state === 'error'
              ? 'border-status-danger/80'
              : asr.capture.running
                ? 'border-accent/85'
                : 'border-app-muted/45'
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${statusTone}`} />
        </button>
      </div>
    )
  }

  if (settings.overlayVisibility <= 0) {
    return <div className="fixed inset-0 p-1.5" data-testid="overlay-hidden" />
  }

  const effectiveOpacity = Math.max(
    0,
    Math.min(1, settings.opacity * settings.overlayVisibility * (settings.dimmed ? DIM_FACTOR : 1))
  )
  const readableTextColor = pickReadableTextColor(
    settings.overlayBgColor,
    settings.overlayTextColor
  )

  const bgRgbTriplet = hexToRgbTriplet(settings.overlayBgColor)
  const bgRgb = parseHexColor(settings.overlayBgColor) ?? [0, 0, 0]
  const isDarkPanel = relativeLuminance(bgRgb) <= 0.5

  return (
    <div className="fixed inset-0 p-1.5">
      <div
        className="overlay-shell flex h-full w-full min-w-0 flex-col overflow-hidden rounded-xl"
        style={
          {
            ['--overlay-alpha' as string]: effectiveOpacity,
            ['--overlay-bg' as string]: bgRgbTriplet,
            ['--app-text' as string]: hexToRgbTriplet(readableTextColor),
            ['--app-muted' as string]: isDarkPanel ? '204 202 196' : '95 93 88',
            ['--app-border' as string]: isDarkPanel ? '255 255 255' : '24 24 22',
            background: hexToRgba(settings.overlayBgColor, effectiveOpacity)
          } as CSSProperties
        }
        data-testid="overlay-shell"
      >
        {overrideOpen && (
          <OverlayOverrideBar
            inputRef={overrideInputRef}
            value={overrideText}
            secondsLeft={overrideSecondsLeft}
            onChange={handleOverrideChange}
            onSubmit={handleSubmitOverride}
            onClose={closeOverride}
          />
        )}

        {recapLines.length > 0 && (
          <div className="border-b border-app-border/15 bg-app-surface/90 px-3 py-2 text-xs text-app-text">
            <div className="mb-1 flex items-center justify-between">
              <span className="font-medium text-accent">30 秒前情提要</span>
              <button
                type="button"
                onClick={() => setRecapLines([])}
                className="text-[11px] text-app-muted hover:text-app-text"
              >
                收起
              </button>
            </div>
            <ul className="space-y-0.5 text-[11px] leading-relaxed text-app-text/90">
              {recapLines.map((line, idx) => (
                <li key={idx}>{line}</li>
              ))}
            </ul>
          </div>
        )}

        <OverlayToolbar
          statusTone={statusTone}
          statusLabel={statusLabel}
          level={asr.level}
          currentSource={asr.capture.source}
          hasSession={hasSession}
          pinned={pinned}
          collapsed={collapsed}
          clickThrough={clickThrough}
          shotQueueCount={ai.shotQueueCount}
          onSwitchSource={handleSwitchSource}
          onTakeScreenshot={handleTakeScreenshot}
          onSendShotQueue={() => void ai.sendScreenshotQueue('solve')}
          onClearShotQueue={ai.clearScreenshotQueue}
          onTogglePin={togglePin}
          onToggleClickThrough={() => void window.api.overlay.toggleClickThrough()}
          onToggleCollapsed={toggleCollapsed}
          onClose={closeOverlay}
        />

        {!collapsed && (
          <OverlayTurnList
            scrollRef={scrollRef}
            liveRef={liveRef}
            followTailRef={followTailRef}
            items={items}
            hasLiveQuestion={Boolean(ai.question)}
            streaming={ai.streaming}
            fillerLine={ai.fillerLine}
            followupHint={ai.followupHint}
            partialText={asr.status.partialText}
            abortFiller={ai.abortFiller}
            toastText={toastText}
            hasSession={hasSession}
            sessionTitle={sessionTitle}
            blockedHint={blockedHint}
            titleFont={settings.titleFont}
            fontSize={settings.fontSize}
            answerOnlyMode={settings.answerOnlyMode}
            onLinkBlocked={handleLinkBlocked}
          />
        )}

        {!collapsed && (
          <button
            type="button"
            data-testid="overlay-resize"
            aria-label="拖动调整提示板大小，双击恢复默认尺寸"
            onPointerDown={onResizePointerDown}
            className="no-drag overlay-resize-grip"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
              <path d="M11 1 1 11M11 5.5 5.5 11M11 10 10 11" />
            </svg>
          </button>
        )}
      </div>
    </div>
  )
}
