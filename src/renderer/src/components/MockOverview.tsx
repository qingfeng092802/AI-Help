import type { InterviewSession } from '@shared/types'
import { averageAnsweredScore, mockProgress, scoreBand } from '@shared/mock'
import { aggregateDimensions, DimensionBars } from './ScoreViews'

/**
 * 模拟面试的整场概览（总分 / 分项 / 总评 / 强项与待改进）。
 * 报告页和历史记录详情共用一份，避免两边口径分叉。
 */
export default function MockOverview({ session }: { session: InterviewSession }): JSX.Element | null {
  if (session.kind !== 'mock') return null

  const turns = [...session.turns].sort((a, b) => a.createdAt - b.createdAt)
  const overall = session.overallScore || averageAnsweredScore(turns)
  const progress = mockProgress(turns)
  const dimensions = aggregateDimensions(turns)
  const strengths = session.strengthsText
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
  const improvements = session.improvementsText
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)

  if (overall <= 0 && !session.summaryFeedback.trim()) return null

  return (
    <section className="card p-5">
      <div className="flex items-end gap-4">
        <div
          className={`text-[42px] font-bold leading-none tabular-nums ${
            overall > 0 ? '' : 'text-app-muted'
          }`}
        >
          {overall || '—'}
        </div>
        <div className="pb-1.5">
          <div className="text-sm font-medium">
            {overall > 0 ? scoreBand(overall).label : '未评分'}
          </div>
          <div className="mt-0.5 text-xs text-app-muted">
            共 {progress.total} 题，已答 {progress.answered} 题
          </div>
        </div>
      </div>

      {dimensions && (
        <div className="mt-4 border-t border-app-border/[0.06] pt-3.5">
          <DimensionBars dimensions={dimensions} />
        </div>
      )}

      {session.summaryFeedback.trim() && (
        <p className="mt-4 whitespace-pre-wrap border-t border-app-border/[0.06] pt-3.5 text-sm leading-relaxed">
          {session.summaryFeedback}
        </p>
      )}

      {(strengths.length > 0 || improvements.length > 0) && (
        <div className="mt-4 grid grid-cols-2 gap-4 border-t border-app-border/[0.06] pt-3.5">
          <div>
            <div className="mb-2 flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-status-success" />
              <span className="text-xs font-semibold">强项</span>
            </div>
            <ul className="flex flex-col gap-1.5">
              {strengths.map((item) => (
                <li key={item} className="text-xs leading-relaxed text-app-text/85">
                  {item}
                </li>
              ))}
            </ul>
          </div>

          <div>
            <div className="mb-2 flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-status-warning" />
              <span className="text-xs font-semibold">待改进</span>
            </div>
            <ul className="flex flex-col gap-1.5">
              {improvements.map((item) => (
                <li key={item} className="text-xs leading-relaxed text-app-text/85">
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  )
}
