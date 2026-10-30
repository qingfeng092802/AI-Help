import type { InterviewSession, InterviewSessionKind } from './types'

/**
 * 会话「活跃态」的唯一判定规则。
 *
 * 主窗口与提示板**共用这一个函数**。此前两边各写一套：
 *  - 主窗口用 store 里的内存态 `activeSessionId`（只在点「开始面试」时写入，
 *    应用重启/窗口重载后就丢）；
 *  - 提示板用「未结束会话里 startedAt 最新的一条」（自己内联实现了一遍）。
 *
 * 于是重启后会出现分叉：提示板认为**有**进行中的会话（可截图、可识别），
 * 主窗口却显示「开始面试」按钮，点下去就创造出第二个未结束会话，
 * 而那个「幽灵会话」在主窗口里没有任何入口能结束它。
 *
 * 统一成纯函数后，只要 sessions 是从主进程取回的真实数据，两边结论必然一致；
 * 放在 shared 下也让它能被 Node 单测直接覆盖（无 DOM / Electron 依赖）。
 *
 * ── 为什么必须按 kind 过滤（2026-10-23 加模拟面试时补）──────────────
 *
 * 原来只看「未结束」，于是模拟面试一开就会被当成正式面试：
 * 提示板把它挂成当前会话，面试官出的模拟题一到，AI 立刻替你答出来——
 * 而模拟面试的全部意义就是**自己答**。同时「面试准备」页也会从
 * 「开始面试」变成「结束面试」，看起来像串台了。
 *
 * 默认 `formal`：助手只服务于正式面试。模拟面试页自己显式传 `mock`。
 */
export function selectActiveSession(
  sessions: InterviewSession[],
  kind: InterviewSessionKind = 'formal'
): InterviewSession | null {
  let latest: InterviewSession | null = null
  for (const session of sessions) {
    if (session.endedAt) continue
    if ((session.kind ?? 'formal') !== kind) continue
    if (!latest || session.startedAt > latest.startedAt) latest = session
  }
  return latest
}
