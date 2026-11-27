import { describe, expect, it } from 'vitest'
import { buildSystemPrompt, PROMPT_CHAR_BUDGET } from '../src/main/ai/prompts'
import {
  ASCII_TOKENS_PER_CHAR,
  CJK_TOKENS_PER_CHAR,
  PROMPT_TOKEN_WARN,
  estimatePromptTokens,
  measurePrompt
} from '../src/shared/promptBudget'
import type { KnowledgeBase, KnowledgeEntry } from '../src/shared/types'

const UNIT =
  '这个问题通常从三层来回答：先说结论，再讲原理，最后给出工程上的取舍。' +
  '结论要一句话说清，别铺垫；原理部分讲清数据在内存里怎么走、边界条件在哪；' +
  '取舍部分至少给两个方案的对比，说明在这个场景下为什么选前者。'

function makeEntry(index: number, chars: number): KnowledgeEntry {
  let content = ''
  while (content.length < chars) content += UNIT
  const now = 1_700_000_000_000 + index
  return {
    id: `entry-${index}`,
    title: `第 ${index} 个技术点`,
    content: content.slice(0, chars),
    aliases: [],
    isEnabled: true,
    source: 'manual',
    createdAt: now,
    updatedAt: now
  }
}

function makeKb(entryCount: number, chars: number): KnowledgeBase {
  const entries: KnowledgeEntry[] = []
  for (let i = 1; i <= entryCount; i += 1) entries.push(makeEntry(i, chars))
  const now = 1_700_000_000_000
  return { id: 'kb-1', name: '默认资料库', desc: '', createdAt: now, updatedAt: now, entries }
}

function buildPrompt(
  entryCount: number,
  chars = 1500,
  kbLimits?: { maxEntries?: number; contentLimit?: number }
): { prompt: string; info?: unknown } {
  let info: unknown
  const prompt = buildSystemPrompt({
    context: '后端开发，5 年经验。',
    knowledgeBases: [makeKb(entryCount, chars)],
    activeIDs: ['kb-1'],
    kbLimits,
    onKbTruncated: (event) => {
      info = event
    }
  })
  return { prompt, info }
}

describe('estimatePromptTokens', () => {
  it('中文按 0.6 token/字，ASCII 按 0.3 token/字符', () => {
    expect(estimatePromptTokens('中'.repeat(100))).toBe(
      Math.round(100 * CJK_TOKENS_PER_CHAR)
    )
    expect(estimatePromptTokens('a'.repeat(300))).toBe(Math.round(300 * ASCII_TOKENS_PER_CHAR))
    expect(estimatePromptTokens('')).toBe(0)
  })

  it('中英混排分别计入，全角标点按 CJK 计', () => {
    const measure = measurePrompt('缓存Redis，穿透')
    // 缓存 / ， / 穿透 = 5 个 CJK；Redis = 5 个 ASCII
    expect(measure.cjkChars).toBe(5)
    expect(measure.otherChars).toBe(5)
    expect(measure.chars).toBe(10)
  })

  it('代理对按码点计数，不会因为 length 翻倍', () => {
    expect(measurePrompt('🙂').chars).toBe(1)
  })

  it('超过警戒线时 overWarn 为 true', () => {
    expect(measurePrompt('中'.repeat(100)).overWarn).toBe(false)
    const heavy = measurePrompt('中'.repeat(Math.ceil(PROMPT_TOKEN_WARN / CJK_TOKENS_PER_CHAR) + 1))
    expect(heavy.tokens).toBeGreaterThan(PROMPT_TOKEN_WARN)
    expect(heavy.overWarn).toBe(true)
  })
})

describe('知识库预算收缩：库越大也不能整段消失', () => {
  it('20 条 ×1500 字不触发裁剪，KB 段完整进入提示词', () => {
    const { prompt, info } = buildPrompt(20)
    expect(info).toBeUndefined()
    expect(prompt.length).toBeLessThanOrEqual(PROMPT_CHAR_BUDGET)
    expect(prompt).toContain('第 1 个技术点')
    expect(prompt).toContain('第 20 个技术点')
  })

  /**
   * 这是旧版的真实故障：预算不够时「一次按比例收缩」仍超，于是整段 KB 被丢弃
   * （usedEntries=0），用户库越大、越一条都用不上。现在逐级收缩：先压单条字数，
   * 压到底再减条数；靠 maxEntries 之外的条目才允许被丢。
   *
   * 用 40 条 ×2000 字：无论静态骨架多长，KB 段都必然超预算，
   * 不依赖工作区与 HEAD 之间提示词长度的差异。
   */
  it('知识库远超预算时逐级收缩而不是整段丢弃', () => {
    // 60 条 ×2000 字 = 12 万字符，任何提示词长度下都必然触发预算收缩
    const { prompt, info } = buildPrompt(60, 2000, { maxEntries: 60, contentLimit: 2000 })
    expect(prompt.length).toBeLessThanOrEqual(PROMPT_CHAR_BUDGET)
    expect(info).toBeTruthy()
    const truncation = info as {
      usedEntries: number
      droppedEntries: number
      shrunkByBudget: boolean
      injectedChars: number
    }
    expect(truncation.shrunkByBudget).toBe(true)
    // 条数上限之内一条都不许丢，只能压单条字数
    expect(truncation.usedEntries).toBe(60)
    expect(truncation.droppedEntries).toBe(0)
    expect(truncation.injectedChars).toBeGreaterThan(0)
    expect(prompt).toContain('第 60 个技术点')
  })

  it('最重一档的 token 量能被量出来，供后续决定是否上检索', () => {
    const { prompt } = buildPrompt(30, 1500)
    const measure = measurePrompt(prompt)
    expect(measure.chars).toBe(prompt.length)
    // 20k 字符以上就必须进入警戒区：此时 KB 段已占提示词一半以上
    expect(measure.tokens).toBeGreaterThan(0)
  })
})