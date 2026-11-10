/** 提示板全局热键触发的两条指令 */
export type AskCommand = 'regenerate' | 'expand'

export const ASK_COMMAND_LABELS: Record<AskCommand, string> = {
  regenerate: '换角度重答',
  expand: '展开技术细节'
}

/**
 * 把热键指令拼成这一轮发给模型的题面。
 *
 * 原题在前、指令在后：既保留面试官原话（知识库命中、题型判定都依赖它），
 * 又让模型知道这不是一次全新的提问。
 */
export function buildCommandQuestion(action: AskCommand, question: string): string {
  const suffix =
    action === 'regenerate'
      ? '（请换一个技术维度重新回答，不要重复上一版的方向与措辞。）'
      : '（请把核心实现原理和源码级细节展开讲，150 字左右，不要重复上一版的表述。）'
  return `${question.trim()}\n\n${suffix}`
}

/**
 * Alt+4「极简重述」的题面。
 *
 * 场景：念到一半发现这段太长、面试官已经在走神，需要一个 50 字以内的版本
 * 把结论说清就收。所以把**屏幕上正在显示的那段答案**整段带进去让模型压缩。
 *
 * 硬约束写在题面里，字数上限由 `ai:ask` 的 `charBudget` 兜底 ——
 * 只写「不超过 50 字」是建议，模型该写多长还写多长。
 */
export function buildRestateQuestion(currentAnswer: string): string {
  const body = String(currentAnswer ?? '').trim()
  return (
    '（下面这段是我刚才的回答。请把它压成一句不超过 50 字的大白话，' +
    '只输出这一句：不要开场白、不要解释、不要 Markdown、不要分点；' +
    '保留最关键的一个事实或数字即可。\n' +
    `${body}）`
  )
}

/** 覆盖式重答：把当前答案并入「被覆盖」列表，只保留最近 1 条 */export function mergeSupersededAnswers(
  previous: string[] | undefined,
  currentAnswer: string
): string[] {
  const prior = (previous ?? []).filter((item) => item.trim())
  const text = currentAnswer.trim()
  return [...prior, text].filter(Boolean).slice(-1)
}
