import { describe, expect, it } from 'vitest'
import { extractCueCard } from '../src/shared/cueCard'
import { ALLOWED_IPC_EVENTS } from '../src/shared/ipcContract'
import { detectProctorProcesses } from '../src/shared/proctorDetector'
import { collectRecentRecapContext, parseRecapThreeLines } from '../src/shared/recap'
import {
  buildClipboardCodePrompt,
  buildScreenshotUserPrompt,
  extractQuestionSummaryFromAnswer
} from '../src/shared/screenshotQueue'
import type { InterviewSession } from '../src/shared/types'

describe('V3 Batch 2: 笔试机考与实战杀手锏', () => {
  it('B2-1: 三档截图模板与题面回填摘要正确替换占位符', () => {
    const solvePrompt = buildScreenshotUserPrompt('solve', 2)
    expect(solvePrompt).toContain('2 张图片')
    expect(solvePrompt).toContain('时间/空间复杂度')

    const debugPrompt = buildScreenshotUserPrompt('debug', 2)
    expect(debugPrompt).toContain('错因一句话')
    expect(debugPrompt).toContain('≤60 字')

    const archPrompt = buildScreenshotUserPrompt('architecture', 1)
    expect(archPrompt).toContain('3 个核心瓶颈')
    expect(archPrompt).toContain('Trade-off')

    const summary = extractQuestionSummaryFromAnswer(
      '### 1. 两数之和哈希表 O(n) 最优解\n核心思路：用 Map 记录补数...',
      '［截图问答］'
    )
    expect(summary).toContain('［截图问答］')
    expect(summary).toContain('两数之和哈希表')
  })

  it('B2-2: 剪贴板代码直传包含 3 组边界用例手工 Dry-run 推演表要求', () => {
    const prompt = buildClipboardCodePrompt('function twoSum(nums, target) {}', 'debug')
    expect(prompt).toContain('3 组边界用例手工 Dry-run 推演表')
    expect(prompt).toContain('空输入')
    expect(prompt).toContain('function twoSum')
  })

  it('B2-3: 提词要点卡提取 3 个核心关键词、量化数字与一句话结论', () => {
    const card = extractCueCard(
      '核心结论是用 Redis 本地二级缓存配合互斥锁抗住峰值流量。改造后 P99 从 1200ms 降到 45ms，峰值 QPS 提升 3倍，Redis 穿透率下降 98%。'
    )
    expect(card.conclusion).toContain('Redis')
    expect(card.metrics.length).toBeGreaterThanOrEqual(2)
    expect(card.keywords.length).toBeGreaterThanOrEqual(1)
    expect(card.keywords.length).toBeLessThanOrEqual(3)
  })

  it('B2-4: 监考软件只读进程扫描精准预警且不误报普通进程', () => {
    const csv = [
      '"chrome.exe","1024","Console","1","120,000 K"',
      '"SafeExamBrowser.exe","4512","Console","1","85,000 K"',
      '"LockDownBrowser.exe","5120","Console","1","64,000 K"',
      '"Code.exe","7788","Console","1","310,000 K"'
    ].join('\n')
    const hits = detectProctorProcesses(csv)
    expect(hits).toHaveLength(2)
    expect(hits.map((h) => h.processName)).toEqual([
      'SafeExamBrowser.exe',
      'LockDownBrowser.exe'
    ])
  })

  it('B2-5: 走神 Recap 收集最近对话并解析结构化 3 行回顾', () => {
    const now = Date.now()
    const session: InterviewSession = {
      id: 's-recap',
      title: '一面',
      role: '后端',
      context: '',
      activeKBIds: [],
      kind: 'formal',
      overallScore: 0,
      summaryFeedback: '',
      strengthsText: '',
      improvementsText: '',
      startedAt: now - 600_000,
      updatedAt: now,
      candidateTranscripts: [{ text: '我刚才讲到了用布隆过滤器拦截非法 key', speaker: 'candidate', at: now - 30_000 }],
      turns: [
        {
          id: 't1',
          question: '高并发场景下怎么防止缓存穿透？',
          answer: '布隆过滤器 + 空值缓存',
          category: 'technical',
          feedback: '',
          suggestedAnswer: '',
          score: 0,
          speakerLabel: 'interviewer',
          createdAt: now - 60_000
        }
      ]
    }
    const ctx = collectRecentRecapContext(session, now)
    expect(ctx).toContain('缓存穿透')
    expect(ctx).toContain('布隆过滤器')

    const parsed = parseRecapThreeLines(
      '他最初问：高并发下如何防止缓存穿透\n你刚才说到：用布隆过滤器拦截非法 key\n还没答的点：空值缓存 TTL 与布隆过滤器误判率权衡'
    )
    expect(parsed.originallyAsked).toContain('缓存穿透')
    expect(parsed.youJustSaid).toContain('布隆过滤器')
    expect(parsed.remainingPoints).toContain('误判率')
  })

  it('ALLOWED_IPC_EVENTS 包含 Batch 2 新增事件通道', () => {
    expect(ALLOWED_IPC_EVENTS.has('overlay:scroll')).toBe(true)
    expect(ALLOWED_IPC_EVENTS.has('overlay:recap')).toBe(true)
    expect(ALLOWED_IPC_EVENTS.has('overlay:model-slot-changed')).toBe(true)
  })
})
