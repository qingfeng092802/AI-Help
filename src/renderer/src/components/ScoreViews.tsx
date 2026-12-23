import { DIMENSION_MAX, MOCK_DIMENSIONS, scoreBand } from '@shared/mock'
import type { ConversationTurn } from '@shared/types'

/**
 * 评分展示的公共零件。
 *
 * 抽出来是因为同一个分数会出现在三个地方：模拟面试页的当场点评、
 * 模拟面试页的报告、历史记录页的回顾。三处各写一遍的话，
 * 迟早出现「报告里是绿色、历史里是灰色」这种不一致。
 */

const TONE_TEXT: Record<string, string> = {
  success: 'text-status-success',
  info: 'text-accent',
  warning: 'text-status-warning',
  danger: 'text-status-danger'
}

const TONE_PILL: Record<string, string> = {
  success: 'pill-success',
  info: 'pill-info',
  warning: 'pill-warning',
  danger: 'pill-danger'
}

export function scoreTextClass(score: number): string {
  return TONE_TEXT[scoreBand(score).tone] ?? TONE_TEXT.info
}

/** 分数胶囊：`82 分 · 内容够，表达可再紧` */
export function ScoreBadge({ score }: { score: number }): JSX.Element {
  const band = scoreBand(score)
  return (
    <span className={TONE_PILL[band.tone] ?? TONE_PILL.info}>
      {score} 分 · {band.label}
    </span>
  )
}

/**
 * 四维条形。
 *
 * 分项缺失时由调用方决定不渲染——这里不做「按总分均摊」的兜底，
 * 均摊出来的四个数字看起来像真的，实际上是把一个数复制了四遍。
 */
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

/** 把每题的四个维度取平均，得到整场的分项画像；一题都没分项时返回 null */
export function aggregateDimensions(
  turns: ConversationTurn[]
): ConversationTurn['dimensions'] {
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
