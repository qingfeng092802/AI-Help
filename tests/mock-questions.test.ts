/**
 * 自定义题目解析单测：粘贴题库的常见脏格式要收敛成干净列表。
 */
import { describe, expect, it } from 'vitest'
import { MAX_CUSTOM_MOCK_QUESTIONS, parseCustomQuestions } from '../src/shared/mockQuestions'

describe('parseCustomQuestions', () => {
  it('按行拆分并剥常见序号', () => {
    expect(parseCustomQuestions('1. 介绍项目\n2、为什么选我们\n- 反问环节\n• 职业规划')).toEqual([
      '介绍项目',
      '为什么选我们',
      '反问环节',
      '职业规划'
    ])
  })

  it('空行/空白行被丢弃', () => {
    expect(parseCustomQuestions('\n  \n第一题\n\n第二题\n')).toEqual(['第一题', '第二题'])
  })

  it('重复题只留一次', () => {
    expect(parseCustomQuestions('第一题\n第一题\n1. 第一题')).toEqual(['第一题'])
  })

  it('上限 20 道', () => {
    const text = Array.from({ length: 30 }, (_, i) => `题目${i + 1}`).join('\n')
    expect(parseCustomQuestions(text)).toHaveLength(MAX_CUSTOM_MOCK_QUESTIONS)
  })

  it('空输入返回空数组', () => {
    expect(parseCustomQuestions('')).toEqual([])
    expect(parseCustomQuestions(undefined as unknown as string)).toEqual([])
  })
})