import { useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '../lib/store'
import { buildInterviewContext } from '../lib/context'
import { selectActiveSession } from '@shared/sessions'
import {
  averageAnsweredScore,
  DEFAULT_MOCK_COUNT,
  DEFAULT_MOCK_DIFFICULTY,
  DIMENSION_MAX,
  MOCK_DIFFICULTY_LABELS,
  MOCK_DIMENSIONS,
  MOCK_QUESTION_COUNTS,
  mockProgress,
  nextUnansweredIndex,
  scoreBand,
  type MockDifficulty
} from '@shared/mock'
import type { ConversationTurn, InterviewSession } from '@shared/types'
import { MAX_CUSTOM_MOCK_QUESTIONS, parseCustomQuestions } from '@shared/mockQuestions'
import { appendDictation } from '@shared/dictation'
import { useDictation } from '../lib/useDictation'

/**
 * 模拟面试页。
 *
 * 与「面试准备」的根本区别：那里 AI 是**替你答**的助手，这里是**考你**的面试官。
 * 所以这条链路上一个 token 都不会推到提示板——`selectActiveSession` 只认
 * `kind='formal'`，模拟面试开始时悬浮窗不会有任何反应。
 *
 * 页面状态**全部从 sessions 派生**，只在两处留了本地状态：
 *   - `answerDraft`：正在敲、还没提交的那段字；
 *   - `activeIndex`：用户点了第几题（默认是第一个未作答的）。
 * 这样切页面回来、甚至点「重新评分」，进度都还在。
 */

/* ------------------------------ 小工具 ------------------------------ */

const TONE_TEXT: Record<string, string> = {
  success: 'text-emerald-400',
  info: 'text-accent',
  warning: 'text-amber-400',
  danger: 'text-red-400'
}

const TONE_PILL: Record<string, string> = {
  success: 'pill-success',
  info: 'pill-info',
  warning: 'pill-warning',
  danger: 'pill-danger'
}

function ScoreBadge({ score }: { score: number }): JSX.Element {
  const band = scoreBand(score)
  return (
    <span className={TONE_PILL[band.tone]}>
      {score} 分 · {band.label}
    </span>
  )
}

/** 四维条形图。分项缺失（模型没给）时整块不渲染，不编数 */
function DimensionBars({
  dimensions,
  compact = false
}: {
  dimensions: NonNullable<ConversationTurn['dimensions']>
  compact?: boolean
}): JSX.Element {
  return (
    <div className={compact ? 'flex flex-col gap-1.5' : 'flex flex-col gap-2.5'}>
      {MOCK_DIMENSIONS.map((dimension) => {
        const value = dimensions[dimension.key] ?? 0
        const percent = Math.max(0, Math.min(100, (value / DIMENSION_MAX) * 100))
        return (
          <div key={dimension.key} className="flex items-center gap-3">
            <span className="w-[68px] shrink-0 text-[11px] text-app-muted">
              {dimension.label}
            </span>
            <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-app-border/10">
              <span
                className="block h-full rounded-full bg-accent transition-[width] duration-500"
                style={{ width: `${percent}%` }}
              />
            </span>
            <span className="w-9 shrink-0 text-right text-[11px] tabular-nums text-app-muted">
              {value}
              <span className="text-app-muted/50">/{DIMENSION_MAX}</span>
            </span>
          </div>
        )
      })}
    </div>
  )
}

/** 把每题的四个维度取平均，得到整场的分项画像 */
function aggregateDimensions(turns: ConversationTurn[]): ConversationTurn['dimensions'] {
  const scored = turns.filter((turn) => turn.answer.trim() && turn.dimensions)
  if (scored.length === 0) return null
  const result = { content: 0, structure: 0, specificity: 0, fit: 0 }
  for (const turn of scored) {
    for (const dimension of MOCK_DIMENSIONS) {
      result[dimension.key] += turn.dimensions![dimension.key] ?? 0
    }
  }
  for (const dimension of MOCK_DIMENSIONS) {
    result[dimension.key] = Math.round(result[dimension.key] / scored.length)
  }
  return result
}

function sortedTurns(session: InterviewSession): ConversationTurn[] {
  return [...session.turns].sort((a, b) => a.createdAt - b.createdAt)
}

/* ------------------------------ 配置态 ------------------------------ */

function MockSetup({ onStarted }: { onStarted: () => void }): JSX.Element {
  const draft = useAppStore((state) => state.draft)
  const patchDraft = useAppStore((state) => state.patchDraft)
  const knowledgeBases = useAppStore((state) => state.knowledgeBases)
  const setPage = useAppStore((state) => state.setPage)
  const showToast = useAppStore((state) => state.showToast)
  const reloadSessions = useAppStore((state) => state.reloadSessions)

  const [count, setCount] = useState<number>(DEFAULT_MOCK_COUNT)
  const [difficulty, setDifficulty] = useState<MockDifficulty>(DEFAULT_MOCK_DIFFICULTY)
  const [starting, setStarting] = useState(false)
  const [customText, setCustomText] = useState('')
  const customQuestions = useMemo(() => parseCustomQuestions(customText), [customText])

  const toggleKB = (id: string): void => {
    const next = draft.activeKBIds.includes(id)
      ? draft.activeKBIds.filter((item) => item !== id)
      : [...draft.activeKBIds, id]
    patchDraft({ activeKBIds: next })
  }

  const start = async (): Promise<void> => {
    if (!draft.role.trim()) {
      showToast('请先填写目标岗位，出题需要知道面的是什么岗', 'error')
      return
    }
    setStarting(true)
    try {
      await window.api.mock.start({
        role: draft.role.trim(),
        context: buildInterviewContext(draft),
        activeKBIds: draft.activeKBIds,
        count,
        difficulty,
        customQuestions
      })
      await reloadSessions()
      onStarted()
      showToast(
        customQuestions.length > 0
          ? `已按你的 ${customQuestions.length} 道题开始，答完可让面试官追问`
          : `已出好 ${count} 道题，开始作答吧`,
        'success'
      )
    } catch (error) {
      showToast(error instanceof Error ? error.message : '出题失败，请重试', 'error')
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="mx-auto max-w-[920px] px-10 py-8">
      <header className="mb-8">
        <h1 className="text-[24px] font-semibold tracking-tight leading-tight">模拟面试</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-app-muted">
          AI 扮演面试官出题并逐题评分点评，给出可直接口述的示范答案。
        </p>
      </header>

      <section className="mb-8 border-t border-app-border/[0.07] pt-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_280px]">
          <div className="space-y-4">
            <div>
              <label className="label">目标岗位</label>
              <input
                className="input"
                data-testid="mock-role"
                placeholder="例如：高级后端工程师"
                value={draft.role}
                onChange={(event) => patchDraft({ role: event.target.value })}
              />
            </div>
            <div>
              <label className="label">岗位描述 (JD)</label>
              <textarea
                className="input min-h-[112px]"
                data-testid="mock-jd"
                placeholder="与「面试准备」页共用同一份资料，出题会按岗位与 JD 定向发问"
                value={draft.jd}
                onChange={(event) => patchDraft({ jd: event.target.value })}
              />
            </div>
          </div>

          <div className="space-y-5 lg:border-l lg:border-app-border/[0.07] lg:pl-6">
            <div>
              <label className="label">题量</label>
              <div className="segmented" data-testid="mock-count">
                {MOCK_QUESTION_COUNTS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className="segmented-item"
                    data-active={count === value}
                    onClick={() => setCount(value)}
                  >
                    {value} 题
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="label">难度</label>
              <div className="segmented" data-testid="mock-difficulty">
                {(['easy', 'normal', 'hard'] as MockDifficulty[]).map((value) => (
                  <button
                    key={value}
                    type="button"
                    className="segmented-item"
                    data-active={difficulty === value}
                    onClick={() => setDifficulty(value)}
                  >
                    {value === 'easy' ? '简单' : value === 'normal' ? '标准' : '困难'}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-app-muted">
                {MOCK_DIFFICULTY_LABELS[difficulty]}
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="mb-8 border-t border-app-border/[0.07] pt-6">
        <h2 className="mb-1 text-[13px] font-semibold text-app-text/85">考察知识库</h2>
        <p className="mb-3.5 text-xs text-app-muted">
          勾选的库会作为出题依据，至少有一道题会追问其中准备过的内容。
        </p>
        {knowledgeBases.length === 0 ? (
          <button type="button" className="btn-secondary w-full" onClick={() => setPage('knowledge')}>
            还没有知识库，去创建
          </button>
        ) : (
          <div className="divide-y divide-app-border/[0.06] overflow-hidden rounded-xl border border-app-border/[0.08] bg-app-surface">
            {knowledgeBases.map((kb) => {
              const active = draft.activeKBIds.includes(kb.id)
              return (
                <button
                  key={kb.id}
                  type="button"
                  data-testid={`mock-kb-${kb.id}`}
                  data-active={active}
                  onClick={() => toggleKB(kb.id)}
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-150 ${
                    active ? 'bg-app-surface-2/80' : 'hover:bg-app-surface-2/40'
                  }`}
                >
                  <span
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] font-bold ${
                      active
                        ? 'border-accent bg-accent text-white'
                        : 'border-app-border/25 text-transparent'
                    }`}
                  >
                    ✓
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-app-text">
                    {kb.name}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-app-muted">
                    {kb.entries.length} 条
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </section>

      <section className="mb-10">
        <h2 className="mb-2 text-[13px] font-semibold tracking-[0.01em] text-app-muted">自定义题目</h2>
        <p className="mb-3 text-xs text-app-muted">
          一行一道，序号（1. / - / •）会自动去掉；填了就跳过 AI 出题，直接用你的题库，最多{' '}
          {MAX_CUSTOM_MOCK_QUESTIONS} 道
        </p>
        <textarea
          className="input min-h-[120px] font-normal leading-relaxed"
          data-testid="mock-custom-questions"
          placeholder={'例如：\n1. 介绍你最近做的项目，重点说你的贡献\n2. 为什么选择我们团队'}
          value={customText}
          onChange={(event) => setCustomText(event.target.value)}
        />
        {customQuestions.length > 0 && (
          <p className="mt-2 text-xs text-app-muted">
            将按这 {customQuestions.length} 道题面试，上方题量与难度会自动忽略
          </p>
        )}
      </section>

      <button
        type="button"
        className="btn-primary w-full"
        data-testid="mock-start"
        disabled={starting}
        onClick={start}
      >
        {starting ? '正在出题…' : '开始模拟面试'}
      </button>
      <p className="mt-3 text-center text-xs text-app-muted">
        出题需要一次模型调用，通常 3–8 秒。作答过程中提示板不会参与——这场是你自己答。
      </p>
    </div>
  )
}

/* ------------------------------ 答题态 ------------------------------ */

function MockSession({
  session,
  onFinished
}: {
  session: InterviewSession
  onFinished: (sessionId: string) => void
}): JSX.Element {
  const reloadSessions = useAppStore((state) => state.reloadSessions)
  const showToast = useAppStore((state) => state.showToast)

  const turns = useMemo(() => sortedTurns(session), [session])
  const progress = mockProgress(turns)

  const [activeIndex, setActiveIndex] = useState(() => {
    const next = nextUnansweredIndex(turns)
    return next >= 0 ? next : 0
  })
  const [answerDraft, setAnswerDraft] = useState('')
  const [evaluating, setEvaluating] = useState(false)
  const [followingUp, setFollowingUp] = useState(false)
  const [summarizing, setSummarizing] = useState(false)
  /** 追问成功后要跳到末尾那道新题：等 store 刷新带回来再跳 */
  const pendingFollowupRef = useRef(false)

  /**
   * 语音作答：口述直接进答题框。
   *
   * 只追加不覆盖 —— 用户可能已经手敲了半句，语音是接着说的。
   * 拼接规则（中英文之间补空格、重复句去重、超长截断）在 `shared/dictation`，
   * 那是纯函数，单测覆盖了边界，不靠这里的手感。
   */
  const dictation = useDictation((chunk) => {
    window.api.asr.pushDictationAudio(chunk)
  })
  const [dictating, setDictating] = useState(false)

  /**
   * 订阅口述定稿。
   *
   * 用 `api.on` 而不是 `onState` 那种返回取消函数的写法：这个页面是唯一的
   * 口述消费者，不存在两处同时订阅互相顶掉的问题。
   */
  useEffect(() => {
    return window.api.subscribe('asr:dictation', (payload) => {
      const text = String((payload as { text?: string })?.text ?? '')
      if (!text) return
      setAnswerDraft((prev) => appendDictation(prev, text))
    })
  }, [])

  const toggleDictation = async (): Promise<void> => {
    if (dictating) {
      dictation.stop()
      await window.api.asr.setDictation(false)
      setDictating(false)
      showToast('语音作答已停止')
      return
    }
    const connected = await window.api.asr.setDictation(true)
    if (!connected) {
      showToast('语音识别没连上，请检查语音设置或改用键盘输入', 'error')
      return
    }
    const ok = await dictation.start()
    if (!ok) {
      await window.api.asr.setDictation(false)
      showToast(dictation.error || '打不开麦克风', 'error')
      return
    }
    setDictating(true)
    showToast('开始听写，说完一句会自动上屏')
  }

  /** 离开这一题 / 这一页就别再占着麦克风了 */
  useEffect(() => {
    return () => {
      dictation.stop()
      void window.api.asr.setDictation(false)
    }
    // dictation 的方法引用是稳定的 useCallback，但对象每轮都新——只依赖 stop
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dictation.stop])

  const current = turns[activeIndex] ?? turns[0]

  /**
   * 切题时把输入框重置成该题已保存的答案。
   * 依赖 `current?.id` 而不是 `activeIndex`：重新评分后 turns 会换新对象，
   * 按 index 依赖会在原地把用户正在编辑的内容冲掉。
   */
  useEffect(() => {
    setAnswerDraft(current?.answer ?? '')
  }, [current?.id])

  /**
   * 追问成功 → 会话多出一轮。等这一轮真的出现在 turns 里再跳过去，
   * 否则会先跳到越界下标、被兜底回第一题，界面闪一下。
   */
  useEffect(() => {
    if (!pendingFollowupRef.current) return
    const lastIndex = turns.length - 1
    const last = turns[lastIndex]
    if (!last || last.answer.trim()) return
    pendingFollowupRef.current = false
    setActiveIndex(lastIndex)
  }, [turns])

  if (!current) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-app-muted">
        这场模拟面试没有题目
      </div>
    )
  }

  const submit = async (): Promise<void> => {
    const answer = answerDraft.trim()
    if (!answer) {
      showToast('先写点内容再提交', 'error')
      return
    }
    setEvaluating(true)
    try {
      const result = await window.api.mock.evaluate({
        sessionId: session.id,
        turnId: current.id,
        answer
      })
      await reloadSessions()
      if (!result.ok) {
        // 答案已经落库，只是评分没成功——如实说，并让用户能原地重试
        showToast(result.error || '评分失败，答案已保存', 'error')
        return
      }
      /**
       * 评分成功后**停在原地**，让用户看分数、点评和示范答案。
       *
       * 这里曾经是 `if (next >= 0) setActiveIndex(next)` 自动跳下一题，
       * 而 CHANGELOG 1.0.18 明确记录过这个决策的来龙去脉：
       * 「最初提交答案后自动跳下一题。Playwright 第一次跑就挂了：分数回来的
       * 同一帧页面就翻页，用户看不到点评和示范答案——而那正是这个功能唯一的价值。
       * 改成停在原地，用户点『下一题』。」
       *
       * 也就是说这次是**行为回退**：代码又跳了，界面里同时还有「下一题」按钮，
       * 逻辑重复且与文档相反。翻页一律交给用户点按钮。
       */
      showToast('已评分，可查看点评后点「下一题」')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '评分失败', 'error')
    } finally {
      setEvaluating(false)
    }
  }

  /**
   * 让面试官基于这道题的回答追一句。
   * 成功后由 pendingFollowupRef 等会话刷新完再跳题，避免下标越界闪回第一题。
   */
  const askFollowup = async (): Promise<void> => {
    if (!current.answer.trim()) {
      showToast('先提交答案，再让面试官追问', 'error')
      return
    }
    setFollowingUp(true)
    try {
      await window.api.mock.followup({ sessionId: session.id, turnId: current.id })
      pendingFollowupRef.current = true
      await reloadSessions()
      showToast('面试官追问了一句，已切到新题')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '追问生成失败', 'error')
    } finally {
      setFollowingUp(false)
    }
  }

  const finish = async (): Promise<void> => {
    setSummarizing(true)
    try {
      const result = await window.api.mock.summary(session.id)
      await reloadSessions()
      if (result.degraded) {
        showToast('总评生成失败，已按逐题平均分记录，逐题点评仍然可看', 'error')
      }
      onFinished(session.id)
    } catch (error) {
      showToast(error instanceof Error ? error.message : '生成总评失败', 'error')
    } finally {
      setSummarizing(false)
    }
  }

  const scored = current.score > 0
  const isLast = progress.done

  return (
    <div className="grid h-full grid-cols-[260px_minmax(0,1fr)]">
      {/* 题号与进度 */}
      <div className="flex min-h-0 flex-col border-r border-app-border/[0.06] p-4">
        <div className="mb-3 px-1">
          <div className="text-sm font-semibold">模拟面试</div>
          <div className="mt-0.5 truncate text-xs text-app-muted">{session.role || '未填岗位'}</div>
          <div className="mt-2 text-[11px] text-app-muted">
            已答 {progress.answered} / {progress.total}
          </div>
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-app-border/10">
            <div
              className="h-full rounded-full bg-accent transition-[width]"
              style={{ width: `${progress.total ? (progress.answered / progress.total) * 100 : 0}%` }}
            />
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
          {turns.map((turn, index) => {
            const answered = turn.answer.trim().length > 0
            return (
              <button
                key={turn.id}
                type="button"
                data-testid={`mock-turn-${index}`}
                data-active={index === activeIndex}
                onClick={() => setActiveIndex(index)}
                className={`rounded-2xl border px-3 py-2.5 text-left transition-colors ${
                  index === activeIndex
                    ? 'border-accent/45 bg-accent/10'
                    : 'border-transparent bg-app-border/[0.03] hover:bg-app-surface-2'
                }`}
              >
                <span className="flex items-center gap-2">
                  <span className="text-xs font-medium">第 {index + 1} 题</span>
                  {turn.score > 0 ? (
                    <span className={`ml-auto text-[11px] tabular-nums ${TONE_TEXT[scoreBand(turn.score).tone]}`}>
                      {turn.score}
                    </span>
                  ) : answered ? (
                    <span className="ml-auto text-[10px] text-app-muted">未评分</span>
                  ) : (
                    <span className="ml-auto text-[10px] text-app-muted/60">未作答</span>
                  )}
                </span>
                <span className="mt-0.5 block truncate text-[11px] text-app-muted">
                  {turn.category || '面试题'}
                </span>
              </button>
            )
          })}
        </div>

        {isLast && (
          <button
            type="button"
            className="btn-primary mt-3 w-full"
            data-testid="mock-summary"
            disabled={summarizing}
            onClick={finish}
          >
            {summarizing ? '正在生成总评…' : '生成总评'}
          </button>
        )}
      </div>

      {/* 当前题 */}
      <div className="min-h-0 overflow-y-auto p-6">
        <div className="mb-4 flex items-center gap-2">
          <span className="pill-muted">第 {activeIndex + 1} 题</span>
          <span className="pill-info">{current.category || '面试题'}</span>
          {scored && <ScoreBadge score={current.score} />}
        </div>

        <div className="mb-4 rounded-2xl border border-app-border/10 bg-app-border/[0.03] px-4 py-3">
          <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-app-muted">
            面试官
          </div>
          <div className="whitespace-pre-wrap text-sm leading-relaxed">{current.question}</div>
        </div>

        <label className="label">你的回答</label>
        <textarea
          className="input min-h-[200px] font-normal leading-relaxed"
          data-testid="mock-answer"
          placeholder="按平时说话的方式写就行，不用排版。写完后按 Ctrl + Enter 提交评分。"
          value={answerDraft}
          onChange={(event) => setAnswerDraft(event.target.value)}
          onKeyDown={(event) => {
            // Ctrl/Cmd + Enter 提交：单按回车要留给换行和中文输入法
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
              event.preventDefault()
              if (!evaluating) void submit()
            }
          }}
        />

        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            className="btn-primary"
            data-testid="mock-submit"
            disabled={evaluating || !answerDraft.trim()}
            onClick={submit}
          >
            {evaluating ? '正在评分…' : scored ? '重新评分' : '提交评分'}
          </button>
          {/*
            语音作答。放在「提交」右边而不是塞进输入框内：口述期间用户可能还想
            手动改字，两者共用同一个 textarea，不抢位置。
            样式跟着状态走 —— 正在听写时必须是显眼的红点，否则用户不知道
            麦克风还开着（这是隐私问题，不只是体验问题）。
          */}
          <button
            type="button"
            className={`btn ${
              dictating
                ? 'bg-red-500/15 text-red-400 hover:bg-red-500/25'
                : 'bg-app-border/10 text-app-text hover:bg-app-surface-2'
            }`}
            data-testid="mock-dictate"
            data-active={dictating}
            aria-pressed={dictating}
            disabled={evaluating}
            onClick={toggleDictation}
          >
            <span className="flex items-center gap-2">
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  dictating ? 'animate-pulse bg-red-500' : 'bg-app-muted/50'
                }`}
              />
              {dictating ? '正在听写，点此停止' : '用嘴说'}
            </span>
          </button>
          {current.answer.trim() && (
            <button
              type="button"
              className="btn-secondary"
              data-testid="mock-followup"
              disabled={followingUp || evaluating}
              onClick={askFollowup}
            >
              {followingUp ? '面试官在想…' : '让面试官追问'}
            </button>
          )}
          <span className="text-xs text-app-muted">
            {answerDraft.trim().replace(/\s/g, '').length} 字
            {evaluating ? ' · 评分要几秒，答案已经保存' : ''}
          </span>
        </div>
        {dictation.error && (
          <p className="mt-2 text-xs text-red-400">{dictation.error}</p>
        )}

        {/* 评分结果 */}
        {scored && (
          <div className="mt-5 flex flex-col gap-3">
            <div className="card p-5">
              <div className="mb-3 flex items-center gap-3">
                <span className={`text-[32px] font-bold leading-none tabular-nums ${TONE_TEXT[scoreBand(current.score).tone]}`}>
                  {current.score}
                </span>
                <span className="text-xs text-app-muted">
                  / 100 · {scoreBand(current.score).label}
                </span>
              </div>
              {current.dimensions ? (
                <DimensionBars dimensions={current.dimensions} />
              ) : (
                <p className="text-xs text-app-muted">这次评分没有返回分项。</p>
              )}
            </div>

            {current.feedback.trim() && (
              <div className="card p-5" data-testid="mock-feedback">
                <div className="mb-2 text-[11px] font-medium uppercase tracking-wide text-app-muted">
                  点评
                </div>
                <div className="whitespace-pre-wrap text-sm leading-relaxed">
                  {current.feedback}
                </div>
              </div>
            )}

            {current.suggestedAnswer.trim() && (
              <div className="card border-accent/25 p-5" data-testid="mock-suggested">
                <div className="mb-2 text-[11px] font-medium uppercase tracking-wide text-accent">
                  可以这样说
                </div>
                <div className="whitespace-pre-wrap text-sm leading-relaxed">
                  {current.suggestedAnswer}
                </div>
              </div>
            )}
          </div>
        )}

        {!isLast && (
          <button
            type="button"
            className="btn-secondary mt-5"
            onClick={() => {
              const next = turns.findIndex(
                (turn, index) => index > activeIndex && !turn.answer.trim()
              )
              setActiveIndex(next >= 0 ? next : Math.min(activeIndex + 1, turns.length - 1))
            }}
          >
            下一题
          </button>
        )}
      </div>
    </div>
  )
}

/* ------------------------------ 报告态 ------------------------------ */

function MockReport({
  session,
  onRestart
}: {
  session: InterviewSession
  onRestart: () => void
}): JSX.Element {
  const turns = useMemo(() => sortedTurns(session), [session])
  const overall = session.overallScore || averageAnsweredScore(turns)
  const band = scoreBand(overall)
  const dimensions = aggregateDimensions(turns)
  const strengths = session.strengthsText.split('\n').map((s) => s.trim()).filter(Boolean)
  const improvements = session.improvementsText.split('\n').map((s) => s.trim()).filter(Boolean)
  const progress = mockProgress(turns)

  return (
    <div className="mx-auto max-w-[880px] px-10 py-10">
      <header className="mb-9">
        <div className="flex items-center gap-2">
          <span className="pill-info">模拟面试</span>
          <span className="text-[13px] text-app-muted">
            {session.role || '未填岗位'} · {new Date(session.startedAt).toLocaleString('zh-CN')}
          </span>
        </div>
        <h1 className="mt-2 text-[28px] font-semibold leading-tight">面试报告</h1>
      </header>

      <section className="mb-10">
        <div className="flex items-end gap-4">
          <div className={`text-[56px] font-bold leading-none tabular-nums ${TONE_TEXT[band.tone]}`}>
            {overall || '—'}
          </div>
          <div className="pb-2">
            <div className="text-sm font-medium">{band.label}</div>
            <div className="mt-0.5 text-xs text-app-muted">
              共 {progress.total} 题，已答 {progress.answered} 题
            </div>
          </div>
        </div>

        {dimensions && (
          <div className="mt-5 border-t border-app-border/[0.06] pt-4">
            <div className="mb-3 text-[11px] font-medium uppercase tracking-wide text-app-muted">
              分项表现
            </div>
            <DimensionBars dimensions={dimensions} />
          </div>
        )}

        {session.summaryFeedback.trim() ? (
          <p className="mt-5 whitespace-pre-wrap border-t border-app-border/[0.06] pt-4 text-sm leading-relaxed">
            {session.summaryFeedback}
          </p>
        ) : (
          <p className="mt-5 border-t border-app-border/[0.06] pt-4 text-xs text-app-muted">
            这场没有生成总评（可能中途退出或总评调用失败），总分按已作答的题取平均。
          </p>
        )}
      </section>

      {(strengths.length > 0 || improvements.length > 0) && (
        <div className="mb-4 grid grid-cols-2 gap-4">
          <section className="card">
            <div className="mb-3 flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <h2 className="text-sm font-semibold">强项</h2>
            </div>
            {strengths.length > 0 ? (
              <ul className="flex flex-col gap-2">
                {strengths.map((item) => (
                  <li key={item} className="text-sm leading-relaxed text-app-text/90">
                    {item}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-app-muted">没有提炼出明显强项</p>
            )}
          </section>

          <section className="card">
            <div className="mb-3 flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              <h2 className="text-sm font-semibold">待改进</h2>
            </div>
            {improvements.length > 0 ? (
              <ul className="flex flex-col gap-2">
                {improvements.map((item) => (
                  <li key={item} className="text-sm leading-relaxed text-app-text/90">
                    {item}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-app-muted">没有提炼出待改进项</p>
            )}
          </section>
        </div>
      )}

      <section className="mb-6">
        <h2 className="mb-3 px-1 text-[13px] font-semibold tracking-[0.01em] text-app-muted">
          逐题回顾
        </h2>
        <div className="flex flex-col gap-3">
          {turns.map((turn, index) => (
            <div key={turn.id} className="card p-5">
              <div className="mb-3 flex items-center gap-2">
                <span className="pill-muted">第 {index + 1} 题</span>
                <span className="pill-info">{turn.category || '面试题'}</span>
                {turn.score > 0 ? (
                  <span className="ml-auto">
                    <ScoreBadge score={turn.score} />
                  </span>
                ) : (
                  <span className="ml-auto text-[11px] text-app-muted">未评分</span>
                )}
              </div>

              <div className="mb-3 whitespace-pre-wrap text-sm font-medium leading-relaxed">
                {turn.question}
              </div>

              <div className="mb-3 rounded-2xl border border-app-border/10 bg-app-border/[0.03] px-4 py-3">
                <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-app-muted">
                  你的回答
                </div>
                <div className="whitespace-pre-wrap text-sm leading-relaxed">
                  {turn.answer.trim() || '（未作答）'}
                </div>
              </div>

              {turn.dimensions && (
                <div className="mb-3">
                  <DimensionBars dimensions={turn.dimensions} compact />
                </div>
              )}

              {turn.feedback.trim() && (
                <div className="mb-2">
                  <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-app-muted">
                    点评
                  </div>
                  <div className="whitespace-pre-wrap text-sm leading-relaxed text-app-text/90">
                    {turn.feedback}
                  </div>
                </div>
              )}

              {turn.suggestedAnswer.trim() && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs font-medium text-accent">
                    看示范答案
                  </summary>
                  <div className="mt-2 whitespace-pre-wrap rounded-2xl border border-accent/20 bg-accent/[0.06] px-4 py-3 text-sm leading-relaxed">
                    {turn.suggestedAnswer}
                  </div>
                </details>
              )}
            </div>
          ))}
        </div>
      </section>

      <button type="button" className="btn-primary w-full" onClick={onRestart}>
        再练一次
      </button>
    </div>
  )
}

/* ------------------------------ 入口 ------------------------------ */

export default function MockPage(): JSX.Element {
  const sessions = useAppStore((state) => state.sessions)
  const reportId = useAppStore((state) => state.mockReportId)
  const setReportId = useAppStore((state) => state.setMockReportId)

  const activeSession = useMemo(() => selectActiveSession(sessions, 'mock'), [sessions])
  const reportSession = useMemo(
    () => (reportId ? sessions.find((item) => item.id === reportId) ?? null : null),
    [sessions, reportId]
  )

  // 进行中的那场永远优先：用户从报告页点「再练一次」会新建会话，
  // 这时如果还看 reportId 就会卡在旧报告上。
  if (activeSession) {
    return <MockSession session={activeSession} onFinished={(id) => setReportId(id)} />
  }

  if (reportSession) {
    return <MockReport session={reportSession} onRestart={() => setReportId(null)} />
  }

  return <MockSetup onStarted={() => setReportId(null)} />
}
