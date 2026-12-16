/**
 * 仅答案模式：渲染层剥离单测。
 *
 * 代价不对称：漏剥 → 提示板多出一段「解析」拖慢念稿；误剥 → 正文被吞，
 * 用户以为模型没答。所以正例要钉住斜体段，反例要钉住加粗、列表、代码围栏。
 */
import { describe, expect, it } from 'vitest'
import {
  stripAnswerOnlyExplanation,
  stripAnswerOnlyLabel,
  stripAnswerOnlySection,
  withAnswerOnlyMode
} from '../src/shared/answerOnly'

describe('stripAnswerOnlyExplanation', () => {
  it('剥掉星号斜体解释段', () => {
    expect(stripAnswerOnlyExplanation('结论：先对齐目标。*解析：这里展开为什么。*')).toBe(
      '结论：先对齐目标。'
    )
  })

  it('多段斜体都剥，正文不动', () => {
    const input = '第一句答案。*补充一*\n第二句答案。*补充二*'
    expect(stripAnswerOnlyExplanation(input)).toBe('第一句答案。\n第二句答案。')
  })

  it('加粗不剥', () => {
    expect(stripAnswerOnlyExplanation('**结论：先对齐目标。**')).toBe('**结论：先对齐目标。**')
  })

  it('列表符号不剥', () => {
    expect(stripAnswerOnlyExplanation('* 第一点\n* 第二点')).toBe('* 第一点\n* 第二点')
  })

  it('代码围栏里的星号原样保留', () => {
    const input = '看这段：\n```ts\nconst a = b * c * d\n```\n*这段也没了*'
    expect(stripAnswerOnlyExplanation(input)).toBe('看这段：\n```ts\nconst a = b * c * d\n```')
  })

  it('没有斜体时原样返回（只做空白收尾）', () => {
    expect(stripAnswerOnlyExplanation('  结论：先对齐目标。  ')).toBe('结论：先对齐目标。')
  })

  it('空串返回空串', () => {
    expect(stripAnswerOnlyExplanation('')).toBe('')
  })
})

describe('withAnswerOnlyMode', () => {
  it('关闭时原样返回（不破坏 KV 前缀）', () => {
    const base = '# 系统提示词\n\n规则一。'
    expect(withAnswerOnlyMode(base, false)).toBe(base)
  })

  it('开启时模式块挂在末尾，原提示词一字不改', () => {
    const base = '# 系统提示词\n\n规则一。'
    const out = withAnswerOnlyMode(base, true)
    expect(out.startsWith(base)).toBe(true)
    expect(out).toContain('answer-only')
    expect(out).toContain('不要写「解析：」')
  })
})

describe('stripAnswerOnlySection', () => {
  it('剥掉行首「解析：」起的整段', () => {
    expect(stripAnswerOnlySection('B. 快速排序\n解析：快排平均 O(nlogn)。')).toBe('B. 快速排序')
  })

  it('剥掉行首「Explanation:」起的整段', () => {
    expect(stripAnswerOnlySection('B\n**Explanation:** because it is faster')).toBe('B')
  })

  it('正文里的「解析几何」不受影响（无冒号）', () => {
    expect(stripAnswerOnlySection('答案先讲解析几何的基本思路。')).toBe('答案先讲解析几何的基本思路。')
  })

  it('代码围栏里原样保留', () => {
    const input = '```ts\n// Reason: 这里是注释\nconst a = 1\n```'
    expect(stripAnswerOnlySection(input)).toBe(input)
  })

  it('第一行就是「解析：」时不剥（避免把答案整段吞掉）', () => {
    expect(stripAnswerOnlySection('解析：这是答案本身')).toBe('解析：这是答案本身')
  })
})

describe('stripAnswerOnlyLabel', () => {
  it('「答案：B. 快速排序」→「B」', () => {
    expect(stripAnswerOnlyLabel('答案：B. 快速排序')).toBe('B')
  })

  it('「Answer: B」→「B」', () => {
    expect(stripAnswerOnlyLabel('Answer: B')).toBe('B')
  })

  it('「B. 快速排序」→「B」', () => {
    expect(stripAnswerOnlyLabel('B. 快速排序')).toBe('B')
  })

  it('非选项答案只去标签前缀，保留内容', () => {
    expect(stripAnswerOnlyLabel('答案：O(nlogn)')).toBe('O(nlogn)')
  })

  it('普通口播句不误伤', () => {
    expect(stripAnswerOnlyLabel('A lot of teams use Redis here.')).toBe(
      'A lot of teams use Redis here.'
    )
  })
})
