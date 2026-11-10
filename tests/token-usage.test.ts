import { describe, expect, it } from 'vitest'
import {
  formatTokenUsageLine,
  parseAnthropicUsage,
  parseGeminiUsage,
  parseOpenAIUsage
} from '../src/shared/tokenUsage'

/**
 * 跨 provider 的 token 用量归一化。
 *
 * 这一组断言的核心不是「字段能读出来」，而是**三家对 input 的口径必须一致**。
 * 最容易错的是 Anthropic：它的 `input_tokens` 只统计未命中缓存的部分，
 * 直接拿来当输入规模，开着 prompt caching 时会低估到几乎为零。
 */

describe('OpenAI 兼容（deepseek / openai / ollama / volcano）', () => {
  it('DeepSeek 形态：prompt_cache_hit_tokens 直接给命中量', () => {
    const usage = parseOpenAIUsage({
      prompt_tokens: 4000,
      completion_tokens: 320,
      prompt_cache_hit_tokens: 3500,
      prompt_cache_miss_tokens: 500
    })
    expect(usage).toEqual({ input: 4000, output: 320, cached: 3500 })
  })

  it('OpenAI 形态：cached_tokens 藏在 prompt_tokens_details 里', () => {
    const usage = parseOpenAIUsage({
      prompt_tokens: 2000,
      completion_tokens: 150,
      prompt_tokens_details: { cached_tokens: 1500 }
    })
    expect(usage).toEqual({ input: 2000, output: 150, cached: 1500 })
  })

  it('两个字段同时存在时以 prompt_cache_hit_tokens 为准', () => {
    // DeepSeek 会同时给这两个，值通常相同；不同时以自家字段为准
    const usage = parseOpenAIUsage({
      prompt_tokens: 1000,
      prompt_cache_hit_tokens: 800,
      prompt_tokens_details: { cached_tokens: 100 }
    })
    expect(usage?.cached).toBe(800)
  })

  it('没有 prompt_tokens 时返回 null，不生成 in=0 的噪声行', () => {
    expect(parseOpenAIUsage({ completion_tokens: 100 })).toBeNull()
    expect(parseOpenAIUsage(null)).toBeNull()
    expect(parseOpenAIUsage('not an object')).toBeNull()
  })

  it('completion_tokens 缺失只当作 0，不影响输入侧统计', () => {
    const usage = parseOpenAIUsage({ prompt_tokens: 500 })
    expect(usage).toEqual({ input: 500, output: 0, cached: 0 })
  })
})

describe('Anthropic（Claude）', () => {
  it('input_tokens 不含缓存，必须加上 cache_read 与 cache_creation', () => {
    /**
     * 真实形态：6000 token 的长前缀全部命中缓存时，
     * `input_tokens` 可能只剩几十——只读这个字段会以为请求很便宜。
     */
    const usage = parseAnthropicUsage({
      input_tokens: 42,
      output_tokens: 380,
      cache_read_input_tokens: 5800,
      cache_creation_input_tokens: 0
    })
    expect(usage).toEqual({ input: 5842, output: 380, cached: 5800 })
  })

  it('首次请求（写缓存）也计入输入规模', () => {
    const usage = parseAnthropicUsage({
      input_tokens: 120,
      output_tokens: 300,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 5880
    })
    // 写缓存的那部分确实是这一轮付过费的输入，不能漏
    expect(usage).toEqual({ input: 6000, output: 300, cached: 0 })
  })

  it('缓存部分不计入 cached（cached 只表示"读命中"）', () => {
    // cache_creation 是「写」不是「命中」，算进 cached 会让命中率虚高
    const usage = parseAnthropicUsage({
      input_tokens: 100,
      output_tokens: 10,
      cache_creation_input_tokens: 900
    })
    expect(usage?.input).toBe(1000)
    expect(usage?.cached).toBe(0)
  })

  it('全零返回 null', () => {
    expect(parseAnthropicUsage({ input_tokens: 0, output_tokens: 0 })).toBeNull()
    expect(parseAnthropicUsage({})).toBeNull()
  })
})

describe('Gemini', () => {
  it('usageMetadata 形态', () => {
    const usage = parseGeminiUsage({
      promptTokenCount: 3200,
      candidatesTokenCount: 280,
      totalTokenCount: 3480,
      cachedContentTokenCount: 3000
    })
    expect(usage).toEqual({ input: 3200, output: 280, cached: 3000 })
  })

  it('没有缓存字段时 cached 为 0', () => {
    const usage = parseGeminiUsage({ promptTokenCount: 800, candidatesTokenCount: 90 })
    expect(usage).toEqual({ input: 800, output: 90, cached: 0 })
  })

  it('空对象返回 null', () => {
    expect(parseGeminiUsage({})).toBeNull()
  })
})

describe('归一化口径一致', () => {
  it('同一个 6000 token 前缀，三家算出的 input 相同', () => {
    /**
     * 这条是整组测试的目的：不管用户换到哪家，`input` 的含义都必须是
     * 「这一轮提示词一共多少 token」。做不到的话，费用面板和历史对比全部失真。
     */
    const openai = parseOpenAIUsage({
      prompt_tokens: 6000,
      completion_tokens: 300,
      prompt_cache_hit_tokens: 5800
    })
    const anthropic = parseAnthropicUsage({
      input_tokens: 200,
      output_tokens: 300,
      cache_read_input_tokens: 5800
    })
    const gemini = parseGeminiUsage({
      promptTokenCount: 6000,
      candidatesTokenCount: 300,
      cachedContentTokenCount: 5800
    })

    expect(openai?.input).toBe(6000)
    expect(anthropic?.input).toBe(6000)
    expect(gemini?.input).toBe(6000)

    // 输出侧三家字段名不同，归一化后也应一致
    expect(openai?.output).toBe(300)
    expect(anthropic?.output).toBe(300)
    expect(gemini?.output).toBe(300)

    // 缓存命中量同样对齐
    expect(openai?.cached).toBe(5800)
    expect(anthropic?.cached).toBe(5800)
    expect(gemini?.cached).toBe(5800)
  })

  it('cached 不会超过 input（provider 偶发错值时夹住）', () => {
    const usage = parseOpenAIUsage({
      prompt_tokens: 100,
      prompt_cache_hit_tokens: 999
    })
    expect(usage?.cached).toBe(100)
    expect(usage?.cached).toBeLessThanOrEqual(usage!.input)
  })

  it('负数与 NaN 一律归零，不产生负的用量', () => {
    const usage = parseOpenAIUsage({
      prompt_tokens: 500,
      completion_tokens: -20,
      prompt_cache_hit_tokens: Number.NaN
    })
    expect(usage).toEqual({ input: 500, output: 0, cached: 0 })
  })
})

describe('用量日志行', () => {
  it('格式固定，便于 grep', () => {
    const line = formatTokenUsageLine({ input: 4000, output: 320, cached: 3500 }, 'design')
    expect(line).toBe('[Token] in=4000 cached=3500 (87.5%) out=320 label=design')
  })

  it('无缓存时命中率为 0.0%，不省略字段', () => {
    // 字段固定才不会让日志解析脚本漏读
    const line = formatTokenUsageLine({ input: 800, output: 90, cached: 0 }, 'gemini')
    expect(line).toBe('[Token] in=800 cached=0 (0.0%) out=90 label=gemini')
  })

  it('与旧 [KV-Cache] 行是不同前缀，不会互相覆盖', () => {
    const line = formatTokenUsageLine({ input: 1000, output: 200, cached: 850 }, 'design')
    expect(line.startsWith('[Token]')).toBe(true)
    expect(line.includes('[KV-Cache]')).toBe(false)
  })
})
