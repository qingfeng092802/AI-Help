import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { selectActiveSession } from '@shared/sessions'
import type { AppSettings, ConversationTurn, InterviewSession } from '@shared/types'
import OverlayAnswer from '../components/OverlayAnswer'
import { pickReadableTextColor } from '@shared/overlayColor'
import { DIM_FACTOR, shouldDim } from '@shared/overlayIdle'
import { applyThemeToDom, watchSystemTheme } from '../lib/theme'
import {
  buildCommandQuestion,
  buildRestateQuestion,
  mergeSupersededAnswers,
  type AskCommand
} from '@shared/askCommands'
import {
  FRAGMENT_MERGE_MS,
  isImmediateQuestion,
  isRepeatingAnswer,
  isShortFollowUpOrPrompt,
  MAX_PENDING_MS
} from '@shared/utterances'
import { pickFillerLine } from '@shared/fillerPhrases'
import { classifyQuestionType } from '@shared/promptTypes'
import { ABORT_FILLER_LINE, buildRescueAnswer, findPanicCard, PANIC_SLOTS } from '@shared/rescueCards'
import { useAudioCapture } from './useAudioCapture'

type AudioSource = 'microphone' | 'system' | 'mute'

/** 归一化一个 HEX 色值；非法输入回退到 fallback */
function normalizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed)) return trimmed.toUpperCase()
  return fallback
}

/** #RRGGBB → "r g b"（供 `--app-text` 这类 RGB 三元组变量使用） */
function hexToRgbTriplet(hex: string): string {
  const clean = hex.replace('#', '')
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((char) => char + char)
          .join('')
      : clean
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16)
  ].join(' ')
}

/** #RRGGBB + 透明度 → rgba()，用于提示板底色 */
function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgbTriplet(hex).split(' ').map(Number)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

interface AsrStatus {
  state: 'idle' | 'connecting' | 'listening' | 'error'
  message: string
  partialText?: string
}

/**
 * 收起/展开的尺寸由**主进程**决定（展开要回到用户拖出来的尺寸），
 * 渲染端不再自己算，只负责"现在是不是收起态"的显示。
 */
/** 与主进程 OVERLAY_MIN 保持一致，用于本地钳位，避免每动一像素就发一次越界请求 */
const MIN_SIZE = { width: 360, height: 160 }

/**
 * 半句暂存的静默窗口由 `@shared/utterances` 统一提供（FRAGMENT_MERGE_MS / MAX_PENDING_MS）。
 *
 * 关键教训：不能再靠「有没有句末标点」决定是否立即提问。火山给**每条**定稿都会
 * 自动加标点，被切断的碎片同样以「。」结尾 —— 2026-10-18 的真实场次里 96 条转写
 * 有 68 条因此被当成完整句立即提问，合并窗口一次都没轮到。
 * 现在只有「以问号结尾且有效字数 ≥10」才立即提问，其余都等静默窗口。
 */

function newRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `req-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export default function OverlayApp(): JSX.Element {
  /* ------------------------------ 状态 ------------------------------ */

  const [collapsed, setCollapsed] = useState(false)

  /**
   * 短追问 / 催促语防抖。
   *
   * 2026-11-10 真实 HR 面：07:30 问「有哪些交互细节」，候选人沉默 37 秒，
   * HR 补了一句「嗯，有吗？」被当成第 19 题重新发起生成，正在读的第 18 题
   * 答案被 setAnswer('') 顶走。这里记住「上一题何时提问、屏幕上有没有答案」，
   * 命中短催促时直接 return，既不新建卡片也不清空主视图。
   */
  const lastQuestionAtRef = useRef(0)
  const answerVisibleRef = useRef(false)

  /**
   * 短追问被拦下时，只在当前卡片底部追加一行静默提示，6 秒后自动消失。
   * 不改 question / answer / streaming，主视图一个像素都不刷新。
   */
  const [followupHint, setFollowupHint] = useState('')
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const showFollowupHint = useCallback((text: string): void => {
    setFollowupHint(text)
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current)
    hintTimerRef.current = setTimeout(() => setFollowupHint(''), 6000)
  }, [])

  /**
   * 挂载时向主进程问一次真实状态。
   * 收起成圆环时，兼容模式下窗口会被**重建**为透明窗口（transparent 只能在创建时指定），
   * 重建后 React 是全新实例、本地 state 是 false —— 不同步的话会渲染出展开态塞进 44px 窗口。
   */
  useEffect(() => {
    void window.api.overlay.isCollapsed().then((value) => setCollapsed(value === true))
    // 置顶状态也要同步：窗口重建后本地 useState(true) 是初值，用户取消过置顶就会显示错
    void window.api.overlay.isAlwaysOnTop().then((value) => setPinned(value === true))
  }, [])

  /** 收起态给 body 打标记，让整页透明（否则圆环外是深色方块） */
  useEffect(() => {
    document.body.classList.toggle('ring-mode', collapsed)
  }, [collapsed])
  const [pinned, setPinned] = useState(true)
  const [status, setStatus] = useState<AsrStatus>({ state: 'idle', message: '' })
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [streaming, setStreaming] = useState(false)
  /**
   * 屏幕上的答案原文。
   *
   * 两处要用最新值：回声判定（念稿拦截）与 Alt+4 极简重述。
   * `setAnswer` 的函数式更新拿得到最新值，但事件闭包里的 `answer` 是渲染时的旧值，
   * 所以统一镜像一份到 ref。
   */
  const answerRef = useRef('')
  /**
   * 首字到达前的垫话（灰黄色小字）：把 1–2 秒的首字延迟填掉。
   *
   * v2.0.25 起**没有「阅读锁定 / 新追问排队」了**：真实面试里
   * 「新追问已排队 · Alt+Shift+T 切换」这套流程要多按一次键，反而打断节奏。
   * 现在收到有效新问题就直接覆盖当前屏：主进程 `beginAskRequest()` 会自动
   * abort 上一题的流式请求（不额外烧 token），渲染端靠 requestId 丢掉旧请求
   * 残留的 token。真想强行打断、留一句收尾垫话，仍然按 Alt+X。
   */
  const [fillerLine, setFillerLine] = useState('')
  /** Alt+X 之后留在屏幕上的收尾垫话；空串表示不需要显示 */
  const [abortFiller, setAbortFiller] = useState('')
  /**
   * 布局不再依赖任何测量值。
   *
   * 历史（2026-11-11 连续三轮）：提示板正文只占窗口左侧约 1/3。
   * 依次试过 `h-screen/w-screen` → `h-full/w-full` → 用主进程 bounds 设像素宽高，
   * 都没根治。最后一次 diag 显示主进程 bounds 和 `innerWidth` 都是 896（一致），
   * 说明问题不在"读错尺寸"，而是**根容器的像素宽度被某个后续值覆盖**。
   *
   * 现在的做法：根容器 `fixed inset-0`，包含块就是视口本身，不经过任何 state、
   * 不读任何测量值——视口多宽就多宽，没有任何东西能把它改小。
   * 保留一条 `layout(...)` 诊断（shell 实际宽度 vs innerWidth），万一还不对，
   * 日志能直接指出是视口错了还是容器被压了。
   */
  const fillerSeqRef = useRef(0)
  /**
   * 当前题目文本的镜像。
   *
   * Alt+E 纠偏后要「带着口述重刷这一题」，而重刷发生在一次 IPC 往返之后，
   * 那时候 `question` 还是渲染时捕获的旧值，必须从 ref 里读。
   */
  const questionRef = useRef('')
  /**
   * Alt+E 极速纠偏输入框。
   *
   * 提示板平时 `focusable: false`，输入框放进来也打不出字，所以打开它时
   * 要让主进程临时把窗口改成可聚焦（`overlay:setInputMode`），
   * 提交/取消/超时立刻还原。
   */
  const [overrideOpen, setOverrideOpen] = useState(false)
  const [overrideText, setOverrideText] = useState('')
  const overrideInputRef = useRef<HTMLInputElement | null>(null)
  /** 供事件监听读取当前是否开着（监听只注册一次，闭包里的 state 是旧值） */
  const overrideOpenRef = useRef(false)
  overrideOpenRef.current = overrideOpen
  /** 纠偏框的自动收起定时器：忘在输入态会一直抢着会议窗口的键盘焦点 */
  const overrideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 本次面试已落库的全部问答（提示板按时间顺序滚动显示） */
  const [turns, setTurns] = useState<ConversationTurn[]>([])
  /** 全局热键的回调不在渲染闭包里，用 ref 拿最新一轮问答 */
  const turnsRef = useRef<ConversationTurn[]>([])
  const [level, setLevel] = useState(0)
  /** 正文字号（px）。默认 18，设置页可调（14–28） */
  const [fontSize, setFontSize] = useState(18)
  /** 问题标题字号（px）。默认 14，设置页可调（11–20） */
  const [titleFont, setTitleFont] = useState(14)
  const [opacity, setOpacity] = useState(0.94)
  /** 提示板配色：默认黑底白字，设置页可改 */
  const [overlayBgColor, setOverlayBgColor] = useState('#000000')
  const [overlayTextColor, setOverlayTextColor] = useState('#FFFFFF')
  /** 显示强度：与不透明度相乘 */
  const [overlayVisibility, setOverlayVisibility] = useState(1)
  /** 闲置淡出秒数（0 = 关闭）与当前是否已淡 */
  const [autoHideSeconds, setAutoHideSeconds] = useState(0)
  const [dimmed, setDimmed] = useState(false)
  const lastActivityRef = useRef(Date.now())
  /** 双通道旁听：麦克风只作上下文，不触发回答 */
  const [candidateContextEnabled, setCandidateContextEnabled] = useState(false)
  /** 仅答案模式：提示词与渲染层同时生效 */
  const [answerOnlyMode, setAnswerOnlyMode] = useState(false)
  const [hasSession, setHasSession] = useState(false)
  const [sessionTitle, setSessionTitle] = useState('')
  /** 用户在没有会话时点了语音/截图按钮 —— 横幅会从「提示」变成「警告」 */
  const [blockedHint, setBlockedHint] = useState(false)
  const [toastText, setToastText] = useState('')

  const sessionIdRef = useRef<string | null>(null)
  const requestIdRef = useRef<string | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const showToast = useCallback((message: string): void => {
    setToastText(message)
    window.setTimeout(() => {
      setToastText((current) => (current === message ? '' : current))
    }, 4000)
  }, [])

  const capture = useAudioCapture(showToast)

  /**
   * `capture` 每次渲染都是新对象（hook 返回的是字面量），直接放进事件监听的依赖数组
   * 会让监听反复重注册（preload 的 on() 会先 removeAllListeners，重注册期间可能丢事件）。
   * 用 ref 取最新值，监听只注册一次。
   */
  const captureRef = useRef(capture)
  captureRef.current = capture

  /**
   * 诊断日志：落到 userData/diag.log。
   *
   * 提示板的「点击没反应」在开发机上极难复现（需要真实桌面 + 隐藏/重开 + 真实音频设备）。
   * 把「鼠标事件有没有到页面、点到的是不是 drag 区域、处理器有没有进入、IPC 有没有返回」
   * 记下来，用户复现一次我们就能定位。
   */
  const diag = useCallback((msg: string): void => {
    try {
      window.api.diag.log(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${msg}`)
    } catch {
      /* 诊断日志失败不影响功能 */
    }
  }, [])

  /* 记录页面级的鼠标事件与命中元素，重点看 -webkit-app-region */
  useEffect(() => {
    diag('overlay 挂载，开始记录输入事件')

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

  /* ------------------------------ 会话 ------------------------------ */

  const refreshSession = useCallback(async (): Promise<void> => {
    // 与主窗口共用同一条判定规则（@shared/sessions），避免两边状态分叉。
    // 只认正式面试：模拟面试是「自己答」，提示板一旦挂上去就会替用户答题。
    const sessions = (await window.api.session.list()) as InterviewSession[]
    const active = selectActiveSession(sessions, 'formal')
    sessionIdRef.current = active?.id ?? null
    setHasSession(!!active)
    // 没有进行中的面试时清掉锁定态，避免下一场开局第一题被当成「同题催促」
    if (!active) {
      answerVisibleRef.current = false
      lastQuestionAtRef.current = 0
    }
    setSessionTitle(active?.title ?? '')
    // 提示板要能回看本次面试的全部问答，而不只是当前这一条
    setTurns(active?.turns ?? [])
  }, [])

  /**
   * 取当前会话 id；没有就重新查一次，仍然没有则给出明确提示并返回 null。
   *
   * 为什么不能只信挂载时的状态：提示板窗口在应用启动（`showOverlay()`）时就创建好了，
   * 之后只做 hide/show，React 组件**不会重新挂载**。所以「开始面试」之后如果不重查，
   * 这里拿到的会是过期状态 —— 表现就是按钮点了毫无反应。
   *
   * 主进程现在会在会话变化时广播 `data:changed`，这里再兜一层，避免事件丢失。
   */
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

  /* ------------------------------ 核心流程 ------------------------------ */

  const handleQuestion = useCallback(
    async (text: string): Promise<void> => {
      /**
       * 唯一保留的拦截：**短催促**（对方在催你、并没有提出新题）。
       * 这类文本合并到上一题，屏幕不动——把「然后呢」当成新题去生成，
       * 只会把正在念的答案顶走。
       *
       * 真新题一律**直接覆盖**：v2.0.25 去掉了阅读锁定与排队，
       * 主进程 `beginAskRequest()` 会 abort 上一题的流式请求。
       */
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

      // 有会话就不多查一次 —— 这条路径每识别出一句话都会走
      const sessionId = sessionIdRef.current ?? (await requireSession())
      if (!sessionId) return

      const requestId = newRequestId()
      requestIdRef.current = requestId
      setAbortFiller('')
      setQuestion(text)
      // Alt+E 只能用 ref 里的最新题面重刷：它是「一次 IPC 往返之后」才发生的，
      // 那时候闭包里的 `question` 还是上一道题
      questionRef.current = text
      setAnswer('')
      answerRef.current = ''
      setStreaming(true)
      /**
       * 0ms 垫话：首字到达前先给一句真能说出口的开场。
       * 用渲染端自己的题型判定挑池子——主进程的题型判定还得等一次 IPC 往返，
       * 垫话要的就是「立刻」，宁可偶尔挑错池子也不能慢。
       */
      const type = classifyQuestionType({ text, isDuplicate: false, hasScreenshot: false })
      const filler = pickFillerLine(type, fillerSeqRef.current)
      fillerSeqRef.current += 1
      setFillerLine(filler ?? '')

      const result = (await window.api.ai.ask({
        requestId,
        sessionId,
        question: text
      })) as { ok: boolean; error?: string; skipped?: boolean }

      // 已被更晚的提问取代（主进程会中止上一次生成）：
      // 这一次的返回值已经不是用户关心的内容，不要再改界面或弹提示
      if (requestIdRef.current !== requestId) return

      // 被内容门槛拦下（语气词等）：不生成、不落库、不弹提示，只把界面复位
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
    [requireSession, showToast, diag, showFollowupHint]
  )

  /**
   * 嘴瓢急救。
   *
   * 1–3 是静态卡：命中即上屏，零延迟、零 token，念错也不会跑偏；
   * 4 走模型，把屏幕上这段压成一句 ≤50 字的大白话（硬上限走 `charBudget`）。
   *
   * 静态卡不落库：它没有对应的面试官提问，写进 turn 会把复盘记录污染成
   * 「第 12 题：［防AI质疑］…」。下一道真题到来时它会自然被顶掉。
   */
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
    [diag, requireSession, showToast]
  )

  const triggerPanicRef = useRef(triggerPanic)
  triggerPanicRef.current = triggerPanic

  useEffect(() => {
    turnsRef.current = turns
  }, [turns])

  /* --------------------------- Alt+E 极速纠偏 --------------------------- */

  const clearOverrideTimer = useCallback((): void => {
    if (overrideTimerRef.current) {
      clearTimeout(overrideTimerRef.current)
      overrideTimerRef.current = null
    }
  }, [])

  /**
   * 收起纠偏框。
   *
   * 必须把窗口还原成 `focusable: false`：提示板一旦可聚焦，就会抢走会议窗口
   * （腾讯会议 / 浏览器）的键盘焦点，用户在面试官那边打不出字。
   */
  const closeOverride = useCallback((): void => {
    clearOverrideTimer()
    setOverrideOpen(false)
    setOverrideText('')
    void window.api.overlay.setInputMode(false)
  }, [clearOverrideTimer])

  const openOverride = useCallback((): void => {
    if (!turnsRef.current.length) {
      showToast('还没有可以纠偏的上一题')
      return
    }
    clearOverrideTimer()
    setOverrideText('')
    setOverrideOpen(true)
    void window.api.overlay.setInputMode(true)
    // 60 秒没有动作就自动收起：抢焦点的代价比「重新按一次 Alt+E」大得多
    overrideTimerRef.current = setTimeout(() => closeOverride(), 60000)
    diag('Alt+E 打开纠偏输入框')
  }, [clearOverrideTimer, closeOverride, diag, showToast])

  const openOverrideRef = useRef(openOverride)
  openOverrideRef.current = openOverride

  /**
   * 延迟 30ms 再 focus。
   *
   * `setFocusable(true)` 与 `focus()` 是两次异步 IPC，同一 Tick 里调
   * `input.focus()` 时窗口还没变成可聚焦窗口，焦点会被吞掉 ——
   * 表现就是框弹出来了、打字没反应。
   */
  useEffect(() => {
    if (!overrideOpen) return
    const id = window.setTimeout(() => overrideInputRef.current?.focus(), 30)
    return () => window.clearTimeout(id)
  }, [overrideOpen])

  /**
   * 提交纠偏：写上一轮的双轨事实，然后带着 `ground_truth_override` 重刷当前题。
   *
   * 纠正的是**当前这道题之前**的那一轮 —— 面试官已经顺着「AI 建议的答案」
   * 往下追问了，错的（或者说，不符合实情的）是那一轮的假设。
   * 因此：
   *   · 屏幕上的题已落库（读完答案再按 Alt+E，最常见）→ 最后一条就是它，
   *     要往前退一格才是「上一题」；重刷时 `saveTurn: false` 并覆盖它自己的答案，
   *     否则历史里会多出一条一模一样的题；
   *   · 还在流式生成（尚未落库）→ 最后一条正好是上一题；重刷时 `saveTurn: true`。
   */
  const submitOverride = useCallback(async (): Promise<void> => {
    const said = overrideText.replace(/\s+/g, ' ').trim()
    if (!said) {
      showToast('请先输入你实际说的话')
      return
    }
    const target = questionRef.current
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

    const requestId = newRequestId()
    requestIdRef.current = requestId
    setAnswer('')
    answerRef.current = ''
    setStreaming(true)
    setFillerLine('')

    const result = (await window.api.ai.ask({
      requestId,
      sessionId,
      question: target,
      saveTurn: !currentSaved
    })) as { ok: boolean; error?: string; skipped?: boolean; text?: string }

    if (requestIdRef.current !== requestId) return
    if (result.skipped) {
      setStreaming(false)
      return
    }
    if (!result.ok) {
      setStreaming(false)
      showToast(result.error || '按口述重刷失败')
      return
    }
    if (currentSaved && result.text) {
      await window.api.session.updateTurn(sessionId, currentSaved.id, {
        answer: result.text,
        // 旧答案留档（最多 1 条），复盘时能看清「AI 原来猜的是什么」
        supersededAnswers: mergeSupersededAnswers(
          currentSaved.supersededAnswers,
          currentSaved.answer
        )
      })
      void refreshSession()
    }
    showToast('已按你的实际口述重刷这一题')
  }, [
    closeOverride,
    diag,
    overrideText,
    refreshSession,
    requireSession,
    showToast
  ])

  const submitOverrideRef = useRef(submitOverride)
  submitOverrideRef.current = submitOverride

  /**
   * 全局热键触发的微调：换角度重答 / 展开技术细节。
   *
   * 复用 `ai:ask` 主链路，但 `saveTurn: false` —— 不新增一轮，生成完成后再用
   * `session.updateTurn` 覆盖上一轮的答案，历史里仍是「一个问题一个答案」。
   */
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
      if (result.text) {
        await window.api.session.updateTurn(sessionId, lastTurn.id, {
          answer: result.text,
          // 覆盖前先把旧答案留档（最多 1 条），导出时能对照
          supersededAnswers: mergeSupersededAnswers(lastTurn.supersededAnswers, lastTurn.answer)
        })
      }
      showToast(action === 'regenerate' ? '已换角度重答' : '已展开技术细节')
    },
    [showToast]
  )

  useEffect(() => {
    window.api.on('overlay:command', (payload) => {
      const action = (payload as { action?: AskCommand }).action
      if (action === 'regenerate' || action === 'expand') void handleAskCommand(action)
    })
    return () => window.api.off('overlay:command')
  }, [handleAskCommand])

  /* ============================ 转写碎片合并 ============================ */

  /**
   * 面试官一句话常被服务端 VAD 切成两三段。
   *
   * 聚合规则（按优先级）：
   *   1. 以问号结尾且有效字数 ≥10 → 立即提问（「你今年是应届是吧？」这类不会被拖慢）；
   *   2. 攒到 140 字 → 立即提问（再攒下去可能把两句话粘在一起）；
   *   3. 从本句开始攒已经超过 MAX_PENDING_MS → 立即提问（防止一直等不到静默）；
   *   4. 其余 → 暂存，等 FRAGMENT_MERGE_MS 静默期；期间来新片段就拼接并重新计时。
   *
   * 为什么不再用「有没有句末标点」判断：火山给每条定稿都自动加标点，碎片同样以
   * 「。」结尾，真实场次里 68/96 条因此被立即提问，合并窗口一次都没生效。
   */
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

  /**
   * Alt+X 静默中止：掐断生成，但给一句能立刻照念的收尾垫话。
   *
   * v2.0.24 之前这里是把整屏清成空白。真实面试里那等于当面告诉面试官「我卡住了」——
   * 屏幕一空，候选人没词可接。现在只把没念完的长稿和题面收掉，留一句
   * 「好的面试官，关于这块我先简单汇报到这里。」当台阶，话头不断、屏幕不白。
   *
   * 与 `session:ended` 的区别：**不动会话**——面试还在继续，下一句随时会来，
   * 所以 sessionId / hasSession / 音频采集都保持原样，只清这一屏。
   * `requestIdRef` 置空后，abort 前已发出、稍后才到的 token / ai:done 会因为
   * requestId 不匹配被全部丢弃，不会把半段文字又贴回屏幕盖掉垫话。
   */
  const silentAbort = useCallback((): void => {
    requestIdRef.current = null
    setStreaming(false)
    setStatus({ state: 'idle', message: '' })
    setQuestion('')
    setAnswer('')
    answerRef.current = ''
    answerVisibleRef.current = false
    setFillerLine('')
    setFollowupHint('')
    clearPendingFragments()
    if (overrideOpenRef.current) closeOverride()
    setAbortFiller(ABORT_FILLER_LINE)
    diag('Alt+X 静默中止：已停止生成，保留收尾垫话')
  }, [clearPendingFragments, closeOverride, diag])

  /** 事件监听里拿最新回调，避免把整条依赖链塞进那个大 useEffect */
  const silentAbortRef = useRef(silentAbort)
  silentAbortRef.current = silentAbort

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
      void handleQuestion(text)
    },
    [diag, handleQuestion]
  )

  const feedUtterance = useCallback(
    (raw: string): void => {
      const text = String(raw ?? '').trim()
      if (!text) return

      /**
       * 拦截层零：念稿回声。
       *
       * 候选人照着屏幕念答案 → 麦克风收回去 → 当成新问题 → 再生成一段
       * 几乎一样的答案 → 接着念。这条循环一旦起来，一场面试能烧掉几万 token，
       * 而且屏幕上永远在刷新，根本没法读（2026-11-11 真实场次复盘第一条）。
       *
       * 判定只看字形重合（`isRepeatingAnswer`），换个说法复述答案不会被误杀。
       */
      if (answerVisibleRef.current && isRepeatingAnswer(text, answerRef.current)) {
        diag(`回声丢弃：与屏幕答案重合过高「${text.slice(0, 36)}」`)
        showFollowupHint('已忽略与答案重复的语音（可能是您在念稿）')
        return
      }

      /**
       * 拦截层二（主拦截）：短催促连碎片聚合器都不进。
       *
       * 放在这里而不只放在 handleQuestion，是为了避免「嗯，有吗」被拼进
       * pendingRef 后再触发一次静默到期提问 —— 那同样会刷新主视图。
       * 上一题答案保持高亮锁定，不做任何界面改动。
       */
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
        void handleQuestion(merged)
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
    [diag, flushPendingFragments, handleQuestion, showFollowupHint]
  )

  // 事件监听只注册一次，用 ref 拿最新实现，避免闭包过期
  const feedUtteranceRef = useRef(feedUtterance)
  feedUtteranceRef.current = feedUtterance


  const takeScreenshot = useCallback(async (): Promise<void> => {
    // 旧版这里直接读 sessionIdRef 却不重查，叠加主进程不广播会话变化，
    // 结果是「开始面试」之后截图按钮依然永久失效。现在统一走 requireSession。
    diag('takeScreenshot 进入处理器')
    const sessionId = await requireSession()
    if (!sessionId) return
    try {
      const settings = await window.api.settings.get()
      const shot =
        settings.screenshotMode === 'preset'
          ? ((await window.api.capture.preset()) as { dataUrl: string } | null)
          : ((await window.api.capture.region()) as { dataUrl: string } | null)

      if (!shot?.dataUrl) return

      const requestId = newRequestId()
      requestIdRef.current = requestId
      setQuestion('［截图问答］')
      setAnswer('')
      setStreaming(true)

      const result = (await window.api.ai.askScreenshot({
        requestId,
        sessionId,
        imageDataUrl: shot.dataUrl
      })) as { ok: boolean; error?: string }

      if (requestIdRef.current !== requestId) return

      if (!result.ok && result.error) {
        setStreaming(false)
        showToast(result.error)
      }
    } catch (error) {
      setStreaming(false)
      showToast(error instanceof Error ? error.message : '截图失败')
    }
  }, [requireSession, showToast])

  /* ------------------------------ 控制 ------------------------------ */

  const switchSource = useCallback(
    async (next: AudioSource): Promise<void> => {
      diag(`switchSource(${next}) 进入处理器`)
      if (next === 'mute') {
        capture.stop()
        await window.api.asr.stop()
        setStatus({ state: 'idle', message: '已静音' })
        diag('switchSource(mute) 完成')
        return
      }

      const sessionId = await requireSession()
      diag(`switchSource(${next}) sessionId=${sessionId ?? 'null'}`)
      if (!sessionId) return

      // 顺序很关键：**先把音频采集跑起来，再连识别服务**。
      // 火山连上后要求很快收到音频包；如果反过来（先连后采集），
      // 采集慢一点服务器就会以「没等到音频」掐掉会话（错误 45000081）。
      // 先采集还有个好处：系统音频的授权/选屏这一步若失败，根本不会浪费一次会话。
      const ok = await capture.start(next, {
        candidateContext: candidateContextEnabled
      })
      diag(`switchSource(${next}) capture.start=${ok}`)
      if (!ok) {
        /**
         * 采集没起来（系统音频授权被拒、没有播放设备、麦克风被占用）。
         *
         * 必须把识别也停掉：上一次的会话可能还连着，但一个字节的音频都收不到，
         * 只会等到服务端超时。停掉之后用户再点一次才会走完整的重连流程。
         */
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
      diag(`switchSource(${next}) asr.start=${started}（耗时 ${Date.now() - t0}ms, provider=${settings.asrProvider}）`)

      if (!started) {
        showToast('语音识别启动失败，请检查设置中的语音识别配置')
        // 识别没起来，把采集也停掉，别让麦克风一直开着
        capture.stop()
        return
      }
      // 主路起来后再开旁听：两条会话共用一份凭证，顺序反了会多一次无谓连接
      void window.api.asr.setCandidateContext(candidateContextEnabled)
    },
    [capture, requireSession, showToast, diag, candidateContextEnabled]
  )

  /**
   * 收起 / 展开。
   * 状态由主进程持有（Ctrl+Enter 热键也从那边改），这里只发请求，
   * 真正的 setState 由 `overlay:collapsed-changed` 广播回来 —— 避免两边各存一份。
   */
  const toggleCollapsed = useCallback(async (): Promise<void> => {
    diag('toggleCollapsed 进入处理器')
    await window.api.overlay.toggleCollapsed()
  }, [diag])

  const togglePin = useCallback(async (): Promise<void> => {
    diag('togglePin 进入处理器')
    const next = !pinned
    setPinned(next)
    await window.api.overlay.setAlwaysOnTop(next)
    showToast(next ? '提示板已置顶' : '提示板已取消置顶')
  }, [pinned, showToast, diag])

  const closeOverlay = useCallback(async (): Promise<void> => {
    diag('closeOverlay 进入处理器')
    capture.stop()
    await window.api.asr.stop()
    await window.api.overlay.hide()
  }, [capture, diag])

  /* --------------------- 拖动手柄缩放提示板 --------------------- */

  /**
   * 提示板是无边框 + transparent 窗口，系统不会给任何可见的缩放边缘，
   * 所以自己在右下角画一个手柄：按住拖动即改窗口尺寸。
   *
   * 三个要点：
   *  1. 手柄必须标 `no-drag`，否则会被顶栏的 `-webkit-app-region: drag` 当成移动窗口；
   *  2. 用 window 级 pointermove/pointerup 监听，指针移出手柄区域也能继续拖；
   *  3. 尺寸钳制在本地先做一遍，越界的值不发 IPC（主进程还会再夹一次）。
   */
  const onResizePointerDown = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault()
    /**
     * 双击手柄 = 恢复默认尺寸。
     *
     * 用 pointerdown 的 detail 判定，不挂 onDoubleClick：pointerdown 里
     * preventDefault() 会吃掉兼容鼠标事件，dblclick 不一定触发。detail>=2
     * 是浏览器自己给的连击计数，稳且不依赖事件兼容层。
     *
     * 用户把窗口拖成「一大片空白」之后，最需要的就是一键还原，而不是
     * 在半透明窗口上摸索着往回拖。
     */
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

  /* ------------------------------ 副作用 ------------------------------ */

  /** 提示板自己的窗口不会走主窗口那套 store，主题要在这里单独应用一次 */
  const themeRef = useRef<AppSettings['theme']>('dark')
  const applySettingsToView = useCallback((settings: AppSettings): void => {
    themeRef.current = settings.theme
    applyThemeToDom(settings.theme)
    // 新字段优先；旧配置里只有 overlayFontSize，兜底到它（v2.0.27）
    setFontSize(settings.overlayBodyFontSize ?? settings.overlayFontSize ?? 18)
    setTitleFont(settings.overlayTitleFontSize ?? 14)
    setOpacity(settings.overlayOpacity)
    setOverlayBgColor(normalizeHexColor(settings.overlayBgColor, '#000000'))
    setOverlayTextColor(normalizeHexColor(settings.overlayTextColor, '#FFFFFF'))
    // 0 = 完全不显示（面试共享屏幕时想彻底抹掉提示板）。旧配置最低 20% 的下限已放开。
    setOverlayVisibility(
      Math.max(0, Math.min(1, Number(settings.overlayVisibility ?? 1)))
    )
    setAutoHideSeconds(Math.max(0, Math.min(600, Number(settings.overlayAutoHideSeconds ?? 0))))
    setCandidateContextEnabled(Boolean(settings.captureCandidateAnswerContext))
    setAnswerOnlyMode(Boolean(settings.answerOnlyMode))
  }, [])

  /** 旁听开关实时生效：主进程开/关第二条 ASR，采集侧开/关麦克风 */
  useEffect(() => {
    captureRef.current.setCandidateContext(candidateContextEnabled)
    void window.api.asr.setCandidateContext(candidateContextEnabled)
  }, [candidateContextEnabled])

  useEffect(() => {
    void refreshSession()
    void window.api.settings.get().then(applySettingsToView)
  }, [refreshSession, applySettingsToView])

  /**
   * 只做诊断，不改布局。
   *
   * 记录「shell 实际宽度 / innerWidth / dpr」三件套：如果 shell 明显小于 innerWidth，
   * 说明容器被压了；如果两者一样小，说明视口本身就错，需要重建窗口。
   */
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

  /* 设置页改了字号/透明度/主题后同步过来 */
  useEffect(() => {
    window.api.on('settings:changed', () => {
      void window.api.settings.get().then(applySettingsToView)
    })
    const unwatchTheme = watchSystemTheme(() => themeRef.current)
    return () => {
      window.api.off('settings:changed')
      unwatchTheme()
    }
  }, [applySettingsToView])

  /** 闲置淡出：新答案/流式状态变化都算活动，立即恢复 */
  useEffect(() => {
    lastActivityRef.current = Date.now()
    setDimmed(false)
  }, [answer, streaming])

  useEffect(() => {
    if (autoHideSeconds <= 0) {
      setDimmed(false)
      return
    }
    const bump = (): void => {
      lastActivityRef.current = Date.now()
      setDimmed(false)
    }
    window.addEventListener('mousemove', bump)
    window.addEventListener('pointerdown', bump)
    const timer = window.setInterval(() => {
      setDimmed(
        shouldDim({
          now: Date.now(),
          lastActivity: lastActivityRef.current,
          autoHideSeconds,
          streaming
        })
      )
    }, 1000)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('mousemove', bump)
      window.removeEventListener('pointerdown', bump)
    }
  }, [autoHideSeconds, streaming])

  useEffect(() => {
    window.api.on('asr:status', (payload) => {
      const event = payload as AsrStatus
      setStatus(event)
      if (event.state === 'error') showToast(event.message)
    })

    window.api.on('asr:level', (payload) => setLevel(payload as number))

    // 转写不再直接提问：先交给聚合器判断是不是被切断的半句
    window.api.on('asr:utterance', (payload) => {
      const { text } = payload as { text: string }
      // 「识别出字了但没提问」是现场最难受的故障，留一条收到即打点，
      // 能直接分清是没收到转写，还是收到了但被聚合器/会话判断挡住
      diag(`收到转写：「${String(text ?? '').slice(0, 40)}」`)
      feedUtteranceRef.current(text)
    })

    // 主进程按内容门槛拦下的转写（语气词/无意图短句）：只记诊断，不上屏、不提问
    window.api.on('asr:dropped', (payload) => {
      const { text, reason } = payload as { text: string; reason: string }
      diag(`丢弃(${reason})：「${text}」`)
    })

    window.api.on('ai:token', (payload) => {
      const { requestId, token } = payload as { requestId: string; token: string }
      if (requestId !== requestIdRef.current) return
      setAnswer((previous) => {
        const next = previous + token
        answerRef.current = next
        return next
      })
    })

    /**
     * 首个字到达 → 进阅读锁定态，同时撤掉垫话。
     *
     * 主进程发这个事件，是因为「答案已经开始上屏」只有它知道得最准
     * （重答 / 逐字稿 / 速答卡 / 极简重述都走同一条出口）。
     */
    window.api.on('ai:firstToken', (payload) => {
      const { requestId } = payload as { requestId: string }
      if (requestId !== requestIdRef.current) return
      setFillerLine('')
    })

    // 命中「反问/装没听清」后主进程会重生成一次，这里整体替换已经流出来的文本
    window.api.on('ai:replace', (payload) => {
      const { requestId, text } = payload as { requestId: string; text: string }
      if (requestId !== requestIdRef.current) return
      answerRef.current = text
      setAnswer(text)
    })

    window.api.on('ai:done', (payload) => {
      const { requestId, error, turnId, aborted } = payload as {
        requestId: string
        error?: string
        turnId?: string
        aborted?: boolean
      }
      if (requestId !== requestIdRef.current) return
      setStreaming(false)
      /**
       * 被下一次提问中止：静默收摊，不弹错。
       * 新问题已经在路上（`requestIdRef` 很快会换），留着这半截反而闪一下。
       */
      if (aborted) {
        setQuestion('')
        setAnswer('')
        answerRef.current = ''
        setFillerLine('')
        return
      }
      if (error) {
        showToast(error)
        return
      }
      // 已经落库：等列表刷出这一轮之后再撤掉临时块，避免出现一帧空白。
      // 没有 turnId（会话已结束 / 未保存）就保留在界面上，用户仍能读。
      if (!turnId) return
      void refreshSession().then(() => {
        if (requestIdRef.current !== requestId) return
        setQuestion('')
        setAnswer('')
        setFillerLine('')
        /**
         * 注意：**不清空 `answerRef`**。
         *
         * 这一段答案只是从「临时块」挪进了历史卡片，屏幕上的字一个都没少，
         * 用户正是在这个时候照着念。清空的话回声拦截会在这段最容易被念的
         * 时间里失效。它会在下一次提问开始时被重置。
         */
      })
    })

    /**
     * 知识库被裁剪时如实告知。
     * 三类原因分开说——尤其是「单条字数超限」：条数没少、总长度也没超预算，
     * 但每条只进了前 1500 字，用户最容易误以为模型读过全部资料。
     */
    window.api.on('ai:kbTruncated', (payload) => {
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
      showToast(
        parts.length
          ? `知识库已截断（${parts.join('；')}），回答可能未覆盖全部资料`
          : '知识库上下文过长，已按预算自动截断'
      )
    })

    /**
     * 主窗口点了「结束面试」。
     *
     * 音频采集活在**本页面**里，`hide()` 只是把窗口藏起来、页面照常运行，
     * 所以必须在这里真正停掉采集（否则麦克风/系统音频一直占着），
     * 清掉会话引用（否则结束后识别出的内容还会往已结束的会话里写），
     * 最后才把提示板自己收起来 —— 由本页面负责隐藏，保证「先停音频、后藏窗口」。
     * 主进程侧已经同步停掉了 ASR 与在途生成，这里再调一次 asr.stop() 是幂等的。
     */
    window.api.on('session:ended', () => {
      captureRef.current.stop()
      void window.api.asr.stop()
      // 丢掉还没拼完的半句：会话已结束，不能再凭空问一句
      clearPendingFragments()

      sessionIdRef.current = null
      requestIdRef.current = null
      setHasSession(false)
      setSessionTitle('')
      setStreaming(false)
      setStatus({ state: 'idle', message: '' })
      setQuestion('')
      setAnswer('')
      answerRef.current = ''
      setFillerLine('')
      setAbortFiller('')

      void window.api.overlay.hide()
    })

    window.api.on('shortcut:screenshot', () => {
      void takeScreenshot()
    })

    window.api.on('data:changed', () => {
      void refreshSession()
    })

    // 提示板每次被显示时都重查一次会话，作为 data:changed 之外的兜底
    /**
     * 全局热键切语音源。
     * 提示板是 focusable:false 的窗口收不到键盘，所以必须由主进程注册全局热键
     * 再把动作转过来。同一个源再按一次 = 静音（单键开关最顺手）。
     */
    window.api.on('overlay:setSource', (payload) => {
      const source = (payload as { source: 'microphone' | 'system' | 'mute' }).source
      diag(`收到语音源热键: ${source}（当前 ${captureRef.current.source}）`)
      void switchSource(captureRef.current.source === source ? 'mute' : source)
    })

    // 主进程隐藏提示板时（✕ / 侧边栏 / 结束面试）停掉本地音频采集。
    // 隐藏窗口并不会停止页面里的采集，不处理的话麦克风会一直占着。
    window.api.on('overlay:hidden', () => {
      captureRef.current.stop()
      // 收起/隐藏后不再把半句发出去（采集也停了，不会再有下文）
      clearPendingFragments()
      // 纠偏框开着就把窗口还原成不可聚焦：藏起来的窗口还抢焦点最恶心
      if (overrideOpenRef.current) closeOverride()
    })

    // 主进程改的收起状态（Ctrl+Enter 热键 / 界面按钮）同步回界面
    window.api.on('overlay:collapsed-changed', (value) => {
      setCollapsed(value === true)
    })

    /**
     * 提示板窗口被重建过（切兼容模式 / 兼容模式下收起成圆环）。
     *
     * 旧页面里的音频采集随窗口销毁，主进程也已在重建前停掉识别。不提示的话，
     * 用户会以为还在识别，实际上一个字节都收不到 —— 必须明确告诉他重新开启。
     */
    window.api.on('overlay:rebuilt', () => {
      clearPendingFragments()
      setStatus({ state: 'idle', message: '' })
      setStreaming(false)
      answerRef.current = ''
      setFillerLine('')
      showToast('提示板已重建，语音识别已停止，请重新点击「麦克风」或「系统音频」')
    })

    /**
     * 嘴瓢急救（Alt+1..5）与静默中止（Alt+X）。
     *
     * 提示板 `focusable: false`，收不到键盘，所以动作必须由主进程的全局热键
     * 转发过来；这里只负责执行。
     */

    // Alt+E：主进程已经把窗口改成可聚焦，这里只负责把框亮出来
    window.api.on('overlay:override-open', () => openOverrideRef.current())

    // Alt+X：主进程已 abort 掉在途生成，这里清掉长稿并留一句收尾垫话
    window.api.on('overlay:clear', () => silentAbortRef.current())

    window.api.on('overlay:panic', (payload) => {
      const slot = Number((payload as { slot?: number }).slot ?? 0)
      if (slot < 1 || slot > 5) return
      void triggerPanicRef.current(slot)
    })

    window.api.on('overlay:visibility', () => {
      void refreshSession()
    })

    return () => {
      clearPendingFragments()
      for (const channel of [
        'asr:status',
        'asr:level',
        'asr:utterance',
        'asr:dropped',
        'ai:token',
        'ai:firstToken',
        'ai:replace',
        'ai:done',
        'ai:kbTruncated',
        'session:ended',
        'shortcut:screenshot',
        'data:changed',
        'overlay:visibility',
        'overlay:setSource',
        'overlay:hidden',
        'overlay:collapsed-changed',
        'overlay:rebuilt',
        'overlay:panic',
        'overlay:clear',
        'overlay:override-open'
      ]) {
        window.api.off(channel)
      }
    }
  }, [
    handleQuestion,
    takeScreenshot,
    refreshSession,
    showToast,
    clearPendingFragments,
    closeOverride
  ])

  /**
   * 渲染端键盘兜底：Alt+X 静默中止。
   *
   * 提示板是 `focusable: false`，这个监听在正式包里**收不到事件**——
   * 真正生效的是主进程注册的全局热键（Alt+X）。
   * 留在这里是因为开发机（`ELECTRON_RENDERER_URL` 可聚焦）和将来改成
   * 可聚焦窗口时，它能让这个交互不用再改代码。
   *
   * Alt+X 走 `ai:abort`：由主进程掐断在途的生成并广播静默中止，
   * 本地再同步执行一次，不额外等一次 IPC 往返。
   */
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
        return
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  /**
   * 滚动策略：**不自动改窗口高度**，内容超出就靠滚轮翻。
   *
   *   · 新问题到来 → 把这一题顶到视口顶部，答案从第一行开始往下长；
   *     历史问答留在上方，滚轮往上一推就能回看。
   *   · 不再像以前那样每来一个 token 就滚到底部 —— 那会把刚开头的内容顶出屏幕，
   *     候选人根本没法跟着读。
   *   · 只有在「打开提示板时已经有历史」的情况下，才一次性滚到最新一条。
   *
   * ── 2026-10-20 补：答案长过一屏时必须跟着尾巴滚 ─────────────────────
   *
   * 上面那条「每来一个 token 都滚到底」被去掉之后，漏了一种情况：答案本身
   * 比面板还高。题头顶在视口顶部、答案往下长，长过一屏之后新出来的字全在
   * 视口外面——用户看到的永远是前几句，最新内容要靠自己滚（截图里第 4 题
   * 就只剩一个「还有吗？」的标题，正文全在下面看不见）。
   *
   * 规则改成两段：
   *   · 整块还装得下一屏 → 不动，从头读；
   *   · 装不下了 → 把块的底部对齐视口底部，跟着新字走。
   * 用户手动往上翻（滚轮向上）时关掉跟随，免得把人拽回去；换新题再打开。
   */
  const liveRef = useRef<HTMLDivElement | null>(null)
  /** 这一题内是否还跟着尾巴走（用户往上翻过就关掉） */
  const followTailRef = useRef(true)
  /**
   * 聊天流数据源：历史 turns + 正在生成的这一题。
   *
   * **单一数据源是「重影」的根治手段**：以前历史列表和 live 区各渲染一遍当前题，
   * 落库那一刻同一段话会同时出现在两个节点里，看起来就是重影。
   * 现在只在这里拼一次，任何时刻一个 turn 只出现一次。
   */
  const LIVE_TURN_ID = '__live__'
  const items: Array<{ id: string; question: string; answer: string }> = turns.map((turn) => ({
    id: turn.id,
    question: turn.question,
    answer: turn.answer
  }))
  if (question) items.push({ id: LIVE_TURN_ID, question, answer })


  /**
   * 自动滚到底部。
   *
   * 新题进来（items.length 变）和流式吐字（answer 变）都要把最新内容顶到眼前；
   * 用户手动往上翻时 `followTailRef` 被关掉，这里就不动——否则一边看历史一边被
   * 拽回底部，比不滚更烦。滚回底部（onScroll 里判定）会重新打开跟随。
   */
  useEffect(() => {
    const box = scrollRef.current
    if (!box || !followTailRef.current) return
    box.scrollTop = box.scrollHeight
  }, [items.length, answer])

  /* ------------------------------ 渲染 ------------------------------ */

  const statusLabel = useMemo(() => {
    if (status.state === 'error') return status.message
    // 静音态要把「怎么恢复」直接说出来。之前只写「已静音 · 仅截图问答」，
    // 用户看到后不知道顶栏哪三个图标是音频源开关，只能来问。
    if (capture.source === 'mute') {
      return hasSession
        ? '已静音 · 点「麦克风」或「系统音频」开始识别'
        : '已静音 · 仅截图问答'
    }
    if (streaming) return '正在生成回答…'
    if (status.message) return status.message
    if (capture.running) return '正在聆听…'
    return '等待语音…'
  }, [status, capture.source, capture.running, streaming, hasSession])

  const statusTone =
    status.state === 'error'
      ? 'bg-red-400'
      : capture.running
        ? 'bg-emerald-400 animate-pulse-dot'
        : 'bg-app-muted/50'

  const sourceButtons: Array<{ key: AudioSource; label: string; icon: JSX.Element }> = [
    {
      key: 'microphone',
      // 悬停提示要把「这个按钮是干什么的」说清，光写「麦克风」用户不知道
      // 该选它还是选旁边那个喇叭
      label: '麦克风 · 识别我说话',
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
      )
    },
    {
      key: 'system',
      label: '系统音频 · 识别电脑播放的声音（面试官）',
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
          <path d="M4 9v6h4l5 4V5L8 9H4Z" />
          <path d="M17 9.5a4 4 0 0 1 0 5M19.5 7a7.5 7.5 0 0 1 0 10" />
        </svg>
      )
    },
    {
      key: 'mute',
      label: '静音',
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
          <path d="M4 9v6h4l5 4V5L8 9H4Z" />
          <path d="m17 9.5 5 5m0-5-5 5" />
        </svg>
      )
    }
  ]

  const iconButtonClass =
    'flex h-7 w-7 items-center justify-center rounded-lg text-app-muted transition-colors hover:bg-app-border/10'

  /*
   * 收起态：整个窗口只剩一个**透明的小圆环**。
   * 窗口本身是 transparent 的，圆环以外是透明像素 —— Windows 上透明像素点击穿透，
   * 所以收起来之后不会挡住底下的会议窗口。
   */
  if (collapsed) {
    return (
      <div className="flex h-screen w-screen items-center justify-center">
        <button
          type="button"
          data-testid="overlay-expand-ring"
          onClick={() => void toggleCollapsed()}
          aria-label="展开提示板（Ctrl+Enter）"
          className={`flex h-8 w-8 items-center justify-center rounded-full border-2 bg-transparent transition-all hover:border-accent/90 hover:bg-accent/10 ${
            status.state === 'error'
              ? 'border-red-400/80'
              : capture.running
                ? 'animate-pulse border-emerald-400/80'
                : 'border-app-muted/45'
          }`}
        >
          <span className={`h-1 w-1 rounded-full ${statusTone}`} />
        </button>
      </div>
    )
  }

  /**
   * 显示强度 0%：**完全不渲染**。
   *
   * 不能靠把 `--overlay-alpha` 设为 0 —— 那个变量只喂底色，正文文字仍是满不透明，
   * `.overlay-shell` 的 1px 边框与 48px 投影也照画不误，屏幕上会留一圈虚线框。
   * 直接不渲染 shell：窗口本身 transparent，透明像素在 Windows 上点击穿透，
   * 缩放手柄是 shell 的子节点，也一并消失。
   *
   * 放在 collapsed 之后：收起态的透明小圆环是用户唯一的收放入口，不该被显示强度吃掉。
   */
  if (overlayVisibility <= 0) {
    return <div className="fixed inset-0 p-1.5" data-testid="overlay-hidden" />
  }

  /**
   * 显示强度与不透明度相乘；下限 0 允许彻底透明（此时上面的早返回已接管，
   * 这里的 0 只是数学上的兜底，避免出现负值）。
   * 文字色过一道对比度守护：浅底白字这类读不清的组合自动换黑字。
   */
  const effectiveOpacity = Math.max(
    0,
    Math.min(1, opacity * overlayVisibility * (dimmed ? DIM_FACTOR : 1))
  )
  const readableTextColor = pickReadableTextColor(overlayBgColor, overlayTextColor)

  return (
    <div className="fixed inset-0 p-1.5">
      <div
        className="overlay-shell flex h-full w-full min-w-0 flex-col overflow-hidden rounded-[18px]"
        style={
          {
            ['--overlay-alpha' as string]: effectiveOpacity,
            // 文字色走 RGB 三元组变量：所有 text-app-* 自动跟随，连 muted 的
            // 透明度修饰也保持一致（改成给某个元素写死 color 会漏掉大半文本）
            ['--app-text' as string]: hexToRgbTriplet(readableTextColor),
            background: hexToRgba(overlayBgColor, effectiveOpacity)
          } as CSSProperties
        }
        data-testid="overlay-shell"
      >
        {/* Alt+E 极速纠偏：贴在顶栏上方的一行输入，不进正文区（不挤走正在读的答案）。
            提示板平时不抢焦点，打开时主进程临时把窗口改成可聚焦；
            回车提交、Esc 取消、失焦或 60 秒无动作都会立刻还原。 */}
        {overrideOpen && (
          <div className="overlay-override" data-testid="overlay-override">
            <span className="overlay-override-key">Alt+E</span>
            <input
              ref={overrideInputRef}
              data-testid="overlay-override-input"
              className="overlay-override-input"
              value={overrideText}
              placeholder="我刚实际说了... (如：Codex工具，回车重刷)"
              maxLength={120}
              spellCheck={false}
              onChange={(event) => setOverrideText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void submitOverride()
                  return
                }
                if (event.key === 'Escape') {
                  event.preventDefault()
                  closeOverride()
                }
              }}
              onBlur={() => closeOverride()}
            />
          </div>
        )}

        {/* 顶栏（可拖拽移动窗口） */}        <div className="drag-region flex h-[42px] shrink-0 items-center gap-2 px-3">
          <span className={`h-2 w-2 shrink-0 rounded-full ${statusTone}`} />

          <span
            className="no-drag min-w-0 flex-1 truncate text-xs text-app-muted"
            data-testid="overlay-status"
          >
            {statusLabel}
          </span>

          {/* 音频电平 */}
          <span className="flex h-3.5 w-8 shrink-0 items-end gap-[2px]">
            {[0, 1, 2, 3].map((index) => (
              <span
                key={index}
                className="level-bar w-[3px] rounded-full bg-accent"
                style={{
                  height: `${Math.max(2, Math.min(14, level * 14 * (1 - index * 0.18)))}px`
                }}
              />
            ))}
          </span>

          <span className="no-drag flex shrink-0 items-center gap-0.5">
            {sourceButtons.map((button) => (
              <button
                key={button.key}
                type="button"
                data-testid={`overlay-source-${button.key}`}
                data-active={capture.source === button.key}
                aria-label={button.label}
                /* 刻意不设 title=「{button.label}」。
                   原生 tooltip 是独立顶层窗口，setContentProtection 只作用于提示板
                   自身窗口，管不到它——鼠标一划过就会把「麦克风 · 识别我说话」
                   「系统音频 · 识别电脑播放的声音（面试官）」直接画在屏幕共享画面里。
                   原版同样处理：PrompterWindow.xaml 设 ToolTipService.IsEnabled=False，
                   PrompterWindow.xaml.cs 把 ToolTipOpeningEvent 全部 Handled=true。
                   要补说明就用应用内自绘浮层（跟着窗口一起被排除）。 */
                onClick={() => void switchSource(button.key)}
                className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                  capture.source === button.key
                    ? 'bg-accent/20 text-accent'
                    : 'text-app-muted hover:bg-app-border/10'
                } ${hasSession ? '' : 'opacity-40'}`}
              >
                {button.icon}
              </button>
            ))}

            <button
              type="button"
              data-testid="overlay-screenshot"
              aria-label="截图问答"
              onClick={() => void takeScreenshot()}
              className={`${iconButtonClass} ${hasSession ? '' : 'opacity-40'}`}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
                <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            </button>

            <button
              type="button"
              data-testid="overlay-pin"
              data-active={pinned}
              aria-label={pinned ? '取消置顶' : '置顶提示板'}
              onClick={() => void togglePin()}
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                pinned ? 'bg-accent/20 text-accent' : 'text-app-muted hover:bg-app-border/10'
              }`}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
                <path d="M12 17v5M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6Z" />
              </svg>
            </button>

            <button
              type="button"
              data-testid="overlay-collapse"
              aria-label={collapsed ? '展开提示板' : '收起提示板'}
              onClick={() => void toggleCollapsed()}
              className={iconButtonClass}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
                {collapsed ? <path d="m6 15 6-6 6 6" /> : <path d="m6 9 6 6 6-6" />}
              </svg>
            </button>

            <button
              type="button"
              data-testid="overlay-close"
              aria-label="关闭提示板"
              onClick={() => void closeOverlay()}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-app-muted transition-colors hover:bg-red-500/15 hover:text-red-400"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </span>
        </div>

        {/* 内容区 */}
        {!collapsed && (
          <div
            ref={scrollRef}
            data-testid="overlay-turns"
            className="min-h-0 w-full flex-1 overflow-y-auto px-4 pb-4 pt-1"
            /**
             * 往上翻 = 我要回看，别再跟着新字滚；往下翻 = 回到最新，恢复跟随。
             * 只在流式输出时才有意义，但监听本身无副作用。
             */
            onWheel={(event) => {
              followTailRef.current = event.deltaY > 0
            }}
            onScroll={(event) => {
              const el = event.currentTarget
              // 手动滚回底部 = 重新跟随，不然用户永远被停在历史里
              if (el.scrollHeight - el.scrollTop - el.clientHeight < 24) {
                followTailRef.current = true
              }
            }}
          >
            {toastText && (
              <div className="mb-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                {toastText}
              </div>
            )}

            {!hasSession && (
              <div
                data-testid="overlay-no-session"
                className={`mb-2 rounded-xl border px-3 py-2.5 text-xs ${
                  blockedHint
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                    : 'border-app-border/12 bg-app-border/[0.04] text-app-muted'
                }`}
              >
                <div className="mb-2 leading-relaxed">
                  去主窗口开一场面试后，这里才有内容。
                </div>
                <button
                  type="button"
                  onClick={() => void window.api.app.showMainWindow()}
                  className="rounded-md border border-app-border/30 px-2 py-1 text-[11px] text-app-text transition-colors hover:bg-app-border/15"
                >
                  打开主窗口 ↗
                </button>
              </div>
            )}

            {/*
             * 聊天流：历史问答 + 当前题，按时间顺序上下排列，旧内容自然向上顶。
             * 单一数据源（items），任何时刻一个 turn 只出现一次——这是「重影」的根治：
             * 以前历史列表和 live 区各渲染一遍当前题，落库那一刻同一段话出现两次。
             * 每条独占一个块 + mb-5，没有任何 absolute 定位。
             */}
            {items.map((item, index) => {
              const isCurrent = index === items.length - 1
              const isLive = isCurrent && Boolean(question)
              return (
                <div
                  key={item.id}
                  ref={isLive ? liveRef : undefined}
                  data-testid={isCurrent ? 'overlay-live' : 'overlay-turn'}
                  data-index={index}
                  data-streaming={isLive ? streaming : undefined}
                  className={`mb-5 min-w-0 border-l-2 pl-2.5 ${
                    isCurrent ? 'border-accent/50' : 'border-app-border/20'
                  }`}
                >
                  <div
                    className={`mb-1 font-medium uppercase tracking-wide ${
                      isCurrent ? 'text-accent/80' : 'text-app-muted/60'
                    }`}
                    style={{ fontSize: `${Math.max(10, titleFont - 4)}px` }}
                  >
                    第 {index + 1} 题{isLive && streaming ? ' · 回答中' : ''}
                  </div>
                  <div
                    className={`mb-1.5 leading-relaxed ${
                      isCurrent ? 'text-app-text/85' : 'text-app-muted'
                    }`}
                    style={{ fontSize: `${titleFont}px` }}
                  >
                    {item.question}
                  </div>
                  {isLive && streaming && (
                    <div
                      className="overlay-filler"
                      data-testid="overlay-filler"
                      data-hidden={answer ? 'true' : 'false'}
                      style={{ fontSize: `${Math.max(12, fontSize - 4)}px` }}
                    >
                      {fillerLine || '正在生成回答…'}
                    </div>
                  )}
                  {item.answer ? (
                    <div
                      className={`${isLive && streaming ? 'caret' : ''} ${
                        isCurrent ? '' : 'opacity-60'
                      }`}
                      style={{ fontSize: `${fontSize}px` }}
                    >
                      <OverlayAnswer
                        text={item.answer}
                        fontSize={fontSize}
                        answerOnly={answerOnlyMode}
                        onLinkBlocked={(url) => showToast(`已拦截非 http(s) 链接：${url}`)}
                      />
                    </div>
                  ) : null}
                  {isLive && followupHint && (
                    <div
                      data-testid="overlay-followup-hint"
                      className="mt-2 border-t border-app-border/40 pt-1.5 text-[11px] text-app-muted/80"
                    >
                      {followupHint}
                    </div>
                  )}
                </div>
              )
            })}

            {status.partialText && !question && (
              <div className="mb-2 text-[13px] italic text-app-muted/70">{status.partialText}</div>
            )}

            {/* Alt+X 之后的安全收尾：屏幕不空，候选人有一句能直接念出口的话 */}
            {abortFiller && !question && !streaming && (
              <div
                data-testid="overlay-abort-filler"
                className="mb-3 rounded-xl border border-accent/30 bg-accent/5 px-3 py-2.5"
              >
                <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-accent/80">
                  安全收尾 · 可直接照念
                </div>
                <div
                  className="leading-relaxed text-app-text"
                  style={{ fontSize: `${fontSize}px` }}
                >
                  {abortFiller}
                </div>
              </div>
            )}

            {!question && turns.length === 0 && !streaming && !abortFiller && (
              <div
                data-testid="overlay-empty"
                data-has-session={hasSession}
                className="flex h-full flex-col items-center justify-center gap-2 py-8 text-center"
              >
                <div className="text-xs text-app-muted" data-testid="overlay-empty-title">
                  {sessionTitle ? `当前面试：${sessionTitle}` : '等待开始'}
                </div>
                <div className="text-[11px] text-app-muted/60">
                  {hasSession
                    ? '点击上方「麦克风」或「系统音频」开始实时识别'
                    : '先在主窗口点击「开始面试」，再回来点「麦克风」或「系统音频」'}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 嘴瓢急救：底部五个常驻胶囊。
            静态卡零延迟，Alt+4 走模型把当前这段压成 50 字，Alt+5 是盲区保命卡。
            Alt+X 静默中止（掐断生成 + 留收尾垫话）由主进程全局热键负责，不占胶囊位。
            常驻而不是悬停出现——面试中不给你「先找到按钮」的时间。 */}
        {!collapsed && (
          <div className="overlay-panic" data-testid="overlay-panic">
            {PANIC_SLOTS.map((spec) => (
              <button
                key={spec.slot}
                type="button"
                data-testid={`overlay-panic-${spec.slot}`}
                /* 不设 title={spec.hint}：hint 会写出「被问「是不是全靠 AI 写的」」
                   这种整句，原生 tooltip 是独立顶层窗口、不受内容保护约束，
                   屏幕共享时悬停即泄露。文案仍可从 PANIC_SLOTS 读，只是不上屏。 */
                aria-label={spec.hint}
                onClick={() => void triggerPanic(spec.slot)}
              >
                <span className="overlay-panic-key">Alt+{spec.slot}</span>
                <span className="truncate">{spec.label}</span>
              </button>
            ))}
          </div>
        )}

        {/* 缩放手柄（仅展开态显示：收起时只有 46px 高的胶囊，没有缩放余地）。
            常驻显示但很低调，鼠标移上去才变亮——否则用户根本不知道这里能拖。 */}
        {!collapsed && (
          <button
            type="button"
            data-testid="overlay-resize"
            aria-label="拖动调整提示板大小，双击恢复默认尺寸"
            /* 同样不设原生 title：悬停气泡是独立窗口，会被共享出去。 */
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
