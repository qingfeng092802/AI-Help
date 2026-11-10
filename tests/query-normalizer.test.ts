import { describe, expect, it } from 'vitest'
import {
  extendHotwordRules,
  fixAsrHotwords,
  normalizeEntryLabel,
  normalizeInterviewQuery,
  resetHotwordRules,
  skeleton
} from '../src/shared/queryNormalizer'

/**
 * 任务 1 验收：输入层归一化。
 *
 * 核心断言是「两条只差助词/礼貌语的问法，归一化后必须**完全相等**」——
 * 不是相似、不是命中同一阈值档，而是字符串级相等。只有相等，
 * 后面的检索才不会因为多一个字就掉出阈值。
 */
describe('ASR 同音错词静默纠错', () => {
  it('全单 / 全站 / 拳战 都纠正为全栈', () => {
    expect(fixAsrHotwords('你对全单有哪些了解？').text).toBe('你对全栈有哪些了解？')
    expect(fixAsrHotwords('全站开发').text).toBe('全栈开发')
    expect(fixAsrHotwords('拳战工程师').text).toBe('全栈工程师')
  })

  it('英文技术名词的中文空耳一并纠正', () => {
    expect(fixAsrHotwords('瑞克特和维特的区别').text).toBe('React和Vite的区别')
    expect(fixAsrHotwords('兰格拉夫怎么编排').text).toBe('LangGraph怎么编排')
    expect(fixAsrHotwords('ファストAPI 的异步').text).toBe('FastAPI 的异步')
  })

  it('记录命中明细，供诊断日志使用', () => {
    const result = fixAsrHotwords('你对全单和瑞艾克特了解多少')
    expect(result.hits.map((hit) => `${hit.from}->${hit.to}`)).toEqual([
      '瑞艾克特->React',
      '全单->全栈'
    ])
  })

  it('不误伤含拉丁字母的既有单词', () => {
    // 边界规则：含拉丁字符的错词才做邻接检查
    expect(fixAsrHotwords('viterbi 算法').text).toBe('viterbi 算法')
  })

  it('自定义词表可扩展且幂等', () => {
    extendHotwordRules([{ from: '泰尔温德', to: 'Tailwind' }])
    expect(fixAsrHotwords('用泰尔温德写样式').text).toBe('用Tailwind写样式')
    extendHotwordRules([{ from: '泰尔温德', to: 'Tailwind' }])
    expect(fixAsrHotwords('用泰尔温德写样式').text).toBe('用Tailwind写样式')
    resetHotwordRules()
    expect(fixAsrHotwords('用泰尔温德写样式').text).toBe('用泰尔温德写样式')
  })
})

describe('口语前缀与助词坍缩', () => {
  it('「请介绍下你自己」与「请介绍一下你自己」归一化后完全等价', () => {
    const a = normalizeInterviewQuery('你好，请介绍下你自己。')
    const b = normalizeInterviewQuery('面试官您好，请介绍一下你自己')
    expect(a.normalized).toBe('介绍你自己')
    expect(b.normalized).toBe('介绍你自己')
    expect(a.normalized).toBe(b.normalized)
  })

  it('多层礼貌语叠在一起也能剥干净', () => {
    const result = normalizeInterviewQuery('面试官您好，那个，我想问一下，麻烦您讲一下你的项目')
    expect(result.normalized).toBe('介绍你的项目')
    expect(result.strippedLead).toContain('面试官')
    expect(result.strippedLead).toContain('麻烦您')
  })

  it('提示词文本保留口语动词，不把「讲讲」改成「介绍」', () => {
    const result = normalizeInterviewQuery('你好，请讲讲你的项目')
    expect(result.normalized).toBe('介绍你的项目')
    expect(result.promptText).toBe('讲讲你的项目')
  })

  it('整句只有问候时退回原文，不产出空问题', () => {
    const result = normalizeInterviewQuery('你好')
    expect(result.normalized.length).toBeGreaterThan(0)
    expect(result.promptText).toBe('你好')
  })

  it('归一化幂等', () => {
    const once = normalizeInterviewQuery('你好，请介绍一下你自己。').normalized
    const twice = normalizeInterviewQuery(once).normalized
    expect(twice).toBe(once)
  })

  it('标题侧与提问侧用同一把尺子', () => {
    expect(normalizeEntryLabel('自我介绍？')).toBe('自我介绍')
    expect(skeleton('介绍你自己')).toBe('介绍你自己')
    expect(skeleton('介绍下你自己')).toBe('介绍下你自己')
  })
})
