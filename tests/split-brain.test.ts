import { describe, expect, it } from 'vitest'
import {
  AMBIGUOUS_MAX_CHARS,
  calcBigramOverlap,
  isAmbiguousFollowUp,
  isRepeatingAnswer
} from '../src/shared/utterances'
import {
  buildSplitBrainGuardBlock,
  buildSystemPrompt,
  FOLLOW_UP_HANDLING,
  renderHistoryTurn,
  ROLE_AND_FORMAT,
  SPLIT_BRAIN_MIN_SPOKEN,
  SPLIT_BRAIN_OVERLAP_THRESHOLD
} from '../src/main/ai/prompts'
import { collectUsedEvidenceAnchors } from '../src/shared/evidenceLedger'
import type { ConversationTurn, QuestionType } from '../src/shared/types'

/**
 * v2.0.19「双轨状态防分裂 + 模糊追问兜底」的验收测试。
 *
 * 三块，对应三条最容易悄悄写坏的约束：
 *   1. 模糊追问判定 —— 判太宽会把「能实习多久」也当模糊追问，答案被通用结构写废；
 *      判太窄则「为什么喜欢它」拿不到兜底，答案开头全是猜出来的产品名。
 *   2. 圆场分支 —— `ground_truth_override` 必须真的把口述内容带进去，
 *      并且**不能**被一句「嗯，对」触发。
 *   3. 静态前缀字节不变 —— 这是 96.1% KV Cache 命中率的全部来源，
 *      新增的任何注入都不许漏进前 5 段。
 */

function turn(partial: Partial<ConversationTurn>): ConversationTurn {
  return {
    id: 't1',
    question: '介绍一下你的项目',
    answer: '',
    createdAt: 1,
    ...partial
  } as ConversationTurn
}

/* ========================= 1. isAmbiguousFollowUp ========================= */

describe('isAmbiguousFollowUp：能认出「离开上一题就没法答」的追问', () => {
  const ambiguous = [
    '为什么喜欢它？',
    '细节呢',
    '那具体怎么做的',
    '还有吗？',
    '展开说说',
    '这个怎么说',
    '性能怎么样',
    '为什么选这个'
  ]

  for (const text of ambiguous) {
    it(`「${text}」判模糊`, () => {
      expect(isAmbiguousFollowUp(text)).toBe(true)
    })
  }
})

describe('isAmbiguousFollowUp：带明确技术实体的一律不判模糊', () => {
  const explicit = [
    '你们为什么用 LangGraph 而不用 LangChain 的 AgentExecutor？',
    'Redis 的缓存击穿你是怎么处理的？',
    'MADDPG 的训练不稳定性怎么解决',
    '说一下 React 18 的并发渲染',
    '为什么选 PostgreSQL',
    'TypeScript 的类型收窄和断言有什么区别'
  ]

  for (const text of explicit) {
    it(`「${text}」不判模糊`, () => {
      expect(isAmbiguousFollowUp(text)).toBe(false)
    })
  }
})

describe('isAmbiguousFollowUp：长度分段', () => {
  it('超过 ' + AMBIGUOUS_MAX_CHARS + ' 字、自带主语的长追问不判模糊', () => {
    const long =
      '你刚才提到那个项目里你自己负责了调度模块，我想知道你当时是怎么评估不同策略之间的取舍的，最后为什么定了现在这个方案，中间有没有走过弯路'
    expect(long.length).toBeGreaterThan(30)
    expect(isAmbiguousFollowUp(long)).toBe(false)
  })

  it('中短句里出现「这个/刚才/为什么」这类指代 → 仍然算模糊', () => {
    const mid = '这个方案在你们实际的生产环境里跑起来效果怎么样'
    expect(mid.length).toBeGreaterThan(AMBIGUOUS_MAX_CHARS)
    expect(mid.length).toBeLessThanOrEqual(30)
    expect(isAmbiguousFollowUp(mid)).toBe(true)
  })

  it('空串 / 纯标点不判模糊', () => {
    expect(isAmbiguousFollowUp('')).toBe(false)
    expect(isAmbiguousFollowUp('。。。')).toBe(false)
  })

  it('开头的语气词不影响判定（「嗯，为什么喜欢它」仍然算模糊）', () => {
    expect(isAmbiguousFollowUp('嗯，为什么喜欢它')).toBe(true)
  })
})

/* ========================= 2. buildSplitBrainGuardBlock ========================= */

describe('分支 A：ground_truth_override', () => {
  const suggested =
    '我用 Claude Code 做主力工具，配合 MCP 把浏览器和数据库都接进来了，首字延迟从 1.2 秒降到 0.7 秒，降幅 40%。'
  const spoken = '其实我用的是 Codex 那个工具，主要拿它写脚本和改配置。'

  const prev = turn({
    answer: suggested,
    actualSpokenAnswer: spoken,
    truthSource: 'mic_captured'
  })

  it('口述与建议稿不重合时，注入口述原文', () => {
    expect(calcBigramOverlap(spoken, suggested)).toBeLessThan(SPLIT_BRAIN_OVERLAP_THRESHOLD)
    const block = buildSplitBrainGuardBlock({
      previousTurn: prev,
      currentQuestion: '那你觉得它和别的工具比优势在哪？',
      questionType: 'technical'
    })
    expect(block).toContain('ground_truth_override')
    expect(block).toContain(spoken)
    // 建议稿只以「对比」的身份出现，且明确要求不许再提
    expect(block).toContain(suggested.slice(0, 20))
    expect(block).toContain('Never mention the suggested version again')
  })

  it('手动纠偏即使很短也照常触发（用户亲手写的意图不受长度门槛限制）', () => {
    const manual = turn({
      answer: suggested,
      actualSpokenAnswer: 'Codex',
      truthSource: 'manual_override'
    })
    expect('Codex'.length).toBeLessThan(SPLIT_BRAIN_MIN_SPOKEN)
    const block = buildSplitBrainGuardBlock({
      previousTurn: manual,
      currentQuestion: '那它比 Claude Code 强在哪？',
      questionType: 'technical'
    })
    expect(block).toContain('ground_truth_override')
    expect(block).toContain('「Codex」')
  })

  it('自动采到的碎片（「嗯，对」）不许触发，否则整段建议稿被一个语气词作废', () => {
    const fragment = turn({
      answer: suggested,
      actualSpokenAnswer: '嗯，对',
      truthSource: 'mic_captured'
    })
    expect('嗯，对'.length).toBeLessThan(SPLIT_BRAIN_MIN_SPOKEN)
    expect(
      buildSplitBrainGuardBlock({
        previousTurn: fragment,
        currentQuestion: '那你觉得这个方案的瓶颈在哪？',
        questionType: 'technical'
      })
    ).toBe('')
  })

  it('口述基本是老老实实念建议稿时不算分裂（重合度 ≥ 0.25 直接跳过）', () => {
    const read = turn({
      answer: suggested,
      actualSpokenAnswer: suggested,
      truthSource: 'mic_captured'
    })
    expect(calcBigramOverlap(suggested, suggested)).toBeGreaterThanOrEqual(
      SPLIT_BRAIN_OVERLAP_THRESHOLD
    )
    expect(
      buildSplitBrainGuardBlock({
        previousTurn: read,
        currentQuestion: '那你觉得这个方案的瓶颈在哪？',
        questionType: 'technical'
      })
    ).toBe('')
  })
})

describe('分支 B：ambiguous_followup_guard', () => {
  const prev = turn({ answer: '我用 LangGraph 搭了一个多 Agent 的求职助手。' })

  it('没有口述 + 当前是模糊追问 → 注入三点式通用结构', () => {
    const block = buildSplitBrainGuardBlock({
      previousTurn: prev,
      currentQuestion: '为什么喜欢它？',
      questionType: 'general'
    })
    expect(block).toContain('ambiguous_followup_guard')
    expect(block).toContain('主流程克制')
    expect(block).toContain('耗时操作即时反馈')
    expect(block).toContain('异常断网兜底')
    // 绝不能让模型在句首摆一个具体产品名
    expect(block).toContain('Never open a sentence with a single specific product/project name')
  })

  it('追问「合不合理」时换成辩证三点式', () => {
    const block = buildSplitBrainGuardBlock({
      previousTurn: prev,
      currentQuestion: '这样做合理吗',
      questionType: 'design'
    })
    expect(block).toContain('早期验证合理')
    expect(block).toContain('规模化隐患')
    expect(block).toContain('加契约校验兜底')
  })

  it('短预算题型不注入（「能实习多久」「你好」这类题会被三点式写废）', () => {
    for (const type of ['greeting', 'confirm', 'fact', 'duplicate', 'screenshot'] as QuestionType[]) {
      expect(
        buildSplitBrainGuardBlock({
          previousTurn: prev,
          currentQuestion: '为什么喜欢它？',
          questionType: type
        })
      ).toBe('')
    }
  })

  it('当前问题本身带技术名词 → 不是模糊追问，不注入', () => {
    expect(
      buildSplitBrainGuardBlock({
        previousTurn: prev,
        currentQuestion: '你们为什么用 LangGraph？',
        questionType: 'technical'
      })
    ).toBe('')
  })

  it('没有上一轮 / 没有问题 → 空串', () => {
    expect(
      buildSplitBrainGuardBlock({ previousTurn: null, currentQuestion: '为什么喜欢它？' })
    ).toBe('')
    expect(buildSplitBrainGuardBlock({ previousTurn: prev, currentQuestion: '  ' })).toBe('')
  })
})

/* ========================= 3. 静态前缀字节不变 ========================= */

/**
 * 取「前 5 段静态 System Prompt」：从开头到 FOLLOW-UP 段结束。
 *
 * 边界必须用 `FOLLOW_UP_HANDLING` 而不是题型块：历史段排在题型块**之前**，
 * 拿题型块切会把动态内容算进前缀，测出来永远是「前缀不一致」的假警报。
 */
function staticPrefix(prompt: string): string {
  const at = prompt.lastIndexOf(FOLLOW_UP_HANDLING)
  expect(at).toBeGreaterThan(0)
  return prompt.slice(0, at + FOLLOW_UP_HANDLING.length)
}

const CONTEXT =
  '目标岗位：腾讯 Agent 应用开发工程师。\n项目：BossHunter（Python CLI + Chrome 自动化 + AI 评分）。'

function build(
  overrides: {
    questionType?: QuestionType
    recentTurns?: ConversationTurn[]
    presetTip?: { title: string; content: string }
  } = {}
): string {
  return buildSystemPrompt({
    context: CONTEXT,
    knowledgeBases: [],
    activeIDs: [],
    questionType: overrides.questionType ?? 'technical',
    recentTurns: overrides.recentTurns ?? [],
    presetTip: overrides.presetTip
  })
}

describe('新增注入一律不进静态前缀（96.1% KV Cache 的生命线）', () => {
  it('prompt 开头逐字等于 ROLE_AND_FORMAT', () => {
    expect(build().startsWith(ROLE_AND_FORMAT)).toBe(true)
  })

  it('只改动态输入（题型 / 历史 / 内置资料）时，静态前缀字节完全一致', () => {
    const base = staticPrefix(build({ questionType: 'technical' }))

    for (const type of ['design', 'behavioral', 'intro', 'algorithm'] as QuestionType[]) {
      expect(staticPrefix(build({ questionType: type }))).toBe(base)
    }

    const withHistory = staticPrefix(
      build({
        questionType: 'technical',
        recentTurns: [
          turn({ id: 'a', question: 'Q1', answer: 'A1', createdAt: 1 }),
          turn({
            id: 'b',
            question: 'Q2',
            answer: 'A2 建议稿',
            actualSpokenAnswer: '我实际说的是完全另一套东西，跟建议稿毫无重合',
            truthSource: 'mic_captured',
            createdAt: 2
          })
        ]
      })
    )
    expect(withHistory).toBe(base)

    const withTip = staticPrefix(
      build({
        questionType: 'technical',
        presetTip: { title: '被质疑没准备过', content: '先承认，再给最近一次真实交付。' }
      })
    )
    expect(withTip).toBe(base)
  })

  it('静态前缀里不含任何 v2.0.19 新增标记', () => {
    const prefix = staticPrefix(
      build({
        questionType: 'technical',
        recentTurns: [
          turn({
            id: 'b',
            question: 'Q2',
            answer: 'A2',
            actualSpokenAnswer: '实际口述内容在这里，足够长足够具体',
            truthSource: 'manual_override',
            createdAt: 2
          })
        ]
      })
    )
    for (const marker of [
      'GROUND TRUTH OVERRIDE',
      'ground_truth_override',
      'AMBIGUOUS FOLLOW-UP GUARD',
      'ambiguous_followup_guard',
      '【候选人实际口述】',
      '【承接上题：'
    ]) {
      expect(prefix).not.toContain(marker)
    }
  })
})

/* ========================= 4. 历史渲染与论据抽取的双轨行为 ========================= */

describe('双轨事实：历史只说我真说过的话', () => {
  it('有口述时历史用「候选人实际口述」，不再把 AI 建议稿伪装成我说过的话', () => {
    const withSpoken = renderHistoryTurn(
      turn({ question: '用什么工具？', answer: 'AI 建议：Claude Code', actualSpokenAnswer: 'Codex' })
    )
    expect(withSpoken).toContain('【候选人实际口述】Codex')
    expect(withSpoken).not.toContain('Claude Code')

    const withoutSpoken = renderHistoryTurn(
      turn({ question: '用什么工具？', answer: 'AI 建议：Claude Code' })
    )
    expect(withoutSpoken).toContain('My previous answer: AI 建议：Claude Code')
  })

  it('论据台账优先从口述里抽，AI 建议稿里的指标不再算「我已经说过了」', () => {
    const anchors = collectUsedEvidenceAnchors([
      {
        answer: '我用了 LangGraph，延迟从 1.2 秒降到 0.7 秒，降幅 40%。',
        actualSpokenAnswer: '我实际说的是另一套，跑了 320 次回归，覆盖 46 个接口。'
      }
    ])
    const labels = anchors.map((item) => item.label).join(' | ')
    // 口述里的硬论据被记下来了
    expect(labels).toContain('320 次')
    expect(labels).toContain('46 个')
    // AI 建议稿里的指标一条都不该进台账：候选人没说过的数字不能算「已用过」
    expect(labels).not.toContain('40%')
    expect(labels).not.toContain('1.2')
    expect(labels).not.toContain('LangGraph')
  })
})

/* ========================= 5. 回声拦截（M2 渲染端那一层） ========================= */

describe('isRepeatingAnswer：念稿拦截', () => {
  it('照着屏幕念 → 判重复', () => {
    const answer =
      '我先用最小可用的流程把主链路跑通，再补类型契约和关键路径的自动化校验，最后收敛状态管理，把散在组件里的状态提到统一的 store 上。'
    expect(isRepeatingAnswer(answer, answer)).toBe(true)
  })

  it('换个说法复述不会被误杀', () => {
    const answer =
      '我先用最小可用的流程把主链路跑通，再补类型契约和关键路径的自动化校验，最后收敛状态管理。'
    expect(isRepeatingAnswer('嗯，对，就是这样', answer)).toBe(false)
  })
})
