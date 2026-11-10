/**
 * 单次提问的**全局重试预算**。
 *
 * 背景：主答题链路里有三处独立的"再问模型一次"，各自只限自己 1 次，
 * 互不知情。它们是顺序执行的，所以可以叠加：
 *
 *   1. `clarification` —— 首答整句反问（"您是指 XX 吗"）→ 重答
 *   2. `continuation`  —— 追问答得和上一题几乎一样 → 换角度重答
 *   3. `completion`    —— design 多分项答案过短/编号项不够 → 补全
 *
 * 最坏组合是 1 + 3 或 2 + 3，合计 4 次模型请求。按单次 8 秒算，
 * 面试官要干等半分钟以上——这比"答案略短"严重得多。
 *
 * 为什么上限是 2 而不是 1：
 *   - 设 1 会砍掉执行顺序最后的 `completion`，design 短答问题会原样回来；
 *   - 三处的触发条件高度分离（反问 / 重复 / 过短），实际很少同时命中，
 *     2 次预算覆盖了所有真实组合，同时把最坏情况从 4 次压到 3 次。
 *
 * 为什么上限是 2 而不是 3：等于没有约束。钱和延迟都要有硬顶。
 */

/**
 * 单次提问允许的重试总次数（不含首次请求）。
 *
 * 达到上限后，后续重试一律跳过并写 `[retry_budget]` 诊断日志——
 * 宁可答案略短，也不能让用户盯着转圈等到怀疑软件卡死。
 */
export const MAX_TOTAL_RETRIES = 2

/**
 * 重试的优先级，也是主链路的执行顺序。
 *
 * 预算不够时，排在前面的先花：
 *   1. `clarification` —— 答非所问是最致命的，必须优先救；
 *   2. `continuation`  —— 重复上一题等于这道题白答；
 *   3. `completion`    —— 只是短了点，内容方向是对的，牺牲它损失最小。
 *
 * 这个顺序**就是代码里的顺序**，不是独立配置。把它写成常量是为了让单测
 * 能断言"优先级没被改乱"——如果有人把 completion 挪到 clarification 前面，
 * 预算耗尽时被牺牲的对象就变了，这种改动必须显式暴露。
 */
export const RETRY_PRIORITY = ['clarification', 'continuation', 'completion'] as const

export type RetryReason = (typeof RETRY_PRIORITY)[number]

/** 是否还有预算可花。`cap` 可注入，便于单测覆盖边界 */
export function canSpendRetry(used: number, cap: number = MAX_TOTAL_RETRIES): boolean {
  return used < cap
}

/**
 * 重试预算计数器。
 *
 * 用计数器对象而不是散落的布尔标记：三处重试共享同一个实例，
 * "还剩几次"是一个可读的整体状态，写进诊断日志一眼能看懂。
 */
export interface RetryBudget {
  /** 已花掉的次数 */
  readonly used: number
  /** 剩余次数 */
  readonly left: number
  /** 尝试花掉一次；预算耗尽返回 false 且不改状态 */
  spend(): boolean
}

export function createRetryBudget(cap: number = MAX_TOTAL_RETRIES): RetryBudget {
  let used = 0
  return {
    get used() {
      return used
    },
    get left() {
      return cap - used
    },
    spend() {
      if (!canSpendRetry(used, cap)) return false
      used += 1
      return true
    }
  }
}
