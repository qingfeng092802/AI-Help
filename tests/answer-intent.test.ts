import { describe, expect, it } from 'vitest'
import {
  ANSWER_FILTER_LEVELS,
  DEFAULT_ANSWER_FILTER_LEVEL,
  INTERVIEWER_LABEL_BONUS,
  answerOverlap,
  assessAnswerIntent,
  dropMarginFor,
  normalizeLevel,
  shouldDropAsAnswer
} from '../src/shared/answerIntent'

/**
 * 自答内容过滤（移植自原版 `UtteranceIntentClassifier.cs` + `SpeechProtectionTests.swift`）。
 *
 * 这个模块唯一的价值是「别把面试官的题丢了」——所以测试的重点不是能丢多少，
 * 而是**该丢的确实丢了、不该丢的一条都不许丢**。
 * 下面「保留」组的用例全部逐字取自原版 `testContentFilterKeepsInterviewerQuestions`，
 * 改词表时这些句子必须继续全过，否则就是移植走形。
 */

describe('档位与门槛', () => {
  it('四档齐全，默认是标准档', () => {
    expect(ANSWER_FILTER_LEVELS).toEqual(['off', 'relaxed', 'standard', 'strict'])
    expect(DEFAULT_ANSWER_FILTER_LEVEL).toBe('standard')
  })

  it('门槛数值与原版逐字一致：off 不丢 / 宽松 3.0 / 标准 2.0 / 严格 1.0', () => {
    expect(dropMarginFor('off')).toBeNull()
    expect(dropMarginFor('relaxed')).toBe(3.0)
    expect(dropMarginFor('standard')).toBe(2.0)
    expect(dropMarginFor('strict')).toBe(1.0)
  })

  it('非法档位退回默认，而不是变成「永不丢」或抛错', () => {
    expect(normalizeLevel('STRICT')).toBe('strict')
    expect(normalizeLevel('nonsense')).toBe('standard')
    expect(normalizeLevel(undefined)).toBe('standard')
    expect(normalizeLevel(null)).toBe('standard')
  })
})

describe('保留：面试官的提问一条都不许丢', () => {
  const questions = [
    '可以介绍一下这个项目吗？',
    '你上一个项目',
    '我想问一下你对加班怎么看',
    '我们这边主要是做电商的，你有相关经验吗',
    '你为什么离开上一家公司',
    '讲讲你对微服务的理解',
    'Tell me about yourself',
    'What was the biggest challenge in that project'
  ]

  for (const question of questions) {
    it(`保留「${question}」`, () => {
      const decision = shouldDropAsAnswer({ text: question, level: 'strict' })
      expect(decision.drop, `${question} → margin=${decision.assessment.margin}`).toBe(false)
    })
  }

  it('中性半句「你上一个项目」必须放过——它可能是被 ASR 切开的同一道题', () => {
    const { margin } = assessAnswerIntent('你上一个项目')
    expect(margin).toBeLessThan(0)
  })
})

describe('丢弃：第一人称叙述 / 讲故事连接词 / 复述屏幕建议', () => {
  const answers = [
    '我负责用户研究和设计系统',
    '然后我们用了Redis做缓存',
    '嗯我当时主要负责后端的架构设计然后带领团队完成了迁移',
    '这个问题我觉得可以从两方面说',
    '好的，我先简单介绍一下我自己',
    'I led the migration to Kubernetes and we reduced costs',
    'So basically we built a caching layer'
  ]

  for (const answer of answers) {
    it(`标准档丢掉「${answer}」`, () => {
      const decision = shouldDropAsAnswer({ text: answer, level: 'standard' })
      expect(decision.drop, `${answer} → margin=${decision.assessment.margin}`).toBe(true)
    })
  }
})

describe('档位梯度与声纹加成', () => {
  const text = '我负责用户研究和设计系统'

  it('关闭档永不丢', () => {
    expect(shouldDropAsAnswer({ text, level: 'off' }).drop).toBe(false)
  })

  it('同一句话：严格档丢得比标准档更积极', () => {
    const strict = assessAnswerIntent(text).margin
    expect(shouldDropAsAnswer({ text, level: 'strict' }).drop).toBe(true)
    // 宽松档门槛 3.0，这句话的差值够不到
    expect(strict).toBeGreaterThan(1.0)
    expect(strict).toBeLessThan(3.0)
    expect(shouldDropAsAnswer({ text, level: 'relaxed' }).drop).toBe(false)
  })

  it('声纹判成面试官时需要更强的内容证据（门槛 +1.5）', () => {
    const asUnknown = shouldDropAsAnswer({ text, level: 'standard', speaker: 'unknown' })
    const asInterviewer = shouldDropAsAnswer({ text, level: 'standard', speaker: 'interviewer' })
    expect(asUnknown.drop).toBe(true)
    expect(asInterviewer.drop).toBe(false)
    expect(asInterviewer.margin).toBeCloseTo((asUnknown.margin ?? 0) + INTERVIEWER_LABEL_BONUS, 5)
  })

  it('但复述屏幕上的建议是硬证据，连声纹判成面试官也要丢', () => {
    const decision = shouldDropAsAnswer({
      text: '我负责用户研究和设计系统',
      currentAnswer: '建议强调你负责用户研究和设计系统的经历',
      speaker: 'interviewer',
      level: 'standard'
    })
    expect(decision.drop).toBe(true)
  })

  it('声纹已判成候选人时，内容层不抢着丢（决定权留给声纹那一路）', () => {
    const decision = shouldDropAsAnswer({ text, level: 'standard', speaker: 'candidate' })
    expect(decision.drop).toBe(false)
    expect(decision.margin).toBeNull()
  })
})

describe('文本重叠（中文二元组 / 英文整词，分母取较短一侧）', () => {
  it('中文抄一段 → 高重合', () => {
    const overlap = answerOverlap(
      '我负责用户研究和设计系统',
      '建议强调你负责用户研究和设计系统的经历'
    )
    expect(overlap).toBeGreaterThan(0.7)
  })

  it('英文抄一段 → 高重合', () => {
    const overlap = answerOverlap(
      'I led the user research',
      'Emphasize that you led user research and synthesis'
    )
    expect(overlap).toBeGreaterThanOrEqual(0.6)
  })

  it('完全无关 → 接近 0', () => {
    expect(answerOverlap('数据库扩容', 'I led user research')).toBeLessThan(0.1)
  })

  it('任一侧为空 → 0（不是 NaN）', () => {
    expect(answerOverlap('', '有答案')).toBe(0)
    expect(answerOverlap('有转写', '')).toBe(0)
  })
})

describe('健壮性与性能', () => {
  it('空串 / 空白 / 纯标点不抛错、不判丢', () => {
    for (const text of ['', '   ', '。。。', '???']) {
      const decision = shouldDropAsAnswer({ text, level: 'strict' })
      expect(decision.drop).toBe(false)
    }
  })

  it('单字转写不崩（二元组集合会退化成单字）', () => {
    expect(() => assessAnswerIntent('好')).not.toThrow()
    expect(shouldDropAsAnswer({ text: '好', level: 'strict' }).drop).toBe(false)
  })

  it('每句话都要在 1ms 内判完（这条路径挂在 ASR 定稿回调上，不能有可感知延迟）', () => {
    const text = '嗯我当时主要负责后端的架构设计然后带领团队完成了迁移'
    const started = process.hrtime.bigint()
    for (let i = 0; i < 200; i += 1) assessAnswerIntent(text, '参考的答案在这里')
    const perCallMs = Number(process.hrtime.bigint() - started) / 1e6 / 200
    expect(perCallMs).toBeLessThan(1)
  })

  it('同样的输入永远给同样的结果（无隐藏状态）', () => {
    const text = '我们这边主要是做电商的，你有相关经验吗'
    const first = assessAnswerIntent(text).margin
    for (let i = 0; i < 5; i += 1) expect(assessAnswerIntent(text).margin).toBe(first)
  })
})
