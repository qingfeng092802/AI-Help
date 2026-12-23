import { useMemo, useState } from 'react'
import { averageAnsweredScore, mockProgress, scoreBand } from '@shared/mock'
import type { ConversationTurn, InterviewSession } from '@shared/types'
import { useAppStore } from '../../lib/store'
import { DimensionBars, ScoreBadge, TONE_TEXT, aggregateDimensions, sortedTurns } from './mockShared'

export function MockReport({
  session,
  onRestart
}: {
  session: InterviewSession
  onRestart: () => void
}): JSX.Element {
  const knowledgeBases = useAppStore((state) => state.knowledgeBases)
  const reloadKnowledgeBases = useAppStore((state) => state.reloadKnowledgeBases)
  const showToast = useAppStore((state) => state.showToast)

  const [savedTurns, setSavedTurns] = useState<Record<string, string>>({})

  const turns = useMemo(() => sortedTurns(session), [session])
  const overall = session.overallScore || averageAnsweredScore(turns)
  const band = scoreBand(overall)
  const dimensions = aggregateDimensions(turns)
  const strengths = session.strengthsText.split('\n').map((s) => s.trim()).filter(Boolean)
  const improvements = session.improvementsText.split('\n').map((s) => s.trim()).filter(Boolean)
  const progress = mockProgress(turns)

  const saveTurnToKb = async (turn: ConversationTurn): Promise<void> => {
    const targetKbId = session.activeKBIds[0] ?? knowledgeBases[0]?.id
    const targetKb = knowledgeBases.find((kb) => kb.id === targetKbId)
    if (!targetKb) {
      showToast('还没有知识库，请先去「知识库」页创建一个', 'error')
      return
    }
    const content = (turn.suggestedAnswer || turn.answer || '').trim()
    if (!content) return
    try {
      await window.api.kb.addEntry(targetKb.id, {
        title: turn.question.trim().slice(0, 80) || '模拟复盘题',
        content,
        source: 'mock-review'
      })
      await reloadKnowledgeBases()
      setSavedTurns((prev) => ({ ...prev, [turn.id]: targetKb.name }))
      showToast(`已沉淀到「${targetKb.name}」`, 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '写入知识库失败', 'error')
    }
  }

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
            <div className="mt-0.5 text-xs tabular-nums text-app-muted">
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
              <span className="h-1.5 w-1.5 rounded-full bg-status-success" />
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
              <span className="h-1.5 w-1.5 rounded-full bg-status-warning" />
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
              <div className="mb-3 flex flex-wrap items-center gap-2">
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

              <div className="mb-3 rounded-xl border border-app-border/10 bg-app-border/[0.03] px-4 py-3">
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

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                {turn.suggestedAnswer.trim() ? (
                  <details className="min-w-0 flex-1">
                    <summary className="cursor-pointer text-xs font-medium text-accent">
                      看示范答案
                    </summary>
                    <div className="mt-2 whitespace-pre-wrap rounded-xl border border-accent/20 bg-accent/[0.06] px-4 py-3 text-sm leading-relaxed">
                      {turn.suggestedAnswer}
                    </div>
                  </details>
                ) : (
                  <span />
                )}
                {(turn.suggestedAnswer.trim() || turn.answer.trim()) &&
                  (savedTurns[turn.id] ? (
                    <span className="text-[11px] text-status-success">
                      已存进「{savedTurns[turn.id]}」
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="btn-secondary h-7 shrink-0 px-2.5 text-[11px]"
                      onClick={() => void saveTurnToKb(turn)}
                    >
                      沉淀为知识库条目
                    </button>
                  ))}
              </div>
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
