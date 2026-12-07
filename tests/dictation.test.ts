import { describe, expect, it } from 'vitest'
import {
  MAX_DICTATION_CHARS,
  appendDictation,
  hasDictationContent
} from '../src/shared/dictation'

/**
 * 语音口述拼接。
 *
 * 这几个用例全部来自真实录音会出现的形态：中文断句、英文术语混排、
 * ASR 把同一句吐两遍、一场面试说到把草稿撑爆。
 */
describe('appendDictation', () => {
  it('空草稿直接就是新句子', () => {
    expect(appendDictation('', '我负责后端的接口')).toBe('我负责后端的接口')
  })

  it('中文句子之间不插空格', () => {
    expect(appendDictation('我负责后端', '主要是订单服务')).toBe(
      '我负责后端主要是订单服务'
    )
  })

  it('英文单词之间补一个空格', () => {
    expect(appendDictation('我们用了', 'Redis')).toBe('我们用了 Redis')
    expect(appendDictation('我们用了 Redis', 'cluster')).toBe('我们用了 Redis cluster')
  })

  it('中英边界一定隔开', () => {
    // 中文后面接英文单词：不隔开就粘成一个词
    expect(appendDictation('用的是', 'Redis')).toBe('用的是 Redis')
    // 英文后面接中文：同理
    expect(appendDictation('我用', 'Redis 做的')).toBe('我用 Redis 做的')
    // 两侧都是字母数字：补
    expect(appendDictation('Redis', 'cluster')).toBe('Redis cluster')
  })

  it('空白输入不改变草稿', () => {
    expect(appendDictation('已有内容', '   ')).toBe('已有内容')
    expect(appendDictation('', '  ')).toBe('')
  })

  it('断句抖动：同一句重复出现时不再追加', () => {
    const first = appendDictation('我负责订单服务', '我负责订单服务')
    expect(first).toBe('我负责订单服务')
  })

  it('超长草稿保留最近说的部分', () => {
    const long = 'a'.repeat(MAX_DICTATION_CHARS)
    const next = appendDictation(long, 'b')
    expect(next.length).toBeLessThanOrEqual(MAX_DICTATION_CHARS)
    expect(next.endsWith('b')).toBe(true)
  })

  it('首次追加也受长度上限约束', () => {
    const huge = 'x'.repeat(MAX_DICTATION_CHARS + 500)
    expect(appendDictation('', huge).length).toBe(MAX_DICTATION_CHARS)
  })
})

describe('hasDictationContent', () => {
  it('8 个字以上才算有内容（空格不算字）', () => {
    expect(hasDictationContent('我负责')).toBe(false)
    // 7 个字不够，但空格不计入字符数，8 个字够了
    expect(hasDictationContent('我 负 责 订 单 服 务 的')).toBe(true)
    expect(hasDictationContent('')).toBe(false)
  })
})