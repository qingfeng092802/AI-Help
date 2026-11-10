import { describe, expect, it } from 'vitest'
import {
  CODE_FENCE_MAX_RATIO,
  NUMBERED_PROTECT_MAX_RATIO,
  countAnswerChars,
  trimToCharBudget
} from '../src/shared/promptTypes'

/**
 * 编号项保护锁的**上界**。
 *
 * 背景：`trimWouldDropLastNumberedItem` 的存在是为了「不把最后一个编号项砍没」
 * （2026-10-31 Q7 事故：400 字上限砍掉第 3 条判断标准，评分直接掉 20 分）。
 * 但它原来没有上界，2026-11-10 真实验证抓到 design 题预算 500 字、实际输出
 * 2218 字仍然 `trimmed=no` —— 保护了编号项，废掉了整条答案。
 *
 * 这一组同时守两件事：
 *   1. 小幅超预算时保护仍然生效（不能为了修 bug 把原有价值一起削掉）；
 *   2. 严重超预算时必须放弃保护、强制截断。
 */

/** 构造带编号项的长答案：每项约 bodyChars 字，**带逗号**（贴近真实答案形态） */
function numberedText(itemCount: number, bodyChars: number): string {
  return Array.from({ length: itemCount }, (_, index) => {
    const marker = index + 1
    return `${marker}. ${'内容，'.repeat(Math.ceil(bodyChars / 3))}。`
  }).join('')
}

describe('保护锁保留原有价值', () => {
  it('小幅超预算（1.24 倍）仍然整段放行，不丢最后一项', () => {
    // 与 legacy 断言 `编号项保护锁：不把最后一项裁掉` 同一形态
    const text = `1. ${'甲'.repeat(30)}。2. ${'乙'.repeat(30)}。3. ${'丙'.repeat(30)}。`
    const result = trimToCharBudget(text, 80)
    expect(result.trimmed).toBe(false)
    expect(result.text).toContain('3. ')
  })

  it('预算内的编号项根本不触发截断', () => {
    expect(trimToCharBudget('1. 甲。2. 乙。3. 丙。', 100).trimmed).toBe(false)
  })

  it('恰好 2 倍时仍保护（边界包含在内）', () => {
    // 构造 200 字 / 预算 100 = 正好 2 倍
    const text = numberedText(3, 64)
    const chars = countAnswerChars(text)
    const result = trimToCharBudget(text, Math.ceil(chars / NUMBERED_PROTECT_MAX_RATIO))
    expect(result.trimmed).toBe(false)
  })
})

describe('超过上界必须强制截断', () => {
  it('复现 2026-11-10 的 Q5：约 2000 字 / 预算 500', () => {
    /**
     * 真实数据：`[answer] type=design chars=2218 max=500 trimmed=no`
     *
     * 这里用 4 项 × 500 字 ≈ 2000 字复现同一形态。修复前这条会返回原文
     * （trimmed=false），修复后必须截断。
     */
    const text = numberedText(4, 500)
    const result = trimToCharBudget(text, 500)
    expect(result.trimmed).toBe(true)
    expect(countAnswerChars(result.text)).toBeLessThan(countAnswerChars(text))
  })

  it('截断后落在预算附近，不是只留开头一句', () => {
    const text = numberedText(4, 500)
    const result = trimToCharBudget(text, 500)
    const chars = countAnswerChars(result.text)
    // 至少要拿到预算的一半，否则等于把答案砍成了空话
    expect(chars).toBeGreaterThan(250)
    // 也不能继续超预算（允许一点余量：截断按句，可能略超）
    expect(chars).toBeLessThan(700)
  })

  it('截断后仍然是完整句，不留半句', () => {
    const text = numberedText(4, 500)
    const result = trimToCharBudget(text, 500)
    expect(/[。！？!?…]$/.test(result.text.trim())).toBe(true)
  })

  it('4 倍以上一定会截断，与项目数无关', () => {
    for (const items of [2, 3, 6]) {
      const text = numberedText(items, 400)
      const budget = Math.ceil(countAnswerChars(text) / 4)
      expect(trimToCharBudget(text, budget).trimmed).toBe(true)
    }
  })
})

describe('不误伤其他路径', () => {
  it('无编号项的普通长文本仍按句截断', () => {
    const text = '第一句话说完了。第二句话也说完了。第三句话还是说完了。'
    const result = trimToCharBudget(text, 20)
    expect(result.trimmed).toBe(true)
    expect(countAnswerChars(result.text)).toBeLessThanOrEqual(20)
  })

  it('代码块在 3 倍以内整段放行', () => {
    const text = '```ts\nconst a = 1\n```\n' + '补充说明。'.repeat(40)
    // 约 213 字 / 预算 100 ≈ 2.1 倍：算法题的大段代码不该在这里被剥掉
    expect(trimToCharBudget(text, 100).trimmed).toBe(false)
  })

  it('代码占比过大的超长答案只保留正文', () => {
    /**
     * 复现 2026-11-10 的 Q5：716 字正文 + 1877 字 Python 代码，预算 500。
     *
     * `containsCodeFence` 原来一眼命中就整段放行，于是 2631 字上了提示板。
     * 修法不是切代码（切一半比超长更糟），而是丢掉代码、只留能念出口的正文。
     */
    const sentence = '节点只做一件事，边分固定边和条件边两种。'
    const prose = sentence.repeat(25)
    const code = '```python\n' + 'def route(state): return state\n'.repeat(70) + '```\n'
    const result = trimToCharBudget(`1. 思路：${prose}\n\n3. 代码：\n${code}${prose}`, 500)
    expect(result.trimmed).toBe(true)
    expect(result.text.includes('```')).toBe(false)
    expect(result.text).toContain('节点只做一件事')
    // 代码没了，`3. 代码：` 这个空标题也得一起走，不能留个空壳
    expect(result.text.includes('代码：')).toBe(false)
    expect(countAnswerChars(result.text)).toBeLessThan(700)
    expect(/[。！？!?]$/.test(result.text.trim())).toBe(true)
  })

  it('纯代码答案不会被剥成空壳', () => {
    // 正文不足 120 字：代码就是答案主体，剥掉等于交白卷
    const text = '```python\n' + 'def solve(nums): return max(nums)\n'.repeat(120) + '```\n'
    const result = trimToCharBudget(text, 500)
    expect(result.trimmed).toBe(false)
    expect(result.text.includes('def solve')).toBe(true)
  })

  it('代码块上限常量是 3，下调会误伤算法题', () => {
    expect(CODE_FENCE_MAX_RATIO).toBe(3)
  })

  it('单句小幅超限时保留原样，不切半句', () => {
    const oneSentence = '这一句话特别长'.repeat(10) + '。'
    // 71 字 / 预算 40 ≈ 1.8 倍：仍在保护范围内，硬切只会剩半句话
    expect(trimToCharBudget(oneSentence, 40).trimmed).toBe(false)
  })

  it('单句严重超限时与编号项同一上界，也要截断', () => {
    /**
     * 这是 `!out` 分支（整段没有任何停顿符）的入口。
     *
     * 原来的取舍是「宁可超长，也不留半句」——在 71 字 / 预算 40 这种小幅
     * 超限下是对的；但同一句话遇上 20 字预算就是 3.6 倍，规则就变成了
     * 「预算形同虚设」。所以这里复用 `NUMBERED_PROTECT_MAX_RATIO`：
     * 超过 2 倍一律硬切，代价是末尾可能是半句，由句号兜住收尾。
     */
    const oneSentence = '这一句话特别长'.repeat(10) + '。'
    const result = trimToCharBudget(oneSentence, 20)
    expect(result.trimmed).toBe(true)
    expect(countAnswerChars(result.text)).toBeLessThan(countAnswerChars(oneSentence))
    expect(/[。！？!?]$/.test(result.text.trim())).toBe(true)
  })

  it('上限为 0 或空串不截断', () => {
    expect(trimToCharBudget('一二三四五', 0).trimmed).toBe(false)
    expect(trimToCharBudget('', 60).trimmed).toBe(false)
  })

  it('上界常量是 2，改动它必须重算误伤范围', () => {
    expect(NUMBERED_PROTECT_MAX_RATIO).toBe(2)
  })
})
