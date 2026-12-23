import { useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '../../lib/store'
import { mockProgress, nextUnansweredIndex, scoreBand } from '@shared/mock'
import { appendDictation } from '@shared/dictation'
import type { InterviewSession } from '@shared/types'
import { useDictation } from '../../lib/useDictation'
import { DimensionBars, ScoreBadge, TONE_TEXT, sortedTurns } from './mockShared'

export function MockSession({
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
  const pendingFollowupRef = useRef(false)

  const dictation = useDictation((chunk) => {
    window.api.asr.pushDictationAudio(chunk)
  })
  const [dictating, setDictating] = useState(false)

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

  useEffect(() => {
    return () => {
      dictation.stop()
      void window.api.asr.setDictation(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dictation.stop])

  const current = turns[activeIndex] ?? turns[0]

  useEffect(() => {
    setAnswerDraft(current?.answer ?? '')
  }, [current?.id])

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
        showToast(result.error || '评分失败，答案已保存', 'error')
        return
      }
      showToast('已评分，可查看点评后点「下一题」')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '评分失败', 'error')
    } finally {
      setEvaluating(false)
    }
  }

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
      <div className="flex min-h-0 flex-col border-r border-app-border/[0.06] p-4">
        <div className="mb-3 px-1">
          <div className="text-sm font-semibold">模拟面试</div>
          <div className="mt-0.5 truncate text-xs text-app-muted">{session.role || '未填岗位'}</div>
          <div className="mt-2 text-[11px] tabular-nums text-app-muted">
            已答 {progress.answered} / {progress.total}
          </div>
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-app-border/10">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-200"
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
                className={`rounded-xl border px-3 py-2.5 text-left ${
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
            onClick={() => void finish()}
          >
            {summarizing ? '正在生成总评…' : '生成总评'}
          </button>
        )}
      </div>

      <div className="min-h-0 overflow-y-auto p-6">
        <div className="mb-4 flex items-center gap-2">
          <span className="pill-muted">第 {activeIndex + 1} 题</span>
          <span className="pill-info">{current.category || '面试题'}</span>
          {scored && <ScoreBadge score={current.score} />}
        </div>

        <div className="mb-4 rounded-xl border border-app-border/10 bg-app-border/[0.03] px-4 py-3">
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
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              if (!evaluating) void submit()
            }
          }}
        />

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="btn-primary"
            data-testid="mock-submit"
            disabled={evaluating || !answerDraft.trim()}
            onClick={() => void submit()}
          >
            {evaluating ? '正在评分…' : scored ? '重新评分' : '提交评分'}
          </button>
          <button
            type="button"
            className={`btn ${
              dictating
                ? 'bg-status-danger/15 text-status-danger hover:bg-status-danger/25'
                : 'bg-app-border/10 text-app-text hover:bg-app-surface-2'
            }`}
            data-testid="mock-dictate"
            data-active={dictating}
            aria-pressed={dictating}
            disabled={evaluating}
            onClick={() => void toggleDictation()}
          >
            <span className="flex items-center gap-2">
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  dictating ? 'bg-status-danger' : 'bg-app-muted/50'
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
              onClick={() => void askFollowup()}
            >
              {followingUp ? '面试官在想…' : '让面试官追问'}
            </button>
          )}
          <span className="text-xs tabular-nums text-app-muted">
            {answerDraft.trim().replace(/\s/g, '').length} 字
            {evaluating ? ' · 评分要几秒，答案已经保存' : ''}
          </span>
        </div>
        {dictation.error && (
          <p className="mt-2 text-xs text-status-danger">{dictation.error}</p>
        )}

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
