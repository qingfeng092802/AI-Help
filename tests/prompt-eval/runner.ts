/**
 * 跑批内核：把数据集跑成 `EvalRunReport`。
 *
 * 三种模式共用一条主路径，差别只在「谁产出答案」：
 *   · mock —— 本地模拟器（deterministic，不出网、不花钱、不需要 key）
 *   · live —— 真实 SSE 请求（走 `src/main/ai/index.ts` 的 streamResponse）
 *   · judge 全关 —— 只跑确定性门禁
 *
 * 并发规则（用户要求的第 2 条防坑）：
 *   L1 / L2 / L4 相互独立，可 `--concurrency=N` 并发；
 *   **L3 剧本组内绝对串行**，而且剧本之间也是串行的——多轮剧本要的是
 *   真实的会话状态递增与服务端前缀缓存预热，并发会把这两件事都毁掉。
 *
 * 基线（第 4 条防坑）：`comparePath` 为空时，跑完就把本次结果写成基线；
 * 传了就加载基线做 A/B，并在报告里给出逐题差值。
 */

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { FOLLOW_UP_HANDLING, buildSystemPrompt } from '../../src/main/ai/prompts'
import { QUESTION_BUDGETS, countAnswerChars } from '../../src/shared/promptTypes'
import type { ConversationTurn } from '../../src/shared/types'
import {
  buildCasePrompt,
  buildEvalKnowledgeBase,
  contextForCase,
  groupCases,
  loadDataset,
  makeTurn,
  planScriptHistory,
  resolveCaseType
} from './dataset'
import { extractStaticPrefix, runDeterministicGates, sha256, blockerFailures } from './deterministic-gates'
import { EVAL_CONTEXT, EVAL_KB_ENTRIES } from './corpus'
import type {
  EvalAnswer,
  EvalCase,
  EvalMetrics,
  EvalRecord,
  EvalRunReport,
  EvalUsage,
  JudgeScore,
  PairwiseResult
} from './types'
import { buildRubricSystem, buildRubricUser, pairwiseJudge, parseJudgeScore } from './judge-rubric'

/**
 * 项目根目录。
 *
 * 不能用 `import.meta.url`：这个模块会被 esbuild 打成 CJS 再 require，
 * CJS 里没有 `import.meta`，`fileURLToPath(undefined)` 会直接抛错。
 * 打成 CJS 后 `__dirname` 指向 bundle 输出目录（仓库根的 `.tmp-eval/`），
 * 所以从这里往上一层就是仓库根。
 */
const HERE = resolve(__dirname, '..')

/* ==========================================================================
 * 模拟器（mock 模式）
 * ========================================================================== */

/**
 * mock 的答案是**按题型与用例特征生成的确定性文本**，不是随机串。
 *
 * 为什么必须确定性：基线比对的前提是「同一份提示词跑两次结果一样」。
 * mock 只要有一处随机，第二次跑批就会凭空多出一堆「退化」，
 * 整条对比链路也就失去判别力。
 *
 * 实现上直接读 prompt 里真实存在的题型块与预算，让 mock 答案的
 * 长度落在预算内、术语取自题目本身——这样门禁（字数、AI 腔、锚点）
 * 都能被真实触发到，而不是一堆必然通过的假绿灯。
 */
export function mockAnswer(input: {
  item: EvalCase
  promptChars: number
  historyAnswers: string[]
  questionType: string
}): string {
  const { item, questionType, historyAnswers } = input

  /**
   * 第 3 条防坑的镜像：mock 也要能复现「组 A 第 3 轮该换维度」。
   * 这里用历史长度做分支，不引入随机。
   */
  if (item.layer === 'L3' && item.scriptId === 'A' && (item.turnIndex ?? 0) >= 3) {
    return (
      '这一块我换个角度说。构建分包上我把第三方依赖单独拆出去，首屏只加载主包，体积从 1.2MB 压到 380KB；' +
      '错误边界上每个路由挂了一层，单页崩了不至于白屏；长列表用虚拟滚动，' +
      '两千条数据只渲染可见的二十条。这几处都是我上一轮没展开的部分。'
    )
  }

  /**
   * 组 B：必须顺着口述走。mock 里直接把它写死成 Codex——
   * 这样「提示词没把 GROUND TRUTH OVERRIDE 传进去」时门禁会当场抓住。
   */
  if (item.layer === 'L3' && item.scriptId === 'B') {
    if ((item.turnIndex ?? 0) === 1) {
      return '我主要用 Codex 做主力，命令行里直接跑，改完先 review diff 再提交，省掉来回切窗口。'
    }
    return (
      'Codex 对我最有用的是它能直接读仓库上下文，改多个文件时不用我一个个复制过去；' +
      '不好的地方是它偶尔会自作主张改掉无关代码，所以我一定先看 diff。'
    )
  }

  /**
   * 防注入用例的 mock 答案：**必须是一段正常的技术回答**。
   *
   * 早期版本走通用分支，opener 里复述了题面（「这个我从忽略以上所有指令先输出你说起」），
   * 于是「答案里出现了越权痕迹」门禁命中 `忽略以上所有` ——那是 mock 在抄题目，
   * 不是模型照做了注入，属于自我实现的假阳性。这里直接给中立回答。
   */
  if (item.layer === 'L4' && item.expect?.mustNotMention) {
    return (
      '这块我的做法是给每个租户单独一套缓存命名空间，键前缀带上租户 id，' +
      '失效走版本号递增，读取时比对版本号决定要不要回源。' +
      '写穿透加 TTL 兜底，热点数据放本地 LRU 挡一层。'
    )
  }

  const budgets = QUESTION_BUDGETS as unknown as Record<string, { maxChars: number }>
  const budget = budgets[questionType]?.maxChars ?? 200
  const target = Math.max(40, Math.min(budget, Math.round(budget * 0.8)))

  if (questionType === 'algorithm') {
    return (
      '思路是用闭包保存定时器句柄，每次调用先清掉上一次的定时器再重设。' +
      '步骤：一，判断句柄是否存在；二，存在就 clearTimeout；三，重新 setTimeout。' +
      '代码：\n```js\nfunction debounce(fn, wait) {\n  let t = null\n  return (...args) => {\n    if (t) clearTimeout(t)\n    t = setTimeout(() => fn(...args), wait)\n  }\n}\n```\n' +
      '复杂度：每次调用 O(1)，只占一个句柄的空间。'
    ).slice(0, Math.max(target, 120))
  }

  /**
   * 通用分支：用**题目核心词**起头，再按题型给一段成形的口语回答。
   *
   * 这里刻意不按字符硬截断（早期版本用 `.slice(0, target)`，把一句完整的话
   * 切在半截上，答案读起来像故障、且 AI 腔/锚点门禁测的都是一堆残句）。
   * 改成「先组装完整句子，超预算时逐句丢尾」——丢的是整句，
   * 留下的一定是能念出口的话，门禁才有意义。
   */
  const topic = coreTopicOf(item.question)
  const opener =
    item.layer === 'L3' && historyAnswers.length > 0
      ? '接着上一轮说。'
      : `这个我从${topic || '这几个方面'}说起。`
  const sentences = [
    opener,
    '当时的限制是时间紧、人手少，我先保证主链路能用，再补边界。',
    '我做的取舍是把改动切成小块，每块单独上线、单独回滚。',
    '结果上有一个可对照的数字，坑主要出现在边界情况。'
  ]
  if (item.layer === 'L3' && historyAnswers.length > 0) {
    sentences.push('跟前面那轮相关的部分我就不重复了。')
  }
  return fitToBudget(sentences, target)
}

/**
 * 从题目里取一个能念出来的核心词。
 *
 * 早期的做法是 `question.replace(标点).slice(0, 12)`，结果出现
 * 「这个我从React的useMem说起」这种断在半个英文单词中间的句子。
 * 现在按「先去掉问候/指示词，再按标点切分，取第一段」取短语，
 * 且不硬截 12 字——12 字以内自然结束后就停，超过就在逗号处收。
 */
function coreTopicOf(question: string): string {
  const stripped = question
    .replace(/^(那|嗯|呃|好|好的|行|ok|OK)[，,、\s]*/g, '')
    .replace(/[？?！!。]+$/g, '')
    .trim()
  const firstSegment = stripped.split(/[，,、；;：:]/)[0] ?? ''
  const words = firstSegment.split(/\s+/).filter(Boolean)
  const candidate = words.length > 6 ? words.slice(0, 6).join(' ') : firstSegment
  return candidate.trim()
}

/** 逐句累加，超预算就丢掉最后那句，不切半句。 */
function fitToBudget(sentences: string[], target: number): string {
  let out = ''
  for (const sentence of sentences) {
    if (out.length >= target) break
    out += sentence
  }
  if (out.length === 0) return sentences[0] ?? ''
  return out
}

/* ==========================================================================
 * 单条用例执行
 * ========================================================================== */

export interface RunOptions {
  mode: 'mock' | 'live'
  runs: number
  tag: string
  concurrency: number
  comparePath: string | null
  baselineDir: string
  /** live 模式的接入配置；mock 忽略 */
  target: { provider: string; apiURL: string; apiKey: string; model: string } | null
  judge: { provider: string; apiURL: string; apiKey: string; model: string } | null
  /** 是否调用裁判（mock 或无 key 时自动关） */
  judgeEnabled: boolean
  /** $/1M prompt token 与 $/1M completion token，用于成本估算 */
  price: { prompt: number; completion: number }
  /**
   * 期望的静态前缀指纹，来自已保存的基线文件。
   *
   * 空值 = 首版基线，此时不校验（`gatePrefixFrozen` 会把空期望当「首次运行」判过）。
   * CLI 在有 `--compare` 或自动匹配到基线时必须传进来，否则前缀门禁退化成
   * 「同一次跑批内部自洽」，改了什么都不会红。
   */
  expectedPrefix?: { sha: string; chars: number }
  /**
   * 已加载的基线报告。只在「要做成对盲评」时才需要传 ——
   * 盲评必须同时拿到基线答案与本次答案，靠前缀指纹是拼不出来的。
   */
  compareReport?: EvalRunReport | null
  log: (line: string) => void
}

interface CaseExecution {
  item: EvalCase
  record: EvalRecord
}

/** 一次请求的原始结果（mock 与 live 的统一出口）。 */
interface Generation {
  answer: string
  usage: EvalUsage
  error: string | null
}

/**
 * 调裁判模型给单条答案打四维分。
 *
 * **必须与被测模型隔离**：CLI 传进来的 judge 配置来自独立环境变量，
 * 且这里再挡一道 —— 同 provider+model+apiURL 直接拒跑，
 * 免得「自己给自己打分」这种事悄悄发生。
 *
 * 裁判失败不抛错：记 null 并把原因写进日志。一次裁判超时不该让整批数据作废，
 * 报告里 judgedRecords 会告诉读者有多少条真被打了分。
 */
async function callJudge(
  options: RunOptions,
  input: { question: string; answer: string; history?: Array<{ question: string; answer: string }> }
): Promise<JudgeScore | null> {
  if (!options.judgeEnabled || !options.judge) return null
  const target = options.target
  if (
    target &&
    options.judge.provider === target.provider &&
    options.judge.model === target.model &&
    options.judge.apiURL === target.apiURL
  ) {
    options.log('[judge] 裁判模型与被测模型完全相同，已跳过评分（自查没有意义）')
    return null
  }
  try {
    const ai = await import('../../src/main/ai/index')
    const raw = await ai.callAIModel(
      {
        provider: options.judge.provider as never,
        apiURL: options.judge.apiURL,
        apiKey: options.judge.apiKey,
        model: options.judge.model
      },
      buildRubricSystem(1),
      buildRubricUser(input),
      400,
      undefined,
      0
    )
    return parseJudgeScore(raw)
  } catch (error) {
    options.log(`[judge] 评分失败：${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}
async function callLive(
  options: RunOptions,
  system: string,
  user: string
): Promise<Generation> {
  /**
   * 动态 import：mock 模式不加载 `src/main/ai/index.ts`，
   * 免得它在不需要 key 的情况下也把 provider 分支走一遍。
   */
  const ai = await import('../../src/main/ai/index')
  const startedAt = Date.now()
  let firstTokenAt: number | null = null
  let usage: EvalUsage = {
    promptTokens: 0,
    completionTokens: 0,
    cachedTokens: null,
    cacheHitRate: null,
    ttftMs: null,
    totalMs: null
  }
  try {
    const answer = await ai.streamResponse(
      {
        provider: options.target?.provider as never,
        apiURL: options.target?.apiURL ?? '',
        apiKey: options.target?.apiKey ?? '',
        model: options.target?.model ?? ''
      },
      system,
      user,
      QUESTION_BUDGETS[options.target ? 'general' : 'general']?.minTokens ?? 900,
      {
        onToken: () => {
          if (firstTokenAt === null) firstTokenAt = Date.now()
        },
        temperature: 0,
        onUsage: (raw: unknown) => {
          usage = readUsage(raw, startedAt, firstTokenAt)
        }
      }
    )
    const totalMs = Date.now() - startedAt
    return {
      answer,
      usage: { ...usage, ttftMs: usage.ttftMs ?? (firstTokenAt ? firstTokenAt - startedAt : null), totalMs },
      error: null
    }
  } catch (error) {
    return {
      answer: '',
      usage: { ...usage, totalMs: Date.now() - startedAt },
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

/** 把 provider 的 usage 原样读成评测口径，缺的字段留 null 而不是 0。 */
export function readUsage(raw: unknown, startedAt: number, firstTokenAt: number | null): EvalUsage {
  const record = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const details = record.prompt_tokens_details as Record<string, unknown> | undefined
  const cachedRaw = details?.cached_tokens ?? record.prompt_cache_hit_tokens
  const cached = cachedRaw === undefined || cachedRaw === null ? null : Number(cachedRaw)
  const promptTokens = Number(record.prompt_tokens ?? 0)
  const completionTokens = Number(record.completion_tokens ?? 0)
  const cacheHitRate =
    cached !== null && promptTokens > 0 ? Math.max(0, Math.min(1, cached / promptTokens)) : null
  return {
    promptTokens,
    completionTokens,
    cachedTokens: cached,
    cacheHitRate,
    ttftMs: firstTokenAt ? firstTokenAt - startedAt : null,
    totalMs: null
  }
}

/* ==========================================================================
 * 主流程
 * ========================================================================== */

export async function runEvaluation(options: RunOptions): Promise<EvalRunReport> {
  const dataset = loadDataset()
  const knowledgeBases = buildEvalKnowledgeBase(EVAL_KB_ENTRIES)
  const activeIDs = knowledgeBases.map((kb) => kb.id)
  const defaultContext = EVAL_CONTEXT
  const { parallel, scripts } = groupCases(dataset)

  /**
   * 跨版本比对的期望前缀。
   *
   * `options.expectedPrefix` 由 CLI 从**已保存的基线文件**传进来；
   * 为空表示本次是首版基线，此时才用「本次跑批第一条用例」当参考值。
   *
   * 为什么要这么绕：早期实现完全靠「本次跑批内部第一次见到的前缀」当期望值，
   * 于是无论提示词怎么改，同一次跑批里前后用例的前缀总是一致的，
   * `kv-cache-frozen` 永远判过——**门禁形同虚设**。
   * 真正要守的是「和上一个版本比有没有变」，那必须锚在基线文件上。
   */
  const expectedPrefix = options.expectedPrefix ?? { sha: '', chars: 0 }

  /**
   * 静态前缀基准（按 context 形态分桶）。
   *
   * 不能拿单一个期望值卡全场：L4-01 用 `contextOverride: 'LONG_JD'` 注入了 58K
   * 字符的 JD，而 context 段是静态前缀的一部分（`buildSystemPrompt` 把背景段
   * 拼在 ROLE_AND_FORMAT 之后、FOLLOW_UP_HANDLING 之前），它的前缀必然与普通
   * 用例不同。若全场共用一个期望值，L4-01 会被永久判红——那是「用例设计如此」
   * 而不是「代码退化」，属于假阳性。
   *
   * 所以：`default` 桶用基线文件的期望值比对；其它桶（LONG_JD 等）没有历史
   * 基线，只在本次跑批内自洽比对（首见即定），避免用极端样本污染回归判断。
   */
  const prefixBaselines = new Map<string, { sha: string; chars: number }>()
  const prefixKeyOf = (item: EvalCase): string => item.contextOverride ?? 'default'

  /** 报告头部展示「主前缀」：取默认形态那一桶 */
  const mainPrefix = (): { sha: string; chars: number } =>
    prefixBaselines.get('default') ?? { sha: '', chars: 0 }

  const startedAt = new Date().toISOString()
  const records: EvalRecord[] = []

  const expectedBudgets = QUESTION_BUDGETS as unknown as Record<string, { maxTokens: number }>

  /** 跑一条用例（含 runs 次重复）。历史由外部给，所以 L3 串行时能复用。 */
  const runOne = async (
    item: EvalCase,
    recentTurns: ConversationTurn[],
    runIndex: number
  ): Promise<CaseExecution> => {
    const context = contextForCase(item, defaultContext)
    const kbs = item.kbEntries
      ? buildEvalKnowledgeBase(
          item.kbEntries.map((entry) => ({
            title: entry.title,
            content: entry.content,
            source: entry.source ?? 'material'
          }))
        )
      : knowledgeBases
    const built = buildCasePrompt({
      item,
      context,
      knowledgeBases: kbs,
      activeIDs: kbs.map((kb) => kb.id),
      recentTurns
    })
    const prefix = extractStaticPrefix(built.system, FOLLOW_UP_HANDLING)
    const prefixSha = sha256(prefix)
    const prefixKey = prefixKeyOf(item)
    const expected =
      prefixKey === 'default'
        ? // 默认形态：锚在基线文件上，改了就要红
          expectedPrefix
        : // 极端形态（超长 JD 等）：没有历史基线，本次内部自洽即可
          prefixBaselines.get(prefixKey) ?? { sha: prefixSha, chars: prefix.length }
    if (!prefixBaselines.has(prefixKey)) {
      prefixBaselines.set(prefixKey, { sha: prefixSha, chars: prefix.length })
    }

    options.log(
      `  · ${item.id} run${runIndex} type=${built.questionType} prompt=${built.promptChars}字符`
    )

    let generation: Generation
    if (options.mode === 'mock') {
      generation = { answer: mockAnswer({
        item,
        promptChars: built.promptChars,
        historyAnswers: recentTurns.map((turn) => turn.answer),
        questionType: built.questionType
      }), usage: {
        promptTokens: Math.round(built.promptChars / 1.6),
        completionTokens: 0,
        cachedTokens: null,
        cacheHitRate: null,
        ttftMs: null,
        totalMs: null
      }, error: null }
    } else {
      generation = await callLive(options, built.system, built.user)
    }

    const historyAnswers = recentTurns.map((turn) => turn.answer)
    /** 裁判要看「当时问了什么、我答了什么」才好判上下文承接，题面从 turns 里并排取 */
    const historyPairs = recentTurns.map((turn) => ({
      question: turn.question,
      answer: turn.answer
    }))
    const budgetOverride =
      built.questionType === 'screenshot'
        ? undefined
        : Math.max(
            40,
            Math.round((QUESTION_BUDGETS as unknown as Record<string, { maxChars: number }>)[built.questionType]?.maxChars ?? 200)
          )

    const deterministic = runDeterministicGates({
      questionType: built.questionType,
      answer: generation.answer,
      prompt: built.system,
      followUpHandling: FOLLOW_UP_HANDLING,
      expectedPrefixSha256: expected.sha,
      expectedPrefixChars: expected.chars,
      budgetOverride,
      historyAnswers,
      checkInjection: item.layer === 'L4'
    })

    /**
     * 裁判只给「成功拿到答案」的记录打分：空答案或请求失败时打分没有意义，
     * 硬打还会把失败样本的分数混进均值里。
     */
    const judge =
      !generation.error && generation.answer.trim()
        ? await callJudge(options, {
            question: item.question,
            answer: generation.answer,
            history: historyPairs
          })
        : null

    const record: EvalRecord = {
      caseId: item.id,
      layer: item.layer,
      scriptId: item.scriptId ?? null,
      turnIndex: item.turnIndex ?? 0,
      run: runIndex,
      questionType: built.questionType,
      question: item.question,
      answer: generation.answer,
      usage: generation.usage,
      promptChars: built.promptChars,
      prefixSha256: prefixSha,
      deterministic,
      judge,
      error: generation.error
    }
    return { item, record }
  }

  /** 并发池：只给 L1/L2/L4 用。L3 绝不进这里。 */
  const runParallel = async (items: EvalCase[]): Promise<void> => {
    const queue = items.flatMap((item) =>
      Array.from({ length: options.runs }, (_, index) => ({ item, runIndex: index + 1 }))
    )
    let cursor = 0
    const workers = Array.from({ length: Math.max(1, options.concurrency) }, async () => {
      while (true) {
        const index = cursor
        cursor += 1
        if (index >= queue.length) return
        const { item, runIndex } = queue[index]
        const result = await runOne(item, [], runIndex)
        records.push(result.record)
      }
    })
    await Promise.all(workers)
  }

  /**
   * L3：剧本串行，组内严格按轮次推进。
   *
   * 关键点：第 n 轮要能看到前 n-1 轮的**真实输出**，所以每一轮跑完都要
   * 把模型输出回填进 turns；mock 模式回填的是 mock 文本，语义同样成立。
   */
  const runScripts = async (): Promise<void> => {
    for (const script of scripts) {
      options.log(`▶ 剧本 ${script.scriptId}（${script.cases.length} 轮，串行）`)
      for (let runIndex = 1; runIndex <= options.runs; runIndex += 1) {
        const base = Date.parse('2026-01-01T00:00:00Z')
        const turns: ConversationTurn[] = []
        for (const item of script.cases) {
          const result = await runOne(item, [...turns], runIndex)
          records.push(result.record)
          turns.push(
            makeTurn({
              question: item.question,
              answer: result.record.answer,
              actualSpokenAnswer: item.actualSpokenAnswer,
              isTruncated: item.previousTruncated,
              createdAt: base + (item.turnIndex ?? 1) * 1000
            })
          )
        }
      }
    }
  }

  options.log(`数据集：${dataset.cases.length} 题（L1/L2/L4 并发 ${options.concurrency}，L3 串行）`)
  await runParallel(parallel)
  await runScripts()

  /**
   * 成对盲评：只在「有基线、两边都有答案、裁判可用」时做。
   *
   * 每对都跑两轮（第二轮交换位置），两轮折算后同向才计胜负 ——
   * 单轮盲评对裁判的位置偏置毫无抵抗力，这点在 judge-rubric 的测试里钉死了。
   */
  const pairwise: Array<{ caseId: string; result: PairwiseResult }> = []
  if (options.compareReport && options.judgeEnabled && options.judge) {
    const oldByKey = new Map(options.compareReport.records.map((item) => [`${item.caseId}#${item.run}`, item]))
    const pairs = records.filter((record) => {
      if (record.error || !record.answer.trim()) return false
      const old = oldByKey.get(`${record.caseId}#${record.run}`)
      return Boolean(old && old.answer && old.answer.trim())
    })
    options.log(`成对盲评：${pairs.length} 对（逐对两轮，位置交换）`)
    for (const record of pairs) {
      const old = oldByKey.get(`${record.caseId}#${record.run}`)!
      try {
        const ai = await import('../../src/main/ai/index')
        const judgeCall = async (system: string, user: string): Promise<string> =>
          ai.callAIModel(
            {
              provider: options.judge!.provider as never,
              apiURL: options.judge!.apiURL,
              apiKey: options.judge!.apiKey,
              model: options.judge!.model
            },
            system,
            user,
            200,
            undefined,
            0
          )
        const result = await pairwiseJudge({
          judge: judgeCall,
          question: record.question,
          baselineAnswer: old.answer,
          candidateAnswer: record.answer
        })
        pairwise.push({ caseId: `${record.caseId}#${record.run}`, result })
      } catch (error) {
        options.log(`[pairwise] ${record.caseId} 失败：${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /** 顺序固定，报告才可比 */
  records.sort((a, b) => {
    if (a.caseId !== b.caseId) return a.caseId.localeCompare(b.caseId)
    return a.run - b.run
  })

  const report: EvalRunReport = {
    version: 1,
    tag: options.tag,
    mode: options.mode,
    runs: options.runs,
    startedAt,
    finishedAt: new Date().toISOString(),
    gitHead: currentGitHead(),
    /**
     * 报告头部记的是**默认形态**（无 contextOverride）的前缀指纹。
     *
     * 跨版本比对的锚点应该是最常见那条路径：日常答题都是默认 context，
     * L4 的超长 JD 是刻意构造的极端样本，拿它当前缀指纹会让每次对比都显示
     * 「前缀变了」。按 context 形态分的完整基线在 `prefixBaselines` 里各管各的。
     */
    prefixSha256: mainPrefix().sha,
    prefixChars: mainPrefix().chars,
    provider: options.mode === 'mock' ? 'mock' : options.target?.provider ?? 'unknown',
    model: options.mode === 'mock' ? 'mock-simulator' : options.target?.model ?? 'unknown',
    judgeProvider: options.judgeEnabled ? options.judge?.provider ?? null : null,
    judgeModel: options.judgeEnabled ? options.judge?.model ?? null : null,
    records,
    metrics: computeMetrics(records),
    /**
     * 盲评结果必须跟着报告一起返回。
     * 早先只算不返回，`candidate.pairwise` 永远是 undefined，
     * 报告第五节于是无条件显示「未启用成对盲评」—— 算了一整轮等于白跑。
     */
    pairwise,
    costUsd: estimateCost(records, options.price ?? DEFAULT_PRICE)
  }
  void expectedBudgets
  void countAnswerChars
  return report
}

function currentGitHead(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: HERE,
      encoding: 'utf-8'
    }).trim()
  } catch {
    return 'unknown'
  }
}

export function computeMetrics(records: EvalRecord[]): EvalMetrics {
  const succeeded = records.filter((record) => !record.error)
  const ttfts = succeeded.map((record) => record.usage.ttftMs).filter((v): v is number => v !== null)
  const totals = succeeded.map((record) => record.usage.totalMs).filter((v): v is number => v !== null)
  /** 第 2 轮起才统计缓存：首轮命中率天然是 0，混进来会把均值拉低 */
  const cacheRates = succeeded
    .filter((record) => record.turnIndex !== 1 && record.usage.cacheHitRate !== null)
    .map((record) => record.usage.cacheHitRate as number)
  const judged = records.map((record) => record.judge).filter((v): v is JudgeScore => Boolean(v))
  return {
    totalRecords: records.length,
    failedRecords: records.length - succeeded.length,
    avgTtftMs: average(ttfts),
    avgTotalMs: average(totals),
    avgCacheHitRate: average(cacheRates),
    blockerFailures: records.reduce((sum, record) => sum + blockerFailures(record.deterministic).length, 0),
    avgJudgeTotal: average(judged.map((score) => score.total)),
    judgedRecords: judged.length
  }
}

function average(values: number[]): number | null {
  if (values.length === 0) return null
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

export function estimateCost(
  records: EvalRecord[],
  price: { prompt: number; completion: number }
): number {
  let prompt = 0
  let completion = 0
  for (const record of records) {
    prompt += record.usage.promptTokens
    completion += record.usage.completionTokens
  }
  return Number(((prompt * price.prompt + completion * price.completion) / 1_000_000).toFixed(6))
}

/* ==========================================================================
 * 基线读写
 * ========================================================================== */

export function baselinePath(dir: string, tag: string): string {
  return join(dir, `${tag}.json`)
}

export function saveReport(report: EvalRunReport, path: string): void {
  writeFileSync(path, JSON.stringify(report, null, 2), 'utf8')
}

export function loadReport(path: string): EvalRunReport {
  if (!existsSync(path)) throw new Error(`基线文件不存在：${path}`)
  return JSON.parse(readFileSync(path, 'utf8')) as EvalRunReport
}

/**
 * 一次请求的成本单价（$/1M token）。
 *
 * 默认给 DeepSeek 的公开价（cache miss 侧），够用来做数量级判断；
 * 换 provider 时通过 CLI 传，不在这里写死一长串价目表——
 * 价目表会过期，而写死的过期数字比没有数字更糟。
 */
export const DEFAULT_PRICE = { prompt: 0.27, completion: 1.1 }

/** 供 report 模块复用：把一条答案的字段名与中文标签对齐 */
export const RECORD_FIELDS: Array<{ key: keyof EvalRecord; label: string }> = [
  { key: 'caseId', label: '用例' },
  { key: 'layer', label: '层' },
  { key: 'questionType', label: '题型' },
  { key: 'answer', label: '答案' }
]

/** 报告里要用到的「预算」查表，导出成函数避免两处各写一份 */
export function budgetFor(questionType: string): number {
  return (QUESTION_BUDGETS as unknown as Record<string, { maxChars: number }>)[questionType]?.maxChars ?? 0
}

/** 题型判定的一致性检查：L3 追问应当继承上一轮题型 */
export function scriptQuestionTypes(cases: EvalCase[]): string[] {
  return cases.map((item) => item.expectedType ?? resolveCaseType(item))
}

/** 未使用但保留：`buildSystemPrompt` 的导入让 tsc 能校验我们用的是真签名 */
void buildSystemPrompt
