import type { HrHardFacts } from './types'

export const HR_HARD_FACTS_KB_ID = 'v3-hr-hard-facts'
export const HR_HARD_FACTS_KB_NAME = 'HR 硬信息卡'
export const HR_CONTEXT_START_MARKER = '【HR 硬信息卡（真实口径，严禁杜撰）】'
export const HR_CONTEXT_END_MARKER = '【/HR 硬信息卡】'

export function emptyHrHardFacts(): HrHardFacts {
  return {
    expectedSalaryRange: '',
    salaryFloorNote: '',
    earliestStartDate: '',
    leavingReason: '',
    otherOffersStatus: '',
    cityPreference: '',
    updatedAt: 0
  }
}

export function normalizeHrHardFacts(input: Partial<HrHardFacts> | null | undefined): HrHardFacts {
  return {
    expectedSalaryRange: String(input?.expectedSalaryRange ?? '').trim(),
    salaryFloorNote: String(input?.salaryFloorNote ?? '').trim(),
    earliestStartDate: String(input?.earliestStartDate ?? '').trim(),
    leavingReason: String(input?.leavingReason ?? '').trim(),
    otherOffersStatus: String(input?.otherOffersStatus ?? '').trim(),
    cityPreference: String(input?.cityPreference ?? '').trim(),
    updatedAt: Number(input?.updatedAt ?? Date.now())
  }
}

export function hasAnyHrHardFacts(facts: HrHardFacts): boolean {
  return Boolean(
    facts.expectedSalaryRange ||
      facts.salaryFloorNote ||
      facts.earliestStartDate ||
      facts.leavingReason ||
      facts.otherOffersStatus ||
      facts.cityPreference
  )
}

export interface HrPreparedQAItem {
  id: string
  title: string
  aliases: string[]
  content: string
}

/**
 * 通道 1：自动生成最多 6 条标准 Q&A，写入专用知识库/preparedAnswers 通道，
 * 面试官问薪资/到岗/离职原因/Offer/城市时零延迟命中候选人原话。
 */
export function buildHrPreparedQAs(facts: HrHardFacts): HrPreparedQAItem[] {
  const items: HrPreparedQAItem[] = []
  if (facts.expectedSalaryRange) {
    const answer = facts.salaryFloorNote
      ? `我的期望薪资范围是 ${facts.expectedSalaryRange}。内部底线参考：${facts.salaryFloorNote}。`
      : `我的期望薪资范围是 ${facts.expectedSalaryRange}，具体可以根据岗位定级和总包结构沟通。`
    items.push({
      id: 'hr-fact-salary',
      title: '你的期望薪资是多少？',
      aliases: ['期望薪资', '薪资要求', '要多少钱', '目前薪资', '年包期望', '薪资范围'],
      content: `Q: 你的期望薪资是多少？\nA: ${answer}`
    })
  }
  if (facts.salaryFloorNote) {
    items.push({
      id: 'hr-fact-floor',
      title: '薪资最低能接受多少？可以谈吗？',
      aliases: ['薪资底线', '最低薪资', '接受降薪吗', '底线口径'],
      content: `Q: 薪资最低能接受多少？\nA: ${facts.salaryFloorNote}`
    })
  }
  if (facts.earliestStartDate) {
    items.push({
      id: 'hr-fact-start',
      title: '你最早什么时候可以到岗？',
      aliases: ['到岗时间', '入职时间', '什么时候能入职', '最快到岗'],
      content: `Q: 你最早什么时候可以到岗？\nA: ${facts.earliestStartDate}`
    })
  }
  if (facts.leavingReason) {
    items.push({
      id: 'hr-fact-leaving',
      title: '你为什么考虑离职 / 看新机会？',
      aliases: ['离职原因', '为什么离职', '换工作原因', '为什么看机会'],
      content: `Q: 你为什么考虑离职？\nA: ${facts.leavingReason}`
    })
  }
  if (facts.otherOffersStatus) {
    items.push({
      id: 'hr-fact-offers',
      title: '目前还有在面其他公司或拿到 Offer 吗？',
      aliases: ['其他offer', '面试进度', '手上有offer吗', '在面哪些公司'],
      content: `Q: 目前还有在面其他公司或拿到 Offer 吗？\nA: ${facts.otherOffersStatus}`
    })
  }
  if (facts.cityPreference) {
    items.push({
      id: 'hr-fact-city',
      title: '对工作城市 / Base 地点有什么要求？',
      aliases: ['工作城市', 'base地点', '换城市意愿', '接受异地吗', '能来这个城市吗'],
      content: `Q: 对工作城市和 Base 地点有什么要求？\nA: ${facts.cityPreference}`
    })
  }
  return items
}

/**
 * 通道 2：将非空字段拼为固定摘要段落，供追加到 draft.context（幂等替换旧块）。
 */
export function formatHrContextBlock(facts: HrHardFacts): string {
  const lines: string[] = []
  if (facts.expectedSalaryRange) lines.push(`- 期望薪资：${facts.expectedSalaryRange}`)
  if (facts.salaryFloorNote) lines.push(`- 薪资底线口径：${facts.salaryFloorNote}`)
  if (facts.earliestStartDate) lines.push(`- 最早到岗：${facts.earliestStartDate}`)
  if (facts.leavingReason) lines.push(`- 离职原因：${facts.leavingReason}`)
  if (facts.otherOffersStatus) lines.push(`- 其他面试/Offer 进度：${facts.otherOffersStatus}`)
  if (facts.cityPreference) lines.push(`- 城市/Base 意愿：${facts.cityPreference}`)
  if (lines.length === 0) return ''
  return `${HR_CONTEXT_START_MARKER}\n${lines.join('\n')}\n${HR_CONTEXT_END_MARKER}`
}

/** 幂等地把 HR 硬信息卡段落合并或更新到 draft.context 尾部 */
export function mergeHrContextIntoDraft(existingContext: string, facts: HrHardFacts): string {
  const raw = String(existingContext ?? '')
  const startIdx = raw.indexOf(HR_CONTEXT_START_MARKER)
  const endIdx = raw.indexOf(HR_CONTEXT_END_MARKER)
  let stripped = raw
  if (startIdx >= 0 && endIdx > startIdx) {
    const before = raw.slice(0, startIdx).trimEnd()
    const after = raw.slice(endIdx + HR_CONTEXT_END_MARKER.length).trimStart()
    stripped = [before, after].filter(Boolean).join('\n\n')
  }
  const block = formatHrContextBlock(facts)
  if (!block) return stripped
  return stripped ? `${stripped}\n\n${block}` : block
}
