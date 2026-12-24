import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, expect, it } from 'vitest'
import {
  computeDimensionTrends,
  extractLowScoreDrillQuestions,
  selectWeightedCustomQuestions,
  type CustomMockQuestion
} from '../src/shared/mockAnalytics'
import { analyzeSpeechMetrics } from '../src/shared/speechMetrics'
import type { InterviewSession } from '../src/shared/types'
import {
  loadCustomQuestions,
  restoreCustomQuestion,
  softDeleteCustomQuestion,
  upsertCustomQuestion
} from '../src/main/store/v3Stores'

describe('V3 Batch 3: 练题量化闭环与口语体检', () => {
  it('B3-1: 自定义题库加权抽题按 未练过 > 低分(<15) > 其余 排序并跳过软删除', () => {
    const questions: CustomMockQuestion[] = [
      {
        id: 'q-high',
        question: '高分题',
        tags: ['基础'],
        bestScore: 22,
        lastScore: 22,
        lastAskedAt: 1000,
        deletedAt: null,
        createdAt: 1,
        updatedAt: 1
      },
      {
        id: 'q-low',
        question: '低分题',
        tags: ['并发'],
        bestScore: 12,
        lastScore: 12,
        lastAskedAt: 2000,
        deletedAt: null,
        createdAt: 1,
        updatedAt: 1
      },
      {
        id: 'q-unseen',
        question: '未练过的新题',
        tags: ['架构'],
        bestScore: null,
        lastScore: null,
        lastAskedAt: null,
        deletedAt: null,
        createdAt: 1,
        updatedAt: 1
      },
      {
        id: 'q-deleted',
        question: '已删除题',
        tags: [],
        bestScore: null,
        lastScore: null,
        lastAskedAt: null,
        deletedAt: 5000,
        createdAt: 1,
        updatedAt: 1
      }
    ]
    const picked = selectWeightedCustomQuestions(questions, 3)
    expect(picked.map((q) => q.id)).toEqual(['q-unseen', 'q-low', 'q-high'])
  })

  it('B3-1: 自定义题库持久化支持软删除回收站与恢复', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-help-b3-'))
    try {
      const q = upsertCustomQuestion(tmpDir, {
        question: '讲讲分布式事务 TCC 怎么防悬挂？',
        tags: ['分布式', '事务'],
        lastScore: 14
      })
      expect(loadCustomQuestions(tmpDir)).toHaveLength(1)
      expect(softDeleteCustomQuestion(tmpDir, q.id)).toBe(true)
      expect(loadCustomQuestions(tmpDir)[0].deletedAt).not.toBeNull()
      expect(restoreCustomQuestion(tmpDir, q.id)).toBe(true)
      expect(loadCustomQuestions(tmpDir)[0].deletedAt).toBeNull()
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('B3-2: 跨场四维涨跌对比与低分题(<75%)一键加练筛选', () => {
    const prevSession: InterviewSession = {
      id: 'm1',
      title: '模拟1',
      role: '后端',
      context: '',
      activeKBIds: [],
      kind: 'mock',
      overallScore: 16,
      summaryFeedback: '',
      strengthsText: '',
      improvementsText: '',
      startedAt: 1000,
      updatedAt: 1000,
      turns: [
        {
          id: 't1',
          question: 'Q1',
          answer: 'A1',
          category: 'technical',
          feedback: '',
          suggestedAnswer: '',
          score: 16,
          dimensions: { accuracy: 4, depth: 4, structure: 4, evidence: 4 },
          speakerLabel: 'interviewer',
          createdAt: 1010
        }
      ]
    }
    const currSession: InterviewSession = {
      ...prevSession,
      id: 'm2',
      startedAt: 2000,
      turns: [
        {
          id: 't2',
          question: '低分题：Redis 脑裂',
          answer: '答得不好',
          category: 'technical',
          feedback: '',
          suggestedAnswer: '',
          score: 14,
          previousScore: 11,
          dimensions: { accuracy: 5, depth: 4, structure: 3, evidence: 5 },
          speakerLabel: 'interviewer',
          createdAt: 2010
        },
        {
          id: 't3',
          question: '高分题：TCP 三次握手',
          answer: '答得很好',
          category: 'technical',
          feedback: '',
          suggestedAnswer: '',
          score: 22,
          dimensions: { accuracy: 5, depth: 6, structure: 5, evidence: 5 },
          speakerLabel: 'interviewer',
          createdAt: 2020
        }
      ]
    }
    const trends = computeDimensionTrends(currSession, [prevSession, currSession])
    const acc = trends.find((t) => t.key === 'accuracy')
    expect(acc?.currentAvg).toBe(5)
    expect(acc?.recentAvg).toBe(4)
    expect(acc?.delta).toBe(1)

    const drill = extractLowScoreDrillQuestions(currSession)
    expect(drill).toHaveLength(1)
    expect(drill[0].id).toBe('t2')
  })

  it('B3-3: 纯本地口语表达体检准确识别填充词、超时/超长与句首重复', () => {
    const text =
      '然后我觉得这个项目就是嗯主要解决了并发问题。然后那个我们在 Redis 里加了锁。然后就是系统吞吐量提升了三倍。'
    const result = analyzeSpeechMetrics({
      text,
      durationSec: 105,
      durationEstimated: true
    })
    expect(result.fillerTotal).toBeGreaterThanOrEqual(6)
    expect(result.fillerHealthy).toBe(false)
    expect(result.tooLongByDuration).toBe(true)
    expect(result.repeatedSentenceStarters[0]).toEqual({ starter: '然后', streak: 3 })
    expect(result.tips.length).toBeGreaterThanOrEqual(2)
  })
})
