/**
 * 追问解析单测。
 *
 * 真实故障形状：模型返回带 markdown 的散文、追问写成两道题、
 * category 缺失。这里钉住「能用才留」，防止半截文本进题库。
 */
import { describe, expect, it } from 'vitest'
import { normalizeMockFollowup } from '../src/shared/mockFollowup'

describe('normalizeMockFollowup', () => {
  it('标准 JSON 原样通过', () => {
    expect(normalizeMockFollowup({ question: '你刚说的 QPS 提升，具体压测口径是什么？', category: '技术' })).toEqual({
      question: '你刚说的 QPS 提升，具体压测口径是什么？',
      category: '技术'
    })
  })

  it('缺 category 回退到「追问」', () => {
    expect(normalizeMockFollowup({ question: '这个方案的成本你算过吗？' })?.category).toBe('追问')
  })

  it('换行压成空格', () => {
    expect(normalizeMockFollowup({ question: '第一行\n第二行' })?.question).toBe('第一行 第二行')
  })

  it('过短判死', () => {
    expect(normalizeMockFollowup({ question: '嗯？' })).toBeNull()
  })

  it('过长判死', () => {
    expect(normalizeMockFollowup({ question: '啊'.repeat(121) })).toBeNull()
  })

  it('非对象 / 缺 question 判死', () => {
    for (const bad of [null, 'text', 42, [], {}]) {
      expect(normalizeMockFollowup(bad)).toBeNull()
    }
  })

  it('category 截到 8 字', () => {
    expect(normalizeMockFollowup({ question: '这个指标怎么算的？', category: '一二三四五六七八九十' })?.category).toBe(
      '一二三四五六七八'
    )
  })
})