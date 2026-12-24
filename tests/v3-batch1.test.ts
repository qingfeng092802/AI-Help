import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, expect, it } from 'vitest'
import {
  buildHrPreparedQAs,
  formatHrContextBlock,
  mergeHrContextIntoDraft,
  normalizeHrHardFacts
} from '../src/shared/hrCard'
import { buildPriorRoundsMemory, PRIOR_MEMORY_MAX_CHARS } from '../src/shared/priorMemory'
import { parseAndCheckQaDuplicates } from '../src/shared/qaImport'
import {
  searchStarStories,
  storiesToVirtualKnowledgeBase,
  storyToKnowledgeEntry
} from '../src/shared/storyBank'
import type { InterviewSession, KnowledgeBase, StarStory } from '../src/shared/types'
import {
  createGoal,
  deleteGoal,
  deleteStarStory,
  loadGoals,
  loadHrCard,
  loadStarStories,
  saveHrCard,
  updateGoal,
  upsertStarStory
} from '../src/main/store/v3Stores'

describe('V3 Batch 1: 备战闭环与不瞎编地基', () => {
  it('B1-1: HR 硬信息卡双通道生成 6 条标准 Q&A 并幂等写入 draft.context', () => {
    const facts = normalizeHrHardFacts({
      expectedSalaryRange: '30K-36K * 15',
      salaryFloorNote: '不低于 28K * 15',
      earliestStartDate: 'Offer 后 2 周内到岗',
      leavingReason: '寻求更核心的 AI Agent 工程化落地场景',
      otherOffersStatus: '已有 1 家终面推进中',
      cityPreference: '上海/杭州优先'
    })
    const qas = buildHrPreparedQAs(facts)
    expect(qas).toHaveLength(6)
    expect(qas[0].content).toContain('30K-36K * 15')

    const block = formatHrContextBlock(facts)
    expect(block).toContain('【HR 硬信息卡')
    const mergedOnce = mergeHrContextIntoDraft('候选人背景：5 年后端开发', facts)
    const mergedTwice = mergeHrContextIntoDraft(mergedOnce, {
      ...facts,
      expectedSalaryRange: '32K-38K * 15'
    })
    expect(mergedTwice.match(/【HR 硬信息卡/g)?.length).toBe(1)
    expect(mergedTwice).toContain('32K-38K * 15')
    expect(mergedTwice).not.toContain('30K-36K * 15')
  })

  it('B1-2: STAR 故事库可转为虚拟知识库并支持标签与关键词召回', () => {
    const stories: StarStory[] = [
      {
        id: 's1',
        title: '高并发订单雪崩治理',
        tags: ['性能治理', '线上故障'],
        situation: '大促峰值 Redis 击穿导致下单接口超时',
        task: '2 小时内止损并完成长期架构改造',
        action: '引入本地二级缓存与分布式互斥锁',
        result: 'P99 从 1200ms 降至 45ms，峰值 QPS 提升 3 倍',
        updatedAt: 1000
      },
      {
        id: 's2',
        title: '跨团队接口规范统一',
        tags: ['跨团队冲突', '项目管理'],
        situation: '三个业务线接口协议不兼容',
        task: '推动统一 OpenAPI 规范',
        action: '建立自动化契约测试门禁',
        result: '联调返工率下降 60%',
        updatedAt: 2000
      }
    ]
    const entry = storyToKnowledgeEntry(stories[0])
    expect(entry.title).toContain('高并发订单雪崩治理')
    expect(entry.content).toContain('P99 从 1200ms 降至 45ms')

    const virtualKb = storiesToVirtualKnowledgeBase(stories)
    expect(virtualKb?.entries).toHaveLength(2)

    const hits = searchStarStories(stories, '线上故障 性能治理')
    expect(hits[0]?.story.id).toBe('s1')
  })

  it('B1-3: 跨轮面试记忆仅从同 Goal 前序轮次提取并严格限长在 1500 字内', () => {
    const prior: InterviewSession = {
      id: 'round-1',
      title: '字节一面',
      role: '后端开发',
      company: '字节跳动',
      goalId: 'goal-bytedance',
      roundLabel: '一面',
      context: '',
      activeKBIds: [],
      kind: 'formal',
      overallScore: 0,
      summaryFeedback: '',
      strengthsText: '',
      improvementsText: '回答 Redis 持久化细节时不够精炼',
      startedAt: 1000,
      updatedAt: 1000,
      turns: [
        {
          id: 't1',
          question: '你的期望薪资是多少？',
          answer: 'AI 建议稿',
          actualSpokenAnswer: '我期望 32K*15',
          category: 'hr',
          feedback: '',
          suggestedAnswer: '',
          score: 0,
          speakerLabel: 'interviewer',
          createdAt: 1010
        }
      ]
    }
    const current: InterviewSession = {
      ...prior,
      id: 'round-2',
      title: '字节二面',
      roundLabel: '二面',
      startedAt: 2000,
      updatedAt: 2000,
      turns: []
    }
    const block = buildPriorRoundsMemory([prior, current], current, 2)
    expect(block).toContain('<prior_rounds_memory>')
    expect(block).toContain('</prior_rounds_memory>')
    expect(block).toContain('我期望 32K*15')
    expect(block).toContain('Redis 持久化')
    expect(block.length).toBeLessThanOrEqual(PRIOR_MEMORY_MAX_CHARS + 120)
  })

  it('B1-4: 面经一键拆题与相似题 BM25 查重标黄', () => {
    const kbs: KnowledgeBase[] = [
      {
        id: 'kb1',
        name: '后端高频题',
        desc: '',
        createdAt: 1,
        updatedAt: 1,
        entries: [
          {
            id: 'e1',
            title: 'Redis 缓存雪崩怎么处理？',
            content: '随机过期时间 + 多级缓存',
            source: 'manual',
            isEnabled: true,
            createdAt: 1,
            updatedAt: 1
          }
        ]
      }
    ]
    const raw =
      'Q: Redis 缓存雪崩怎么处理？\nA: 随机抖动 + 熔断降级\n\nQ: MySQL MVCC 底层原理是什么？\nA: ReadView + UndoLog 版本链'
    const candidates = parseAndCheckQaDuplicates(raw, kbs, 'kb1')
    expect(candidates).toHaveLength(2)
    expect(candidates[0].duplicateMatch).not.toBeNull()
    expect(candidates[0].duplicateMatch?.entryId).toBe('e1')
    expect(candidates[1].duplicateMatch).toBeNull()
  })

  it('v3Stores 本地 JSON 持久化读写完整', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-help-v3-'))
    try {
      const savedHr = saveHrCard(tmpDir, { expectedSalaryRange: '35K*16' })
      expect(loadHrCard(tmpDir).expectedSalaryRange).toBe('35K*16')
      expect(savedHr.updatedAt).toBeGreaterThan(0)

      const s = upsertStarStory(tmpDir, { title: '网关限流改造', tags: ['高并发'], result: 'SLA 99.99%' })
      expect(loadStarStories(tmpDir)).toHaveLength(1)
      expect(deleteStarStory(tmpDir, s.id)).toBe(true)
      expect(loadStarStories(tmpDir)).toHaveLength(0)

      const g = createGoal(tmpDir, { company: '腾讯', role: 'AI Agent 工程师', inheritRounds: 2 })
      expect(loadGoals(tmpDir)).toHaveLength(1)
      expect(updateGoal(tmpDir, g.id, { inheritRounds: 3 })?.inheritRounds).toBe(3)
      expect(deleteGoal(tmpDir, g.id)).toBe(true)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
