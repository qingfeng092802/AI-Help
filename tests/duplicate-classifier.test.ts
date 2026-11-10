import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  detectDuplicateQuestion,
  DUPLICATE_THRESHOLD,
  questionSimilarity
} from '../src/shared/utterances'
import {
  classifyQuestionType,
  extractExplicitParts,
  QUESTION_BUDGETS,
  resolveQuestionType,
  shouldRetryMultiPart
} from '../src/shared/promptTypes'
import { buildQuestionPrompt } from '../src/main/ai/prompts'

const classify = (text: string) =>
  classifyQuestionType({ text, isDuplicate: false, hasScreenshot: false })

/**
 * 2026-11-10：用户要求「duplicate 判定过宽」必须收紧。
 *
 * 诊断先纠正了三处归因：30 题纯逻辑回放里 duplicate 其实是 **0 个**，
 * Q24/Q26 的真实题型是 `fact`（日志 `type=fact parts=2 budget=160`），
 * 压到 35-89 字的原因是 fact 被 `MULTI_PART_TYPES` 排除、拿不到编号骨架。
 * 所以这一组同时守两件事：duplicate 判定本身要严，多问句绝不能落 fact。
 */
describe('duplicate 判定：只有真重复才判重', () => {
  it('阈值提高到 0.88，0.783 的「新增半问」不再越线', () => {
    expect(DUPLICATE_THRESHOLD).toBe(0.88)
    expect(
      questionSimilarity('手头有没有 offer？为什么不去？', '手头有没有 offer？')
    ).toBeLessThan(DUPLICATE_THRESHOLD)
  })

  it('标点清理后完全相同 → 无条件 duplicate', () => {
    const v = detectDuplicateQuestion('你先简单自我介绍一下呗。', [
      '先问点别的',
      '你先简单自我介绍一下呗'
    ])
    expect(v.duplicate).toBe(true)
    expect(v.reason).toBe('identical')
  })

  it('少个主语 / 多个语气词的合法重复仍能识别', () => {
    for (const [a, b] of [
      ['请做一下自我介绍', '做一下自我介绍'],
      ['再讲一遍你做过的项目', '讲一遍你做过的项目']
    ]) {
      const v = detectDuplicateQuestion(a, [b])
      expect(v.duplicate, `${a} / ${b}`).toBe(true)
    }
  })

  it('主干相同但新增了并列问句 → 新问题，绝不判 duplicate', () => {
    // 用低阈值强制进入候选，才能让这条断言真正测到否决规则而不是阈值
    const v = detectDuplicateQuestion(
      '手头有没有 offer？为什么不去？',
      ['手头有没有 offer？'],
      0.3
    )
    expect(v.duplicate).toBe(false)
    expect(v.reason).toBe('new-question')
  })

  it('新增疑问词也算新问题', () => {
    const v = detectDuplicateQuestion(
      '你之前那份实习做了什么？为什么只做了两个月？',
      ['你之前那份实习做了什么？大概做了两个月左右吧'],
      0.3
    )
    expect(v.duplicate).toBe(false)
    expect(v.reason).toBe('new-question')
  })

  it('共享「项目/经历」壳词但具体名词不同 → 不同题', () => {
    const shared = '请详细讲讲你在这个项目里负责的架构设计、遇到的最大困难以及最后怎么验证效果的'
    const v = detectDuplicateQuestion(
      shared.replace('这个项目', 'Trinity 这个项目'),
      [shared.replace('这个项目', 'AgentDeck 这个项目')],
      0.3
    )
    expect(v.duplicate).toBe(false)
    expect(v.reason).toBe('different-topic')
  })

  it('完全不同的题不会撞上，matched 仍带回最像的一条供日志解释', () => {
    const v = detectDuplicateQuestion('有没有欣赏的企业家？为什么？', [
      '手头有没有 offer？为什么不去？'
    ])
    expect(v.duplicate).toBe(false)
    expect(v.matched).toContain('offer')
    expect(v.score).toBeLessThan(0.5)
  })

  it('逐字重复三次仍判重（方差实验场景）', () => {
    const q = 'React 19 有哪些新特性？请讲得细一点。'
    const v = detectDuplicateQuestion(q, [q, q, q])
    expect(v.duplicate).toBe(true)
    expect(v.score).toBe(1)
  })

  it('没有历史时不判重', () => {
    expect(detectDuplicateQuestion('你好', []).duplicate).toBe(false)
  })
})

describe('多问句不再落 fact（Q24 / Q26 漏答根因）', () => {
  const q24 = '手头有没有 offer？为什么不去？'
  const q26 = '有没有欣赏的企业家？为什么？'

  it('Q24 判 fit，Q26 判 behavioral', () => {
    expect(classify(q24)).toBe('fit')
    expect(classify(q26)).toBe('behavioral')
  })

  it('两题都拿到 200 字预算，不再是 fact 的 60 字', () => {
    expect(QUESTION_BUDGETS[classify(q24)].maxChars).toBeGreaterThan(60)
    expect(QUESTION_BUDGETS[classify(q26)].maxChars).toBeGreaterThan(60)
  })

  it('两题都识别出 2 个必答分项', () => {
    expect(extractExplicitParts(q24)).toHaveLength(2)
    expect(extractExplicitParts(q26)).toHaveLength(2)
  })

  it('REQUIRED PARTS 骨架真的进了用户消息，且两问都在骨架里', () => {
    for (const [question, type] of [
      [q24, 'fit'],
      [q26, 'behavioral']
    ] as const) {
      const prompt = buildQuestionPrompt(question, 'zh-CN', 'python', type)
      expect(prompt).toContain('REQUIRED PARTS')
      expect(prompt).toContain('1. ')
      expect(prompt).toContain('2. ')
      expect(prompt).toContain('Produce exactly 2 numbered points')
    }
    // 反证：fact 拿不到骨架——这正是原来的 bug
    expect(buildQuestionPrompt(q24, 'zh-CN', 'python', 'fact')).not.toContain('REQUIRED PARTS')
  })

  it('fit/behavioral 的编号骨架明确压过 STAR / three beats', () => {
    for (const type of ['fit', 'behavioral'] as const) {
      const prompt = buildQuestionPrompt(q24, 'zh-CN', 'python', type)
      expect(prompt).toContain('OVERRIDES any structure named in the question-type block')
    }
  })

  it('其它题型的用户消息不受影响（不搅动整场 30 题）', () => {
    const multiPartQuestion = 'Vue 和 React 的区别是什么？（构建方式、底层实现）'
    for (const type of ['design', 'technical', 'concept', 'general'] as const) {
      expect(buildQuestionPrompt(multiPartQuestion, 'zh-CN', 'python', type)).not.toContain(
        'OVERRIDES any structure named in the question-type block'
      )
    }
  })

  it('单问句仍然判 fact，不被误伤成 200 字长答', () => {
    expect(classify('你什么时候毕业？')).toBe('fact')
    expect(classify('手头有没有 offer？')).toBe('fact')
    expect(QUESTION_BUDGETS.fact.maxChars).toBe(60)
  })

  it('resolveQuestionType 对这两题不降级成 duplicate', () => {
    for (const question of [q24, q26]) {
      const resolved = resolveQuestionType({
        text: question,
        isRepeat: false,
        previousText: '你的离职原因是什么？'
      })
      expect(resolved.type).not.toBe('duplicate')
      expect(resolved.repeatAsIncrement).toBe(false)
    }
  })

  it('编号项不足时 fit / behavioral 也会补一次', () => {
    const missingFirstMarker = '我目前手上没有正式 offer。\n\n2. 不去的原因是方向不对。'
    expect(shouldRetryMultiPart('fit', 2, missingFirstMarker)).toBe(true)
    expect(shouldRetryMultiPart('behavioral', 2, missingFirstMarker)).toBe(true)
    // 完整编号的答案不再多花一次请求
    expect(shouldRetryMultiPart('fit', 2, '1. 没有 offer。\n2. 方向不对，所以没去。')).toBe(false)
    // 其它题型、单问句都不触发
    expect(shouldRetryMultiPart('technical', 2, missingFirstMarker)).toBe(false)
    expect(shouldRetryMultiPart('fit', 1, missingFirstMarker)).toBe(false)
  })
})

describe('30 题真实题库回放（纯逻辑，不调模型）', () => {
  const bank = JSON.parse(
    fs.readFileSync(
      path.resolve(process.cwd(), '_qa/data/fe-hr-30-2.0.12-run1.json'),
      'utf8'
    )
  )
  const questions: string[] = bank.items.map((item: { question: string }) => item.question)

  it('题库确实是 30 题，Q24/Q26 与真实面试原文逐字一致', () => {
    expect(questions).toHaveLength(30)
    expect(questions[23]).toBe('手头有没有 offer？为什么不去？')
    expect(questions[25]).toBe('有没有欣赏的企业家？为什么？')
  })

  it('整场 0 个 duplicate，且 Q24/Q26 不再落 fact', () => {
    const history: string[] = []
    const types: string[] = []
    let duplicates = 0
    for (const question of questions) {
      if (detectDuplicateQuestion(question, history).duplicate) duplicates += 1
      types.push(classify(question))
      history.push(question)
    }
    expect(duplicates).toBe(0)
    expect(types[23]).not.toBe('fact')
    expect(types[25]).not.toBe('fact')
  })

  it('其余题目没有被放宽成长答（前 23 题题型不变）', () => {
    // 只钉首尾与几个典型题型，避免把整张分类表锁死成不许演进
    const sample: Array<[number, string]> = [
      [1, 'concept'],
      [4, 'general'],
      [9, 'design'],
      [12, 'technical'],
      [18, 'behavioral'],
      [23, 'behavioral']
    ]
    for (const [id, expected] of sample) {
      expect(classify(questions[id - 1]), `Q${id}`).toBe(expected)
    }
  })
})
