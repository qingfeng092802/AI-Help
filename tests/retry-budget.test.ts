import { describe, expect, it } from 'vitest'
import {
  MAX_TOTAL_RETRIES,
  RETRY_PRIORITY,
  canSpendRetry,
  createRetryBudget
} from '../src/shared/retryBudget'

/**
 * 全局重试预算。
 *
 * 这一组断言守的不是「计数器能加一」——那种测试没有价值。
 * 它守的是三个**决策**，任何一个被改动都必须显式暴露：
 *   1. 上限是 2（把最坏 4 次请求压到 3 次），不是 1 也不是无限；
 *   2. 预算耗尽时牺牲的是 `completion`，不是 `clarification`；
 *   3. 花完就真的花完，不会因为重复调用而偷偷续上。
 */

describe('上限值', () => {
  it('默认上限是 2 —— 改这个数字必须重算最坏延迟', () => {
    /**
     * 面试场景的硬约束：面试官等答案，等的不是「更完整的答案」。
     *
     * 上限 1 会让 design 短答题失去唯一的补全机会（completion 排在最后）；
     * 上限 3 等于没有约束（首次 + 3 次重试 = 4 次请求）。
     * 细节取舍见 `shared/retryBudget.ts` 顶部注释。
     */
    expect(MAX_TOTAL_RETRIES).toBe(2)
  })

  it('边界：第 3 次才拒绝，第 1、2 次放行', () => {
    // 用 `<` 而不是 `<=` 是这里的全部风险点：写成 <= 会白送一次
    expect(canSpendRetry(0)).toBe(true)
    expect(canSpendRetry(1)).toBe(true)
    expect(canSpendRetry(2)).toBe(false)
    expect(canSpendRetry(3)).toBe(false)
  })
})

describe('计数器行为', () => {
  it('花两次后拒绝第三次，且状态不再变化', () => {
    const budget = createRetryBudget()
    expect(budget.spend()).toBe(true)
    expect(budget.spend()).toBe(true)
    expect(budget.used).toBe(2)
    expect(budget.left).toBe(0)

    // 关键：拒绝时不递增。否则诊断日志里的 used 会一直涨，
    // 看日志的人会误以为真的发了 5 次请求
    expect(budget.spend()).toBe(false)
    expect(budget.spend()).toBe(false)
    expect(budget.used).toBe(2)
    expect(budget.left).toBe(0)
  })

  it('cap 可注入：0 表示一次都不给', () => {
    const budget = createRetryBudget(0)
    expect(budget.left).toBe(0)
    expect(budget.spend()).toBe(false)
    expect(budget.used).toBe(0)
  })

  it('cap = 1 时只放行一次', () => {
    const budget = createRetryBudget(1)
    expect(budget.spend()).toBe(true)
    expect(budget.spend()).toBe(false)
    expect(budget.used).toBe(1)
  })

  it('left 随 spend 递减，与实际剩余一致', () => {
    const budget = createRetryBudget(2)
    expect(budget.left).toBe(2)
    budget.spend()
    expect(budget.left).toBe(1)
    budget.spend()
    expect(budget.left).toBe(0)
  })
})

describe('优先级：预算耗尽时牺牲谁', () => {
  it('顺序是 答非所问 > 重复 > 补全', () => {
    /**
     * 这个顺序必须与 `ipc.ts` 里三处重试的**执行顺序**一致。
     * 如果有人把 completion 挪到前面，预算被它先花掉，
     * 就会出现「答案短被补全了，但整句反问没被纠正」——最坏的结果。
     */
    expect(RETRY_PRIORITY).toEqual(['clarification', 'continuation', 'completion'])
    expect(RETRY_PRIORITY.indexOf('clarification')).toBeLessThan(
      RETRY_PRIORITY.indexOf('continuation')
    )
    expect(RETRY_PRIORITY.indexOf('continuation')).toBeLessThan(
      RETRY_PRIORITY.indexOf('completion')
    )
  })

  it('反问 + 重复同时出现时，两次预算刚好用光，补全被跳过', () => {
    // 真实叠加场景：首答整句反问 → 重答后又和上一题撞了 → 还想补全
    const budget = createRetryBudget()
    const granted: string[] = []
    for (const reason of RETRY_PRIORITY) {
      if (budget.spend()) granted.push(reason)
    }
    expect(granted).toEqual(['clarification', 'continuation'])
    expect(granted).not.toContain('completion')
  })

  it('只触发补全时，它拿得到预算（不被前两项空占）', () => {
    // 前两项没触发就不该消耗预算——它们用的是 && 短路，不是预扣
    const budget = createRetryBudget()
    const clarificationNeeded = false
    const continuationNeeded = false
    const completionNeeded = true

    if (clarificationNeeded) budget.spend()
    if (continuationNeeded) budget.spend()
    const completionGranted = completionNeeded ? budget.spend() : false

    expect(completionGranted).toBe(true)
    expect(budget.used).toBe(1)
  })

  it('三次都触发时总请求数是 3 次而不是 4 次', () => {
    // 首次 + 2 次重试。这是本次改动的全部收益：
    // 改动前是 首次 + 3 次重试 = 4 次，按单次 8 秒算多等 8 秒
    const budget = createRetryBudget()
    let requests = 1 // 首次
    for (const _reason of RETRY_PRIORITY) {
      if (budget.spend()) requests += 1
    }
    expect(requests).toBe(3)
    expect(requests).toBe(1 + MAX_TOTAL_RETRIES)
  })
})
