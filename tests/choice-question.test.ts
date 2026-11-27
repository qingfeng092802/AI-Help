/**
 * 选择题分支（R10 下半）。
 *
 * 两个关注点分开测：
 *  1. 识别：宁可漏（走普通问答题），不可把「A 与 B 的区别」误判成选择题；
 *  2. 注入：选择题才追加作答规则，普通题的用户消息必须逐字不变
 *     （否则 KV 前缀之外的动态段也会漂移，黄金集与人工基线全对不上）。
 */
import { describe, expect, it } from 'vitest'
import { buildChoiceDirective, detectChoiceQuestion } from '../src/shared/choiceQuestion'
import { buildQuestionPrompt } from '../src/main/ai/prompts'

const CHOICE_TEXT = `以下关于 HashMap 的说法，哪个是正确的？
A. HashMap 是线程安全的
B. HashMap 允许一个 null 键
C. HashMap 的迭代顺序固定
D. HashMap 底层一定是红黑树`

describe('选择题识别', () => {
  it('四个选项 → 是选择题，标签按字母序', () => {
    const result = detectChoiceQuestion(CHOICE_TEXT)
    expect(result.isChoice).toBe(true)
    expect(result.labels).toEqual(['A', 'B', 'C', 'D'])
  })

  it('三个选项（含中文顿号 / 括号写法）也能识别', () => {
    const result = detectChoiceQuestion('下列哪个是稳定的排序？\nA、归并排序\nB、快速排序\nC）堆排序')
    expect(result.isChoice).toBe(true)
    expect(result.labels).toEqual(['A', 'B', 'C'])
  })

  it('只有两个选项但没有提问词 → 不算（「A 与 B 的区别」不能被误判）', () => {
    expect(detectChoiceQuestion('A 和 B 的区别是什么？\nA. 事务隔离\nB. 索引结构').isChoice).toBe(false)
  })

  it('两个选项 + 明确问法 → 算', () => {
    expect(detectChoiceQuestion('以下哪个更适合做缓存？A. Redis B. MySQL').isChoice).toBe(true)
  })

  it('「A/B 测试」不是选项标记', () => {
    expect(detectChoiceQuestion('你们怎么做 A/B 测试？').isChoice).toBe(false)
  })

  it('只说「答案是 A」但没有选项列表 → 不算', () => {
    expect(detectChoiceQuestion('这题答案是 A 吗').isChoice).toBe(false)
  })

  it('非选择题不产生标签', () => {
    const result = detectChoiceQuestion('讲讲 Redis 持久化')
    expect(result).toEqual({ isChoice: false, labels: [] })
  })
})

describe('选择题作答规则', () => {
  it('非选择题 → 空串（不污染普通题目）', () => {
    expect(buildChoiceDirective({ isChoice: false, labels: [] })).toBe('')
  })

  it('中文答案要求「答案：X」单标签，并禁止骑墙', () => {
    const text = buildChoiceDirective({ isChoice: true, labels: ['A', 'B', 'C', 'D'] }, 'zh-CN')
    expect(text).toContain('CHOICE QUESTION')
    expect(text).toContain('4 options')
    expect(text).toContain('答案：X')
    expect(text).toContain('never hedge')
    expect(text).not.toContain('Answer：X')
  })

  it('英文答案用 Answer: X', () => {
    expect(buildChoiceDirective({ isChoice: true, labels: ['A', 'B'] }, 'en')).toContain('Answer：X')
  })
})

describe('注入位置：用户消息（动态段）', () => {
  it('选择题：用户消息带规则，且规则在题目之前', () => {
    const prompt = buildQuestionPrompt(CHOICE_TEXT)
    expect(prompt).toContain('CHOICE QUESTION')
    expect(prompt.indexOf('CHOICE QUESTION')).toBeLessThan(prompt.lastIndexOf(CHOICE_TEXT))
  })

  it('普通题：用户消息不含选择题规则（逐字不变）', () => {
    expect(buildQuestionPrompt('讲讲 Redis 持久化')).not.toContain('CHOICE QUESTION')
  })

  it('选择题不会被「分点骨架」接管（两套结构不打架）', () => {
    const prompt = buildQuestionPrompt(`${CHOICE_TEXT}\n并说明为什么其他选项不对？`)
    expect(prompt).toContain('CHOICE QUESTION')
    expect(prompt).not.toContain('REQUIRED PARTS')
  })
})