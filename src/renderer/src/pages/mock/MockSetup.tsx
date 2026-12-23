import { useMemo, useState } from 'react'
import { useAppStore } from '../../lib/store'
import { buildInterviewContext } from '../../lib/context'
import {
  DEFAULT_MOCK_COUNT,
  DEFAULT_MOCK_DIFFICULTY,
  MOCK_DIFFICULTY_LABELS,
  MOCK_QUESTION_COUNTS,
  type MockDifficulty
} from '@shared/mock'
import { MAX_CUSTOM_MOCK_QUESTIONS, parseCustomQuestions } from '@shared/mockQuestions'

export function MockSetup({ onStarted }: { onStarted: () => void }): JSX.Element {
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
        <h1 className="text-[24px] font-semibold leading-tight tracking-tight">模拟面试</h1>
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
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left ${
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
        onClick={() => void start()}
      >
        {starting ? '正在出题…' : '开始模拟面试'}
      </button>
      <p className="mt-3 text-center text-xs text-app-muted">
        出题需要一次模型调用，通常 3–8 秒。作答过程中提示板不会参与——这场是你自己答。
      </p>
    </div>
  )
}
