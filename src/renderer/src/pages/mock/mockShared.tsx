import { DIMENSION_MAX, MOCK_DIMENSIONS } from '@shared/mock'
import type { ConversationTurn, InterviewSession } from '@shared/types'

export const TONE_TEXT: Record<string, string> = {
  success: 'text-status-success',
  info: 'text-accent',
  warning: 'text-status-warning',
  danger: 'text-status-danger'
}

export const TONE_PILL: Record<string, string> = {
  success: 'pill-success',
  info: 'pill-info',
  warning: 'pill-warning',
  danger: 'pill-danger'
}

export function ScoreBadge({ score }: { score: number }): JSX.Element {
  const tone = score >= 80 ? 'success' : score >= 60 ? 'info' : score >= 40 ? 'warning' : 'danger'
  const label = score >= 80 ? '优秀' : score >= 60 ? '良好' : score >= 40 ? '一般' : '需加强'
  return (
    <span className={TONE_PILL[tone]}>
      {score} 分 · {label}
    </span>
  )
}

/** 四维条形图。分项缺失（模型没给）时整块不渲染，不编数 */
export function DimensionBars({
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
                className="block h-full rounded-full bg-accent transition-[width] duration-200"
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
export function aggregateDimensions(turns: ConversationTurn[]): ConversationTurn['dimensions'] {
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

export function sortedTurns(session: InterviewSession): ConversationTurn[] {
  return [...session.turns].sort((a, b) => a.createdAt - b.createdAt)
}
