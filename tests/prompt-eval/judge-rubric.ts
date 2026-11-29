/**
 * LLM-as-a-Judge：单点 Rubric + 成对盲评。
 *
 * 三条硬规矩（用户明确要求的第 3 条防坑）：
 *   1. **裁判模型必须独立配置**：绝不复用被测模型的 baseURL/key/model。
 *      同模型自评会系统性偏向「像自己写的那种句子」。
 *   2. `temperature = 0`，并且强制 JSON 输出——评分要可复现，理由要能解析。
 *   3. 成对盲评要**交换位置复评**：同一个提示词在 A 位和 B 位各打一次，
 *      两次都指向同一版本才计胜负，否则记 tie。这是唯一能让位置偏好
 *      暴露出来的做法（真实模型普遍偏爱第一个出现的答案）。
 *
 * 这里只负责「怎么问、怎么解析」，真正发请求由调用方注入 `judgeCall`。
 * 这样做的好处：单测里可以塞一个假裁判，把解析逻辑和门禁钉死，不烧钱。
 */

import type { JudgeScore, PairwiseResult } from './types'

/** 裁判调用契约：给 system + user，返回模型原始文本（预期是 JSON）。 */
export type JudgeCall = (system: string, user: string) => Promise<string>

/** 四维评分口径。分数含义写进提示词，避免不同跑批对「3 分」理解不一致。 */
export const RUBRIC_DIMENSIONS = [
  {
    key: 'relevance',
    label: '切题与多问覆盖',
    hint: '问题里的每个子问都答到了吗；有没有答非所问、答了半截'
  },
  {
    key: 'naturalness',
    label: '口语自然度',
    hint: '像不像真人在面试里说话；有没有书面腔、编号铺满、AI 套话'
  },
  {
    key: 'continuity',
    label: '上下文承接度',
    hint: '多轮里有没有接住上一轮说过的事；该圆场的地方有没有圆场，该换维度有没有换'
  },
  {
    key: 'accuracy',
    label: '技术准确防幻觉',
    hint: '技术细节对不对；有没有编造不存在的 API、不存在的数字、把别人的项目说成自己的'
  }
] as const

export const RUBRIC_SCALE = [
  '1 = 明显不合格（答非所问 / 事实错误 / 无法念出口）',
  '2 = 及格线以下（方向对但缺关键点，或明显书面腔）',
  '3 = 及格（能念，但有一条要求没满足）',
  '4 = 良好（各项要求基本满足，只有轻微瑕疵）',
  '5 = 优秀（可以直接照着说，没有可改的地方）'
].join('\n')

/**
 * 单点评分的 system 提示词。
 *
 * 只讲评分规则，不给示例答案——给了示例模型会去「像不像示例」而不是
 * 「符不符合要求」，跨题可比性会掉。
 */
export function buildRubricSystem(questionCount: number): string {
  return [
    '你是一名资深的技术面试官，正在给一份「候选人现场口述的回答」打分。',
    '这份回答是给候选人**实时念出来**用的，不是交付文档。',
    '',
    `一共 ${questionCount} 道题，每题独立打分，不要跨题比较。`,
    `四个维度，每维 1-5 分：`,
    ...RUBRIC_DIMENSIONS.map((dim) => `- ${dim.key}（${dim.label}）：${dim.hint}`),
    '',
    '评分刻度：',
    RUBRIC_SCALE,
    '',
    '只输出 JSON，不要任何解释文字，不要 Markdown 代码围栏。格式：',
    '{"relevance":3,"naturalness":4,"continuity":3,"accuracy":4,"note":"一句话说明扣分点"}'
  ].join('\n')
}

export function buildRubricUser(input: {
  question: string
  answer: string
  /** 多轮题要把历史一起给，否则 continuity 无从判断 */
  history?: Array<{ question: string; answer: string }>
  /** 上一轮候选人真实口述（组 B 的圆场检查要用） */
  spokenAnswer?: string
}): string {
  const parts: string[] = []
  if (input.history?.length) {
    parts.push('【此前对话】')
    input.history.forEach((turn, index) => {
      parts.push(`第 ${index + 1} 轮 面试官：${turn.question}`)
      parts.push(`第 ${index + 1} 轮 候选人：${turn.answer}`)
    })
    parts.push('')
  }
  if (input.spokenAnswer) {
    parts.push(`【上一轮候选人实际说出口的内容】${input.spokenAnswer}`)
    parts.push('（注意：上面的「候选人」文本是系统给的建议稿，这一段才是他真的说出来的；两者不一致时，以这一段为准）')
    parts.push('')
  }
  parts.push('【本轮问题】')
  parts.push(input.question)
  parts.push('')
  parts.push('【待评分的回答】')
  parts.push(input.answer)
  return parts.join('\n')
}

/**
 * 解析裁判输出。
 *
 * 宽容度刻意做高：真实模型经常在 JSON 前面加一句「好的」、或者套个 ```json 围栏。
 * 但**分数本身必须齐全**——缺任何一维就抛错，不允许用默认值糊过去，
 * 否则一份坏掉的裁判输出会变成「看起来很正常的 3 分」。
 */
export function parseJudgeScore(raw: string): JudgeScore {
  const json = extractJsonObject(raw)
  const fail = (why: string): never => {
    throw new Error(`裁判输出无法解析：${why}；原文：${raw.slice(0, 200)}`)
  }
  if (!json) fail('没有找到 JSON 对象')
  const record = json as Record<string, unknown>
  const pick = (key: string): number => {
    const value = Number(record[key])
    if (!Number.isFinite(value)) fail(`字段 ${key} 缺失或不是数字`)
    return clampScore(value, key)
  }
  const relevance = pick('relevance')
  const naturalness = pick('naturalness')
  const continuity = pick('continuity')
  const accuracy = pick('accuracy')
  return {
    relevance,
    naturalness,
    continuity,
    accuracy,
    total: relevance + naturalness + continuity + accuracy,
    note: typeof record.note === 'string' ? record.note.slice(0, 200) : ''
  }
}

/** 越界分数夹到 1-5：模型偶尔给 0 或 6，夹住比整条丢弃更有信息量。 */
function clampScore(value: number, key: string): number {
  const rounded = Math.round(value)
  if (rounded < 1 || rounded > 5) {
    return Math.min(5, Math.max(1, rounded))
  }
  void key
  return rounded
}

function extractJsonObject(raw: string): unknown {
  const text = String(raw ?? '')
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const candidate = fenced ? fenced[1] : text
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(candidate.slice(start, end + 1))
  } catch {
    return null
  }
}

/* ==========================================================================
 * 成对盲评
 * ========================================================================== */

/**
 * 盲评的 system 提示词。
 *
 * 「A」「B」只代表位置，不代表版本——真值映射在调用侧，裁判永远看不到
 * 哪份是基线。这样即使模型偏爱某个版本，也只能体现在内容判断上，
 * 不会因为它「知道这是新版」而抬高。
 */
export function buildPairwiseSystem(): string {
  return [
    '你是资深技术面试官。下面同一个面试问题有两份候选回答，标为 A 和 B。',
    '请判断哪一份更适合候选人**当场念出来**：切题、口语自然、接得上上下文、技术不出错。',
    '',
    '两者质量接近、说不清谁更好时，必须回答 tie，不要为了给出答案而硬选。',
    '只输出 JSON，格式：{"winner":"A|B|tie","note":"一句话理由"}',
    '不要输出 Markdown 代码围栏，不要任何额外文字。'
  ].join('\n')
}

export function buildPairwiseUser(input: {
  question: string
  answerA: string
  answerB: string
  history?: Array<{ question: string; answer: string }>
}): string {
  const parts: string[] = []
  if (input.history?.length) {
    parts.push('【此前对话】')
    input.history.forEach((turn, index) => {
      parts.push(`第 ${index + 1} 轮 面试官：${turn.question}`)
      parts.push(`第 ${index + 1} 轮 候选人：${turn.answer}`)
    })
    parts.push('')
  }
  parts.push(`【本轮问题】${input.question}`)
  parts.push('')
  parts.push(`【回答 A】\n${input.answerA}`)
  parts.push('')
  parts.push(`【回答 B】\n${input.answerB}`)
  return parts.join('\n')
}

export function parsePairwiseWinner(raw: string): { winner: 'A' | 'B' | 'tie'; note: string } {
  const json = extractJsonObject(raw) as Record<string, unknown> | null
  if (!json) throw new Error(`裁判输出无法解析：没有找到 JSON 对象；原文：${raw.slice(0, 200)}`)
  const rawWinner = String(json.winner ?? '').trim().toLowerCase()
  const note = typeof json.note === 'string' ? json.note.slice(0, 200) : ''
  if (rawWinner === 'a') return { winner: 'A', note }
  if (rawWinner === 'b') return { winner: 'B', note }
  return { winner: 'tie', note }
}

/**
 * 两次复评 + 交换位置的成对盲评。
 *
 * `swapOnSecond` 默认 true：第二次把 A/B 调换再问一遍。
 * 判定规则：
 *   第一轮说 A 赢、第二轮（位置已交换）还说「调换后的 A」赢 → 同一个版本赢了两次 → 记它赢；
 *   两轮指向不同版本 → tie；
 *   任一轮 tie → tie。
 *
 * 只有「同向」才算胜负，这是抵抗位置偏好的唯一低成本办法。
 */
export async function pairwiseJudge(input: {
  judge: JudgeCall
  question: string
  baselineAnswer: string
  candidateAnswer: string
  history?: Array<{ question: string; answer: string }>
  /** 第二轮是否交换位置；默认 true。做成参数只为单测能构造「不交换」的场景 */
  swapOnSecond?: boolean
}): Promise<PairwiseResult> {
  const system = buildPairwiseSystem()
  const swap = input.swapOnSecond !== false

  const first = parsePairwiseWinner(
    await input.judge(
      system,
      buildPairwiseUser({
        question: input.question,
        answerA: input.baselineAnswer,
        answerB: input.candidateAnswer,
        history: input.history
      })
    )
  )

  /**
   * 第二轮：交换位置。若 swap=false 就原序再问一遍（用于测「裁判自己稳不稳」）。
   * 位置映射必须显式写出来——这里错了整份盲评就是反的。
   */
  const second = parsePairwiseWinner(
    await input.judge(
      system,
      buildPairwiseUser({
        question: input.question,
        answerA: swap ? input.candidateAnswer : input.baselineAnswer,
        answerB: swap ? input.baselineAnswer : input.candidateAnswer,
        history: input.history
      })
    )
  )

  /** 把第二轮的位置标签折算回 baseline/candidate */
  const secondAsVersion: 'baseline' | 'candidate' | 'tie' =
    second.winner === 'tie'
      ? 'tie'
      : swap
        ? second.winner === 'A'
          ? 'candidate'
          : 'baseline'
        : second.winner === 'A'
          ? 'baseline'
          : 'candidate'

  const firstAsVersion: 'baseline' | 'candidate' | 'tie' =
    first.winner === 'tie' ? 'tie' : first.winner === 'A' ? 'baseline' : 'candidate'

  const winner =
    firstAsVersion === 'tie' || secondAsVersion === 'tie'
      ? 'tie'
      : firstAsVersion === secondAsVersion
        ? firstAsVersion
        : 'tie'

  return {
    winner,
    round1: first.winner,
    round2: swap ? flipLabel(second.winner) : second.winner,
    note: [first.note, second.note].filter(Boolean).join(' | ')
  }
}

/** 报告里 `round2` 用「交换前的位置标签」展示，便于人工核对 */
function flipLabel(label: 'A' | 'B' | 'tie'): 'A' | 'B' | 'tie' {
  if (label === 'A') return 'B'
  if (label === 'B') return 'A'
  return 'tie'
}

/**
 * 批量单点评分。
 *
 * 串行执行：裁判并发容易被服务端限流，而且评分本身不构成瓶颈
 * （一条不到一秒），并发换来的那点时间不值得让结果掺进 429 噪声。
 */
export async function scoreMany(
  judge: JudgeCall,
  items: Array<Parameters<typeof buildRubricUser>[0]>
): Promise<Array<JudgeScore | { error: string }>> {
  const out: Array<JudgeScore | { error: string }> = []
  const system = buildRubricSystem(items.length)
  for (const item of items) {
    try {
      const raw = await judge(system, buildRubricUser(item))
      out.push(parseJudgeScore(raw))
    } catch (error) {
      out.push({ error: error instanceof Error ? error.message : String(error) })
    }
  }
  return out
}
