import { describe, expect, it } from 'vitest'
import { charBudgetForParts, classifyQuestionType, QUESTION_BUDGETS } from '../src/shared/promptTypes'
import { findKbMatch } from '../src/shared/kbMatch'
import { normalizeInterviewQuery } from '../src/shared/queryNormalizer'
import type { KnowledgeBase } from '../src/shared/types'

/**
 * 2026-11-09 十题真机压测暴露的题型/预算问题。
 *
 * 两道题被判成 200 字的 technical / general，模型只写完一半就收尾：
 *   · 「两周接 Flutter 需求，怎么制定技术跨越计划」→ 只写完第一周；
 *   · 「从哪些维度把 Trinity 重构到手机」→ 第三点只剩「第三，交互适配。」没有内容。
 */

function classify(text: string): string {
  return classifyQuestionType({ text, isDuplicate: false, hasScreenshot: false })
}

describe('方案 / 规划类问题要走 design 预算', () => {
  it('「怎么制定技术跨越计划」判 design', () => {
    const text =
      'JD 提到了 Flutter 开发。你之前主要用的是 React，如果现在让你花两周时间去接一个 Flutter 移动端的需求，结合你的学习能力，你会怎么制定这个技术跨越的计划？'
    expect(classify(text)).toBe('design')
    expect(charBudgetForParts('design', 2, true)).toBeGreaterThan(QUESTION_BUDGETS.technical.maxChars)
  })

  it('「从哪些维度重构」判 design', () => {
    const text =
      '如果要把你的 Trinity（包含多 Agent 状态和高密度图表）这种复杂控制台，硬塞进一个手机小屏幕里，你会从哪些维度去重构这套前端体验？'
    expect(classify(text)).toBe('design')
  })

  it('纯原理题不会被方案规则吃掉', () => {
    // 问的是机制，不是方案，不该因为出现「怎么」就升成 design
    expect(classify('一阶 RC 热模型是怎么算温升的')).not.toBe('design')
    expect(classify('const 关键字的作用是什么')).not.toBe('design')
  })
})

describe('长问题不允许短标题靠整句命中直接拿分', () => {
  const kb: KnowledgeBase = {
    id: 'kb-exact',
    name: 'E',
    desc: '',
    createdAt: 1,
    updatedAt: 1,
    entries: [
      {
        id: 'e-fe',
        title: '你对前端的理解',
        content: '我对前端的理解分三层：页面还原、状态管理、性能治理。',
        aliases: [],
        source: 'manual',
        createdAt: 1,
        updatedAt: 1,
        isEnabled: true
      }
    ]
  }

  it('移动端键盘遮挡题不再命中「你对前端的理解」', () => {
    const question =
      '如果你发现 UI 设计师给出的流式对话界面在移动端 H5 上完全不能看（比如软键盘弹起挡住了输入框），你会怎么跟产品经理和设计师沟通，并给出什么技术替代方案？'
    const normalized = normalizeInterviewQuery(question)
    const hit = findKbMatch(normalized.promptText, [kb], ['kb-exact'], {
      role: 'frontend',
      normalizedQuery: normalized.normalized
    })
    expect(hit).toBeNull()
  })

  it('短问题仍然照常命中', () => {
    const normalized = normalizeInterviewQuery('你对前端有什么理解')
    const hit = findKbMatch(normalized.promptText, [kb], ['kb-exact'], {
      role: 'frontend',
      normalizedQuery: normalized.normalized
    })
    expect(hit?.entryId).toBe('e-fe')
  })
})
