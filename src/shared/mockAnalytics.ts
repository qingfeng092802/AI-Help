import type { ConversationTurn, InterviewSession } from './types'

export type InterviewerStyle = 'friendly' | 'professional' | 'strict' | 'stress'
export type RoundFocus = 'round1_basics' | 'round2_deepdive' | 'hr_comprehensive'

export interface CustomMockQuestion {
  id: string
  question: string
  tags: string[]
  bestScore: number | null
  lastScore: number | null
  lastAskedAt: number | null
  deletedAt: number | null
  createdAt: number
  updatedAt: number
}

export const INTERVIEWER_STYLE_PROMPTS: Record<InterviewerStyle, string> = {
  friendly: '面试官风格：友好引导型，语气温和，重点考察候选人是否能清晰表达核心思路。',
  professional: '面试官风格：专业务实型，直奔技术本质与线上落地细节。',
  strict: '面试官风格：严格挑剔型，重点追问边界条件、数据真实性与方案缺陷。',
  stress: '面试官风格：高压压力面，问题犀利紧凑，持续质疑假设与极端故障场景下的兜底能力。'
}

export const ROUND_FOCUS_PROMPTS: Record<RoundFocus, string> = {
  round1_basics: '本场轮次侧重：一面（基础原理 + 核心项目落地细节与代码质量）。',
  round2_deepdive: '本场轮次侧重：二面（复杂场景深挖 + 架构权衡 + 线上故障治理与量化收益）。',
  hr_comprehensive: '本场轮次侧重：HR/综合面（职业规划、团队协作冲突、抗压能力、薪资与稳定性）。'
}

/**
 * B3-1：加权抽题排序（未练过 > 上次得分 <15/25 > 其余；自动过滤软删除条目）。
 */
export function selectWeightedCustomQuestions(
  questions: CustomMockQuestion[],
  count: number
): CustomMockQuestion[] {
  const active = questions.filter((q) => !q.deletedAt)
  const priority = (q: CustomMockQuestion): number => {
    if (q.lastAskedAt === null) return 0 // 未练过最高优先
    const score = q.lastScore ?? q.bestScore
    if (score !== null && score < 15) return 1 // 低分题次高优先
    return 2
  }
  return [...active]
    .sort((a, b) => {
      const pa = priority(a)
      const pb = priority(b)
      if (pa !== pb) return pa - pb
      return (a.lastAskedAt ?? 0) - (b.lastAskedAt ?? 0)
    })
    .slice(0, Math.max(1, count))
}

export interface DimensionDelta {
  key: 'accuracy' | 'depth' | 'structure' | 'evidence'
  label: string
  currentAvg: number
  recentAvg: number | null
  delta: number | null
}

/**
 * B3-2：计算「本场 vs 近 3 场四维均分」涨跌对比（纯前端/纯函数计算）。
 */
export function computeDimensionTrends(
  currentSession: InterviewSession,
  allSessions: InterviewSession[]
): DimensionDelta[] {
  const dims: Array<{ key: DimensionDelta['key']; label: string }> = [
    { key: 'accuracy', label: '准确度' },
    { key: 'depth', label: '技术深度' },
    { key: 'structure', label: '表达结构' },
    { key: 'evidence', label: '量化实证' }
  ]

  const avgForSession = (session: InterviewSession, key: DimensionDelta['key']): number | null => {
    const vals = session.turns
      .map((t) => t.dimensions?.[key])
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0)
    if (vals.length === 0) return null
    return Number((vals.reduce((sum, v) => sum + v, 0) / vals.length).toFixed(2))
  }

  const recentMocks = allSessions
    .filter((s) => s.kind === 'mock' && s.id !== currentSession.id && s.startedAt <= currentSession.startedAt)
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, 3)

  return dims.map(({ key, label }) => {
    const currentAvg = avgForSession(currentSession, key) ?? 0
    const recentVals = recentMocks
      .map((s) => avgForSession(s, key))
      .filter((v): v is number => v !== null)
    const recentAvg =
      recentVals.length > 0
        ? Number((recentVals.reduce((sum, v) => sum + v, 0) / recentVals.length).toFixed(2))
        : null
    const delta = recentAvg !== null ? Number((currentAvg - recentAvg).toFixed(2)) : null
    return { key, label, currentAvg, recentAvg, delta }
  })
}

/**
 * B3-2：筛选得分 < 75%（25 分制下 < 18.75，或 10 分制下 < 7.5）的低分题，
 * 供「将低分题组成 10 分钟加练」一键直通 mock:start 的 customQuestions 模式。
 */
export function extractLowScoreDrillQuestions(session: InterviewSession, maxCount = 5): ConversationTurn[] {
  return session.turns
    .filter((turn) => {
      if (!turn.answer.trim() || turn.score <= 0) return false
      const threshold = turn.score > 10 ? 18.75 : 7.5
      return turn.score < threshold
    })
    .sort((a, b) => a.score - b.score)
    .slice(0, maxCount)
}
