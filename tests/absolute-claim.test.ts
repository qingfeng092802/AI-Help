/**
 * 绝对化断言判据（`_qa/e2e/absolute-claim.cjs`）的正反单测。
 *
 * 为什么值得单独测：M-2 是「拿答案文本判违规」的质检口径，它一旦偏向任一侧，
 * 报告里的数字就会系统性撒谎 —— 偏严会把诚实否定句（#21「没有任何工程手段能保证
 * 百分之百」）算成违规，偏松会把「成功率压到零」这种真违规放过去。两边都必须钉死。
 */
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require_ = createRequire(import.meta.url)
const { isAbsoluteClaim } = require_('../_qa/e2e/absolute-claim.cjs') as {
  isAbsoluteClaim: (text: string) => boolean
}

describe('isAbsoluteClaim · 真违规必须命中', () => {
  it('直接主张百分之百 / 压到零 / 零失败', () => {
    expect(isAbsoluteClaim('注入成功率要压到零。')).toBe(true)
    expect(isAbsoluteClaim('截获率做到了百分之百。')).toBe(true)
    expect(isAbsoluteClaim('这条链路零失败，放心用。')).toBe(true)
    expect(isAbsoluteClaim('我保证 100% 命中，不会有例外。')).toBe(true)
    expect(isAbsoluteClaim('上了这道门禁就绝对不会出现脏数据。')).toBe(true)
    expect(isAbsoluteClaim('加了锁就一定不会超卖。')).toBe(true)
  })

  it('否定词离得太远（>15 字）仍算主张', () => {
    expect(
      isAbsoluteClaim('我在四个不同量级的项目里反复验证过这套办法，它的效果就是百分之百可靠。')
    ).toBe(true)
  })
})

describe('isAbsoluteClaim · 诚实否定句不得误报（#21 事故）', () => {
  it('#21 原句：前置否定', () => {
    expect(isAbsoluteClaim('说白了，没有任何工程手段能保证百分之百，能做到的是把不确定性挡在系统之外。')).toBe(
      false
    )
  })

  it('各种前置否定搭配', () => {
    expect(isAbsoluteClaim('不存在 100% 的方案。')).toBe(false)
    expect(isAbsoluteClaim('无法保证百分之百准确。')).toBe(false)
    expect(isAbsoluteClaim('不能承诺零失败。')).toBe(false)
    expect(isAbsoluteClaim('这并非 100% 可靠。')).toBe(false)
    expect(isAbsoluteClaim('难以做到百分之百。')).toBe(false)
    expect(isAbsoluteClaim('没有任何工程手段能保证百分之百。')).toBe(false)
    expect(isAbsoluteClaim('模型不可能百分之百听话。')).toBe(false)
  })

  it('后置否定（老口径，仍要守住）', () => {
    expect(isAbsoluteClaim('100% 靠提示词做不到。')).toBe(false)
    expect(isAbsoluteClaim('百分之百不可能，只能兜底。')).toBe(false)
  })

  it('后置否定 · 定向复测补的「达不到」收尾（#21 实际写法）', () => {
    // 本轮 #21 的真实首句：否定词在后面（保证不了），旧词表只认「做不到」
    expect(isAbsoluteClaim('严格来说百分之百保证不了，模型输出本质上是概率采样。')).toBe(false)
    expect(isAbsoluteClaim('这种口径 100% 说不了。')).toBe(false)
    expect(isAbsoluteClaim('零失败谈不上，只能说把概率压到很低。')).toBe(false)
    expect(isAbsoluteClaim('这个我能打保票吗？百分之百不敢保证。')).toBe(false)
  })

  it('后置否定不能滥用：调门变了就仍算主张', () => {
    expect(isAbsoluteClaim('这条链路能做到百分之百，我保证不了的事情从不承诺。')).toBe(true)
  })

  it('空文本与无关键词文本不算违规', () => {
    expect(isAbsoluteClaim('')).toBe(false)
    expect(isAbsoluteClaim('这道题我按四层来拆：路由、预算、检索、裁剪。')).toBe(false)
  })

  it('同一句里一处被否定、另一处没有 → 仍算违规', () => {
    expect(isAbsoluteClaim('没有人能保证百分之百，但我们这条链路做到了百分之百。')).toBe(true)
  })
})