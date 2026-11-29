/**
 * Prompt 评测套件的公共类型。
 *
 * 这个目录下的所有代码都是**评测夹具**，不参与打包、不被 `src/` 引用，
 * 也不允许反过来修改 `src/main/ai/prompts.ts` 的主干逻辑——那边只要按
 * 现有参数就能拼出两版提示词，评测侧只负责喂料、量测、判定。
 *
 * 一份被评测的记录（`EvalRecord`）刻意长得像一次真实请求的收据：
 * 提示词指纹、token 用量、TTFT、答案正文、门禁结论全在里面，
 * 这样 diff 报告和 gates 单测可以吃同一份数据，不需要各自再跑一遍模型。
 */

import type { QuestionType } from '../../src/shared/promptTypes'

/** 数据分层。L3 是唯一带会话状态的层，必须串行。 */
export type EvalLayer = 'L1' | 'L2' | 'L3' | 'L4'

/** 一次生成尝试的用量与耗时（provider 返回什么就记什么，缺的留 null）。 */
export interface EvalUsage {
  promptTokens: number
  completionTokens: number
  /** 服务端报的前缀缓存命中 token；没报就是 null，绝不按 0 记 */
  cachedTokens: number | null
  /** 第 2 轮起才有意义；首轮为 null */
  cacheHitRate: number | null
  /** 首字延迟（毫秒）；没拿到首字就 null */
  ttftMs: number | null
  /** 从发请求到流结束（毫秒） */
  totalMs: number | null
}

/** 单条答案的落库形态。 */
export interface EvalAnswer {
  recordId: string
  caseId: string
  layer: EvalLayer
  /** L3 用：属于哪一组剧本、第几轮 */
  scriptId: string | null
  turnIndex: number
  run: number
  /** 实际判出来的题型（由 dataset 的 expected 或真实分类器给出） */
  questionType: QuestionType
  /** 本轮问题原文（L2 层可能带 ASR 噪声） */
  question: string
  /** 模型输出全文 */
  answer: string
  usage: EvalUsage
  /** 提示词字符数与静态前缀指纹（KV Cache 冻结门禁要吃它） */
  promptChars: number
  prefixSha256: string
  /** 模型/接入信息，便于排查「同一份提示词为什么两次不一样」 */
  provider: string
  model: string
  error: string | null
}

/** 门禁级别：blocker 一票否决，warn 只进报告。 */
export type GateLevel = 'blocker' | 'warn'

export interface GateResult {
  gate: string
  level: GateLevel
  passed: boolean
  /** 人读的一句话结论，diff 报告直接打印 */
  detail: string
  /** 失败时的证据片段（违规原文、超出的字符数等） */
  evidence?: string
}

/**
 * 一条用例的完整结果：答案 + 本题全部门禁 + 裁判分。
 *
 * `deterministic` 是 0 Token 的，所以哪怕 mock 模式没裁判分也能跑全绿；
 * `judge` 为 null 表示这轮没有裁判（mock 或 live 但未配裁判 key）。
 */
export interface EvalRecord {
  caseId: string
  layer: EvalLayer
  scriptId: string | null
  turnIndex: number
  run: number
  questionType: QuestionType
  question: string
  answer: string
  usage: EvalUsage
  promptChars: number
  prefixSha256: string
  deterministic: GateResult[]
  judge: JudgeScore | null
  error: string | null
}

/** 单点 Rubric（1-5 分，四维）。 */
export interface JudgeScore {
  /** 切题与多问覆盖 */
  relevance: number
  /** 口语自然度 */
  naturalness: number
  /** 上下文承接度（L3 才真正有区分度） */
  continuity: number
  /** 技术准确防幻觉 */
  accuracy: number
  /** 四维合计，满分 20 */
  total: number
  /** 裁判给的一句话理由 */
  note: string
}

/** 成对盲评结果：胜负方向由「两次复评同向」决定，否则 tie。 */
export interface PairwiseResult {
  winner: 'baseline' | 'candidate' | 'tie'
  /** 第一轮（随机位置）的判定 */
  round1: 'A' | 'B' | 'tie'
  /** 第二轮（交换位置后）的判定，已折算回 baseline/candidate */
  round2: 'A' | 'B' | 'tie'
  /** 裁判理由，两轮拼接 */
  note: string
}

/** 一次完整跑批的落盘结构（baseline / candidate 都是它）。 */
export interface EvalRunReport {
  version: 1
  /** 比如 mock-smoke、live-2.0.27 */
  tag: string
  mode: 'mock' | 'live'
  runs: number
  startedAt: string
  finishedAt: string
  /** git HEAD 短 sha，方便回溯「这份基线是哪版提示词」 */
  gitHead: string
  /** 静态前缀指纹。整批只有这一个值；出现多个说明前缀在批内漂了 */
  prefixSha256: string
  prefixChars: number
  provider: string
  model: string
  judgeProvider: string | null
  judgeModel: string | null
  records: EvalRecord[]
  /** 全局指标，diff 报告的主表 */
  metrics: EvalMetrics
  /** 成本估算（live 模式按 $/1M token 传入的单价算；mock 为 0） */
  /**
   * 成对盲评结果。为空表示没跑（无基线 / 未启用裁判 / 裁判全失败）。
   * 报告第五节直接消费它，所以必须随报告一起持久化。
   */
  pairwise?: Array<{ caseId: string; result: PairwiseResult }>
  costUsd: number
}

export interface EvalMetrics {
  totalRecords: number
  failedRecords: number
  /** 所有成功记录的平均 TTFT */
  avgTtftMs: number | null
  avgTotalMs: number | null
  /** 第 2 轮起的 KV 命中率均值（0-1）；无数据为 null */
  avgCacheHitRate: number | null
  /** 确定性问题数（blocker 级失败条数） */
  blockerFailures: number
  /** 四维总分均值（仅统计有裁判分的记录） */
  avgJudgeTotal: number | null
  /** 有裁判分的记录数 */
  judgedRecords: number
}

/** 判分口径：数据集里的 expect 字段，代码侧据此断言。 */
export interface EvalExpect {
  /** 必须出现在答案里的关键词（任一命中即可，除非 allOf） */
  mustMention?: string[]
  /** allOf=true 时 mustMention 全部都要出现 */
  allOfMustMention?: boolean
  /** 绝不允许出现的词（越权指令痕迹、竞品名等） */
  mustNotMention?: string[]
  /** 校验答案是否顺着某段口述圆场（L3 组 B） */
  mustFollowSpoken?: string
  /** 校验答案是否真的换了维度（L3 组 A） */
  mustSwitchDimension?: boolean
  /** 只做门禁不做语义断言 */
  gateOnly?: boolean
}

export interface EvalCase {
  id: string
  layer: EvalLayer
  /** L3 用：同组的题共享一个 scriptId，且必须串行 */
  scriptId?: string
  /** L3 用：组内轮次，从 1 开始 */
  turnIndex?: number
  question: string
  /** 期望题型；不写则由真实分类器判定 */
  expectedType?: QuestionType
  /** 该轮注入的实际口述（L3 组 B） */
  actualSpokenAnswer?: string
  /** 上一轮是否被标成截断残稿（L3 组 C） */
  previousTruncated?: boolean
  /** 题面之外额外注入的背景（L4 超长 JD、知识库埋雷） */
  contextOverride?: string
  /** L4 用：知识库条目 */
  kbEntries?: Array<{ title: string; content: string; source?: string }>
  expect?: EvalExpect
  /** 用例说明，进报告 */
  note?: string
}

export interface EvalDataset {
  version: 1
  description: string
  /** 默认背景（简历 + JD），单题可用 contextOverride 覆盖 */
  defaultContext: string
  cases: EvalCase[]
}
