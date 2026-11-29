/**
 * 裁判解析与成对盲评的单元测试。
 *
 * 这一层不需要真实 API：所有逻辑都收在「提示词怎么写」和「返回怎么解析」上，
 * 塞一个假裁判就能把两件事钉死：
 *   1. 解析器不能把坏输出当成好分数糊过去；
 *   2. 成对盲评的**位置交换**必须真的折算正确 —— 这里错了整份 A/B 就是反的，
 *      而报告看起来完全正常，是最危险的一类静默错误。
 */

import { describe, expect, it } from 'vitest'
import {
  buildPairwiseSystem,
  buildRubricSystem,
  buildRubricUser,
  parseJudgeScore,
  parsePairwiseWinner,
  pairwiseJudge,
  RUBRIC_DIMENSIONS
} from './judge-rubric'

describe('Rubric 提示词', () => {
  it('四个维度全部出现在系统提示词里', () => {
    const system = buildRubricSystem(40)
    for (const dim of RUBRIC_DIMENSIONS) {
      expect(system).toContain(dim.key)
      expect(system).toContain(dim.label)
    }
    expect(system).toContain('40 道题')
  })

  it('要求只输出 JSON，不给示例答案（示例会让跨题可比性下降）', () => {
    const system = buildRubricSystem(1)
    expect(system).toContain('只输出 JSON')
    expect(system).toContain('"relevance"')
  })

  it('用户提示词带上历史与实述，且声明实述优先', () => {
    const user = buildRubricUser({
      question: '为什么喜欢它？',
      answer: '我主要用微信做主力。',
      history: [{ question: '你用什么工具？', answer: 'Codex。' }],
      spokenAnswer: '我主要用 Codex 做主力'
    })
    expect(user).toContain('此前对话')
    expect(user).toContain('以这一段为准')
    expect(user).toContain('为什么喜欢它？')
  })
})

describe('单点评分解析', () => {
  it('标准 JSON 正常解析，total 为四维之和', () => {
    const score = parseJudgeScore(
      '{"relevance":4,"naturalness":3,"continuity":4,"accuracy":5,"note":"略书面"}'
    )
    expect(score.total).toBe(16)
    expect(score.note).toBe('略书面')
  })

  it('容忍 ```json 围栏与前置寒暄', () => {
    const score = parseJudgeScore(
      '好的，评分如下：\n```json\n{"relevance":3,"naturalness":3,"continuity":3,"accuracy":3}\n```'
    )
    expect(score.total).toBe(12)
  })

  it('缺任一维度必须抛错，不能用默认值糊过去', () => {
    expect(() =>
      parseJudgeScore('{"relevance":4,"naturalness":3,"accuracy":5}')
    ).toThrow(/continuity/)
  })

  it('完全没有 JSON 必须抛错', () => {
    expect(() => parseJudgeScore('这份回答还不错')).toThrow(/无法解析/)
  })

  it('越界分数夹到 1-5', () => {
    const score = parseJudgeScore(
      '{"relevance":0,"naturalness":9,"continuity":3,"accuracy":4}'
    )
    expect(score.relevance).toBe(1)
    expect(score.naturalness).toBe(5)
  })

  it('小数四舍五入到整数', () => {
    const score = parseJudgeScore(
      '{"relevance":3.6,"naturalness":3.4,"continuity":4,"accuracy":4}'
    )
    expect(score.relevance).toBe(4)
    expect(score.naturalness).toBe(3)
  })
})

describe('成对盲评', () => {
  it('系统提示词要求接近时必须答 tie', () => {
    const system = buildPairwiseSystem()
    expect(system).toContain('tie')
    expect(system).toContain('A|B|tie')
  })

  it('解析 A / B / tie', () => {
    expect(parsePairwiseWinner('{"winner":"A"}').winner).toBe('A')
    expect(parsePairwiseWinner('{"winner":"b"}').winner).toBe('B')
    expect(parsePairwiseWinner('{"winner":"tie"}').winner).toBe('tie')
    // 认不出来的值一律当平局，不猜
    expect(parsePairwiseWinner('{"winner":"???"}').winner).toBe('tie')
  })

  /**
   * 核心用例：两轮都指向「候选更好」。
   *
   * 第一轮候选在 B 位，裁判选 B；第二轮交换位置后候选在 A 位，裁判仍选 A。
   * 位置变了、选择跟着变，说明裁判认的是**内容**，折算后应判候选胜。
   */
  it('位置交换后同向 → 候选胜', async () => {
    const answers: string[] = []
    const judge = async (_system: string, user: string): Promise<string> => {
      answers.push(user)
      // 谁包含「候选独有词」就选谁，模拟一个只看内容不看位置的裁判
      const aBlock = user.split('【回答 A】')[1]?.split('【回答 B】')[0] ?? ''
      return aBlock.includes('候选独有词') ? '{"winner":"A"}' : '{"winner":"B"}'
    }
    const result = await pairwiseJudge({
      judge,
      question: '介绍一下你做的检索',
      baselineAnswer: '基线回答，讲的是分块。',
      candidateAnswer: '候选独有词，讲的是 RRF 融合。'
    })
    expect(answers.length).toBe(2)
    expect(result.winner).toBe('candidate')
    expect(result.round1).toBe('B')
    /**
     * 第二轮裁判看到的是「候选在 A 位」，它答的是 A。
     * round2 记录的是**折算回交换前标签**的结果（A↔B 互换），所以显示 B ——
     * 与 round1 的 B 一致，人眼一眼就能核对「两轮都指向候选」。
     */
    expect(result.round2).toBe('B')
  })

  /**
   * 与上一条同源但断言更细：裁判两轮都按「原始位置 A」投票。
   * 第一轮 A=基线、第二轮 A=候选，折算后一基一候 → 冲突 → 必须 tie。
   * 单独写这条是为了钉死 round1/round2 的「原样记录」语义：
   * round1 = 'A'（选的是基线），round2 = 'B'（第二轮已交换，候选在 A 位，
   * 折算回交换前标签是 B）。若实现漏了折叠，这里会立刻红。
   */
  it('位置偏置冲突（两轮原序都选 A）→ 判 tie，且两轮真的交换过', async () => {
    const users: string[] = []
    const judge = async (_system: string, user: string): Promise<string> => {
      users.push(user)
      return '{"winner":"A"}'
    }
    const result = await pairwiseJudge({
      judge,
      question: '介绍一下你做的检索',
      baselineAnswer: '基线回答：按 350 token 分块，RRF k=60。',
      candidateAnswer: '候选回答：按 350 token 分块，小标题断句。'
    })
    // 两轮都要真的发生，否则不算「交换复评」
    expect(users.length).toBe(2)
    expect(users[0]).toContain('基线回答')
    expect(users[1]).toContain('候选回答')
    expect(result.winner).toBe('tie')
    expect(result.round1).toBe('A')
    expect(result.round2).toBe('B')
  })
  it('位置交换后仍指向同一位置 → 说明裁判有位置偏好 → 判平局', async () => {
    // 永远选 A：第一轮 A 是基线、第二轮 A 是候选 → 折算后互相矛盾
    const judge = async (): Promise<string> => '{"winner":"A"}'
    const result = await pairwiseJudge({
      judge,
      question: 'q',
      baselineAnswer: '基线',
      candidateAnswer: '候选'
    })
    expect(result.winner).toBe('tie')
  })

  it('任一轮 tie 即判平局', async () => {
    let call = 0
    const judge = async (): Promise<string> => {
      call += 1
      return call === 1 ? '{"winner":"B"}' : '{"winner":"tie"}'
    }
    const result = await pairwiseJudge({
      judge,
      question: 'q',
      baselineAnswer: '基线',
      candidateAnswer: '候选'
    })
    expect(result.winner).toBe('tie')
  })

  it('swapOnSecond=false 时第二轮不交换位置（用于测裁判自身稳定性）', async () => {
    const users: string[] = []
    const judge = async (_s: string, user: string): Promise<string> => {
      users.push(user)
      return '{"winner":"A"}'
    }
    const result = await pairwiseJudge({
      judge,
      question: 'q',
      baselineAnswer: '基线',
      candidateAnswer: '候选',
      swapOnSecond: false
    })
    // 两轮都是基线在 A 位且都选 A → 一致 → 基线胜
    expect(result.winner).toBe('baseline')
    expect(result.round2).toBe('A')
    expect(users[0]).toContain('基线')
    expect(users[1]).toContain('基线')
  })
})
