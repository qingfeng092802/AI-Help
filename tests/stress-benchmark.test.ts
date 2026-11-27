import { beforeAll, describe, expect, it } from 'vitest'
import { buildStressCorpus, type StressCorpus } from '../_qa/fixtures/stress-corpus'
import { findKbMatch, getKbCacheStats, resetKbCache, warmKbCache } from '../src/shared/kbMatch'
import { planKbInjection } from '../src/shared/kbRetrieval'
import { buildSystemPrompt, DEFAULT_KB_LIMITS } from '../src/main/ai/prompts'

/**
 * R9：压力与基准。
 *
 * 口径照抄原版（C# `StressAndBenchmarkTests.cs`）：1.6MB 语料里埋 needle，
 * 断言「找得到」与「耗时不超过上限」。差别在于这里把 needle 的落点写成了
 * 可复算清单 —— 每条 needle 是个唯一代号，期望命中的条目就是埋它的那一条。
 *
 * 门槛取实测值的 5～40 倍：这条测试要抓的是「某个改动把它从毫秒级拖成秒级」，
 * 不是抓 CI 机器比开发机慢 20%。实测（本机）：warmKbCache 56ms、
 * findKbMatch 13ms/次、planKbInjection 1.4ms/次（首次 24ms 含建缓存）、
 * buildSystemPrompt 1～5ms。
 */
let corpus: StressCorpus
let activeIds: string[]

beforeAll(() => {
  corpus = buildStressCorpus()
  activeIds = corpus.knowledgeBases.map((kb) => kb.id)
  resetKbCache()
  warmKbCache(corpus.knowledgeBases)
})

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

describe('R9 压力基准：1.6MB 语料', () => {
  it('语料规模达标，且所有条目都真的进了索引', () => {
    expect(corpus.totalChars).toBeGreaterThan(1_500_000)
    expect(corpus.totalEntries).toBe(1600)
    expect(corpus.needles).toHaveLength(20)
    const stats = getKbCacheStats()
    expect(stats.entries).toBe(1600)
    expect(stats.chars).toBe(corpus.totalChars)
  })

  it('needle 全部找得到：用条目标题原句提问，20/20 命中埋点条目', () => {
    const misses: string[] = []
    for (const needle of corpus.needles) {
      const match = findKbMatch(needle.title, corpus.knowledgeBases, activeIds)
      if (match?.entryId !== needle.entryId) misses.push(`${needle.code}→${match?.entryId ?? 'null'}`)
    }
    expect(misses).toEqual([])
  })

  it('带代号的自然问法也捞得回来：检索 top5 覆盖 20/20', () => {
    // 这类问题（「NEBULA-0 的超时阈值是多少？」）会被 findKbMatch 的 0.75
    // 覆盖率门槛挡掉，但检索只看相对排序，所以能进前 5 —— 两条路径的差别是设计使然。
    const misses: string[] = []
    for (const needle of corpus.needles) {
      const plan = planKbInjection({
        knowledgeBases: corpus.knowledgeBases,
        activeIDs: activeIds,
        question: needle.question
      })
      if (plan.placement !== 'tail') misses.push(`${needle.code}: 未进检索路径`)
      else if (!plan.selected.some((item) => item.entryId === needle.entryId)) {
        misses.push(`${needle.code}: 未进 top5`)
      }
    }
    expect(misses).toEqual([])
  })

  it('耗时上限：建索引、单次匹配、单次规划、建提示词都在上限内', () => {
    resetKbCache()
    const t0 = Date.now()
    warmKbCache(corpus.knowledgeBases)
    const buildMs = Date.now() - t0
    expect(buildMs).toBeLessThan(2_000)

    const matchTimes: number[] = []
    for (const needle of corpus.needles) {
      const start = Date.now()
      findKbMatch(needle.title, corpus.knowledgeBases, activeIds)
      matchTimes.push(Date.now() - start)
    }
    expect(median(matchTimes)).toBeLessThan(50)

    // 第一次规划要为 1600 条建分词缓存，单独放宽；之后必须回到毫秒级
    planKbInjection({
      knowledgeBases: corpus.knowledgeBases,
      activeIDs: activeIds,
      question: corpus.needles[0].question
    })
    const planTimes: number[] = []
    for (const needle of corpus.needles) {
      const start = Date.now()
      planKbInjection({
        knowledgeBases: corpus.knowledgeBases,
        activeIDs: activeIds,
        question: needle.question
      })
      planTimes.push(Date.now() - start)
    }
    expect(median(planTimes)).toBeLessThan(50)

    const plan = planKbInjection({
      knowledgeBases: corpus.knowledgeBases,
      activeIDs: activeIds,
      question: corpus.needles[0].question
    })
    const start = Date.now()
    buildSystemPrompt({
      context: '后端开发，8 年经验。',
      knowledgeBases: plan.knowledgeBases,
      activeIDs: plan.activeIDs,
      kbLimits: DEFAULT_KB_LIMITS,
      kbPlacement: plan.placement
    })
    expect(Date.now() - start).toBeLessThan(100)
  })

  it('预算上限：1.6MB 整库也必须被压进 60000 字符，检索后还要明显更小', () => {
    const full = buildSystemPrompt({
      context: '后端开发，8 年经验。',
      knowledgeBases: corpus.knowledgeBases,
      activeIDs: activeIds,
      kbLimits: DEFAULT_KB_LIMITS
    })
    expect(full.length).toBeLessThanOrEqual(60_000)

    const plan = planKbInjection({
      knowledgeBases: corpus.knowledgeBases,
      activeIDs: activeIds,
      question: corpus.needles[0].question
    })
    const retrieved = buildSystemPrompt({
      context: '后端开发，8 年经验。',
      knowledgeBases: plan.knowledgeBases,
      activeIDs: plan.activeIDs,
      kbLimits: DEFAULT_KB_LIMITS,
      kbPlacement: plan.placement
    })
    expect(retrieved.length).toBeLessThan(full.length * 0.6)
  })

  it('确定性：同一问题连问 5 次，选中的条目完全一致', () => {
    const question = corpus.needles[3].question
    const runs = Array.from({ length: 5 }, () =>
      planKbInjection({ knowledgeBases: corpus.knowledgeBases, activeIDs: activeIds, question })
        .selected.map((item) => item.entryId)
        .join(',')
    )
    expect(new Set(runs).size).toBe(1)
  })
})