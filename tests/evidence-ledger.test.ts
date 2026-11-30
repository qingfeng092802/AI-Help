import { IS_A } from './helpers/prompt-version'
import { describe, expect, it } from 'vitest'
import {
  createEvidenceLedger,
  EvidenceLedger,
  extractEvidenceAnchors,
  formatEvidenceDirective
} from '../src/shared/evidenceLedger'
import { buildSystemPrompt } from '../src/main/ai/prompts'

/**
 * 任务 3 验收：会话级证据去重账本 + 去 AI 化提示词门禁。
 *
 * 事故原样：单场 2 分钟面试里「210 条 Vitest」被复述 3 次，
 * 「精确 selector 订阅」「256 帧环形缓冲 + Last-Event-ID」连续四题逐字重复。
 */

const ANSWER_1 = '我独立交付了 AgentDeck 和 Trinity 两个控制台，前端写了 210 条 Vitest 测试。'
const ANSWER_2 = '弱网下会丢帧，我自研了有界环形缓冲区，上限 256 帧，前端带 Last-Event-ID 回来补发增量。'
const ANSWER_3 = '状态这块我用精确 selector 订阅局部切片，避免整棵树重渲染。'

describe('锚点抽取', () => {
  it('抽出数字锚点、技术锚点与项目名', () => {
    const anchors = extractEvidenceAnchors(ANSWER_1)
    const labels = anchors.map((anchor) => anchor.label)
    expect(labels).toContain('210 条')
    expect(labels).toContain('Vitest')
    expect(labels).toContain('AgentDeck')
  })

  it('太小的结构数字不当论据', () => {
    const labels = extractEvidenceAnchors('我分三层讲，第一层是页面还原。').map((a) => a.label)
    expect(labels).not.toContain('3 层')
  })

  it('百分比与小数一律保留', () => {
    const labels = extractEvidenceAnchors('把 nDCG@5 从 0.9586 提到 0.9952，覆盖率从 8% 到 100%。').map(
      (a) => a.label
    )
    expect(labels).toContain('0.9586')
    expect(labels).toContain('8 %')
    expect(labels).toContain('100 %')
  })

  it('同一段文本抽两次结果完全一致（幂等）', () => {
    expect(extractEvidenceAnchors(ANSWER_2)).toEqual(extractEvidenceAnchors(ANSWER_2))
  })
})

describe('账本记账', () => {
  it('连续回答多题后能记录已用锚点并累计次数', () => {
    const ledger = new EvidenceLedger()
    ledger.record(ANSWER_1)
    ledger.record(ANSWER_2)
    ledger.record(ANSWER_3)
    // 第四题又复读 210 条
    ledger.record('补充一点，那 210 条 Vitest 里有一半是门禁用例。')

    expect(ledger.has('metric:210条')).toBe(true)
    expect(ledger.has('tech:last-event-id')).toBe(true)
    expect(ledger.has('tech:precise-selector')).toBe(true)

    const repeated = ledger.repeated.map((item) => item.label)
    expect(repeated).toContain('210 条')
    expect(repeated).toContain('Vitest')
  })

  it('从本场 turn 重建账本，顺序按时间正序', () => {
    const ledger = createEvidenceLedger([
      { answer: ANSWER_3, createdAt: 3 },
      { answer: ANSWER_1, createdAt: 1 },
      { answer: ANSWER_1, createdAt: 2 }
    ])
    expect(ledger.size).toBeGreaterThan(3)
    expect(ledger.repeated.length).toBeGreaterThan(0)
  })

  it('锚点不足 3 个时不生成抑制指令', () => {
    const ledger = new EvidenceLedger()
    ledger.record('我用 React 做了个页面。')
    expect(ledger.directive()).toBe('')
  })
})

describe('抑制指令', () => {
  it('包含 already_mentioned_in_this_session 列表与换维度要求', () => {
    const ledger = createEvidenceLedger([{ answer: ANSWER_1 }, { answer: ANSWER_2 }, { answer: ANSWER_3 }])
    const directive = ledger.directive()
    expect(directive).toContain('already_mentioned_in_this_session:')
    expect(directive).toContain('210 条')
    expect(directive).toContain('Last-Event-ID 断线续传')
    expect(directive).toContain('组件拆分')
  })

  it('最多列 20 条，避免指令本身变成噪音', () => {
    const many = Array.from({ length: 40 }, (_, index) => `${100 + index} 条`)
    const directive = formatEvidenceDirective(many)
    const listLine = directive
      .split('\n')
      .find((line) => line.startsWith('already_mentioned_in_this_session:')) ?? ''
    expect(listLine.split('、').length).toBe(20)
  })

  it('14 个锚点时不会被截到只剩 12 个', () => {
    // 真机事故：第 10 题时账本已有 14 个锚点，按 12 截断把 Last-Event-ID 挤掉，
    // 模型又复读了一次
    const labels = Array.from({ length: 14 }, (_, index) => `锚点${index + 1}`)
    const directive = formatEvidenceDirective(labels)
    expect(directive).toContain('锚点14')
  })
})

describe.skipIf(!IS_A)('提示词门禁', () => {
  const prompt = buildSystemPrompt({
    context: '目标岗位：前端工程师',
    knowledgeBases: [],
    activeIDs: [],
    alreadyMentioned: ['210 条', 'Vitest', 'Last-Event-ID 断线续传']
  })

  it('严禁解释 ASR 转写错误（元话术）', () => {
    expect(prompt).toContain('ASR ERROR HANDLING')
    expect(prompt).toContain('NEVER comment on the transcription')
    // 旧的「我按……理解」示范句必须已经删掉，它正是模型学舌的来源
    expect(prompt).not.toContain('我按温度约束这块来理解')
  })

  it('注入口语自然度约束（字数区间 + 指标密度）', () => {
    expect(prompt).toContain('ORAL NATURALNESS')
    // v2.0.23：默认口播区间随新字数上限抬到 200–260
    expect(prompt).toContain('200–260')
    expect(prompt).toContain('At most two precise metrics')
  })

  it('已用锚点被写进系统提示词', () => {
    expect(prompt).toContain('already_mentioned_in_this_session: 210 条、Vitest、Last-Event-ID 断线续传')
  })

  it('没有已用锚点时不出现该段', () => {
    const clean = buildSystemPrompt({ context: '', knowledgeBases: [], activeIDs: [] })
    expect(clean).not.toContain('ALREADY MENTIONED IN THIS SESSION')
  })
})
