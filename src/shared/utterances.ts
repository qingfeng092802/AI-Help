/**
 * 转写片段合并与内容判定。
 *
 * 两个问题分开处理：
 *  1. **合并**：火山服务端的 VAD 会在检测到停顿时就把当前这段定稿（end_window_size=900ms），
 *     面试官说话中间一个换气/卡顿，一句话会被切成两三条。`isCompleteUtterance` 负责
 *     判断"这句看起来说完了没有"，由渲染层配合静默窗口决定什么时候真正提问。
 *  2. **过滤**：ASR 会把「嗯」「对」「OK」这类应答词也定稿成一句。如果照单全收，
 *     一个「嗯」就会触发一整段自我介绍（2026-10-18 的真实场次里发生了 24 次）。
 *     `classifyUtterance` 负责判断"这句话值不值得问 AI"。
 */

/**
 * 判定一句是不是「说完了」。
 *
 * 注意：这条规则**不能**单独用来决定是否提问。火山给每条定稿都会自动加标点，
 * 所以被切断的碎片同样以「。」结尾 —— 真实场次里 96 条转写有 68 条因此被当成
 * 完整句立即提问。真正的提问时机由渲染层的静默窗口决定。
 */
const SENTENCE_END = /[。．.？！?!]\s*[”"’'』」）)】\]]?\s*$/

export function isCompleteUtterance(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  return SENTENCE_END.test(trimmed)
}

/* ==========================================================================
 * 内容判定：这句话值不值得问 AI
 * ========================================================================== */

const PUNCT = /[\s。．.，,、！!？?；;：:…~～"'“”‘’（）()【】\[\]《》<>—\-]/g

/** 整句只有这些词 → 纯应答，不构成问题 */
const FILLER =
  /^(嗯+|哦+|噢+|啊+|呀+|哈+|对+|行+|好+|是+|ok|okay|明白|收到|可以|没问题|喂|在|在的|是的|对的|挺好|不错|谢谢|辛苦了)$/i

/** 疑问 / 请求信号：短句必须命中其一才允许提问 */
const ASK_MARK =
  /(吗|呢|吧|什么|啥|怎么|怎样|为什么|为啥|哪些|哪个|哪块|哪一|多少|如何|是不是|能不能|可不可以|会不会|有没有|对不对|讲讲|说说|介绍|解释|聊聊|谈谈|展开|描述|举例|区别|原理|思路|看法|意见|评价|用过|做过|学过|继续|接着|往下|然后呢|说一下|讲一下)/

/** 薪资信号：允许「11K左右」这种 6 字短答通过（配合 ASR 纠错 11克→11K） */
const SALARY = /(薪|工资|待遇|期望|\d+\s*[Kk]|[0-9一二三四五六七八九十]+\s*万)/

const CLOSING = /(先聊到这|今天就到这|先到这里|面试结束|结束了|等通知|再见|拜拜|谢谢|辛苦了)/
const GREETING = /^(喂|您好|你好|能听到|听得到|听得到吗|能听见)/

/** 有效字数下限（去标点、去语气词后） */
const MIN_ASK_CORE = 2

/**
 * 短句豁免线：≤ 该长度且没有疑问信号 → 视为无提问意图。
 *
 * 取 9 是拿真实数据标定的：本场被这条规则拦下的是「材料学」「传热学」「联调」
 * 「11克左右」「没有实习哈」这类点题/附和，下一句面试官都会完整复述；
 * 而「物理呢？」「数学怎么样？」「专业课都有啥？」这些真问题靠疑问词全部保留。
 */
const SHORT_CORE = 9

/**
 * 以问号结尾且有效字数达到这个值，才可以立即提问（不等待静默窗口）。
 * 低于它的问句（「物理呢？」）继续等一会儿，避免和后半句被拆成两次提问。
 *
 * 2026-10-23 从 10 降到 6：真实日志里「你都做过什么项目？」（8 字 + 问号）
 * 明明是一句完整的话，却因为差 2 个字白等 1200ms。
 */
export const IMMEDIATE_QUESTION_MIN = 6

/**
 * 「像一句话」的标记词：请、介绍、说说、什么、怎么……
 *
 * 句号结尾的转写默认是**可能还要接**的（ASR 常把一句话拆成两段），
 * 只有句子里本来就有请求或疑问的骨架时，才敢直接提问。
 * 用白名单而不是「长度够了就算」——「我觉得这个方案可以。」这种陈述句
 * 后面往往还跟着半句，提前提问会把话截断。
 */
const ASK_SHAPE =
  /(吗|呢|什么|怎么|怎样|为什么|为何|如何|哪|多少|几个|是否|是不是|有没有|能不能|可不可以|请|介绍|说说|讲讲|聊聊|谈谈|解释|举(个|一个)?例子|对比|区别|评价|看(法|一看)|了解)/

/**
 * 渲染层静默窗口：最后一段转写之后等这么久没有新内容，才真正提问。
 *
 * 必须**大于**服务端 VAD 的 `end_window_size`（900ms），否则两条独立定稿分句
 * 天然相隔 ≥900ms，定时器总是先到期，等于没合并。留 300ms 余量应对网络抖动。
 */
export const FRAGMENT_MERGE_MS = 1200

/** 单条问题最多攒这么久，防止面试官连续说话时一直不提问 */
export const MAX_PENDING_MS = 2600

export type UtteranceVerdict =
  | { action: 'ask'; kind: 'question' | 'social'; reason: string }
  | { action: 'drop'; reason: '太短' | '语气词' | '无提问意图' }

/**
 * 只剥首尾的语气词。
 *
 * 绝不能剥「吧 / 呢 / 吗」—— 它们是疑问语气，剥掉会把「物理呢？」「也不着急吧」
 * 误判成无意图短句。这一点在真实数据上踩过。
 */
function stripFillers(core: string): string {
  let s = core
  for (let i = 0; i < 4; i += 1) {
    const next = s
      .replace(/^(嗯|哦|噢|啊|哎|唉|那|好|行|对|是|ok)+/i, '')
      .replace(/(嗯|哦|噢|啊|呀|哈)+$/g, '')
    if (next === s) break
    s = next
  }
  return s
}

/**
 * 问候后面还剩下多少「有内容的字」，就不再算纯寒暄。
 *
 * 2026-10-20 真实回放里，「你好，请做一下自我介绍。」被判成 social，
 * 系统提示词加上「一句不超过 20 字回应」，答案变成
 * 「你好，我这边准备好了，可以开始。」——开场第一题直接废掉。
 * `GREETING` 只锚定开头，而真实面试里寒暄和正题几乎总是同一句。
 */
const GREETING_TAIL_MIN = 6

/** 剥掉开头的问候语和紧随其后的标点，剩下的是「正题」 */
function stripGreeting(text: string): string {
  return text.replace(GREETING, '').replace(/^[\s，,、。.！!~～：:]+/, '')
}

/**
 * 判断一条定稿转写该不该送去提问。
 *
 * 顺序很重要：问候/收尾必须在长度判断之前（否则 1 个字的「喂」会被丢掉，
 * 候选人就显得没礼貌）；问号豁免必须在短句规则之前（否则「Python？」会被误杀）。
 */
export function classifyUtterance(raw: string): UtteranceVerdict {
  const text = String(raw ?? '').trim()
  if (!text) return { action: 'drop', reason: '太短' }

  /**
   * 只有「纯寒暄」才算 social。带正题的（「你好，请做一下自我介绍」）
   * 要继续往下走，按普通问题处理——否则 20 字的寒暄预算会把整道题压成一句客套。
   */
  if (GREETING.test(text) && stripGreeting(text).replace(PUNCT, '').length < GREETING_TAIL_MIN) {
    return { action: 'ask', kind: 'social', reason: '问候' }
  }
  if (CLOSING.test(text)) return { action: 'ask', kind: 'social', reason: '收尾' }

  const core = text.replace(PUNCT, '')
  if (core.length < MIN_ASK_CORE) return { action: 'drop', reason: '太短' }

  const body = stripFillers(core)
  if (!body || FILLER.test(body)) return { action: 'drop', reason: '语气词' }

  const endsWithQuestion = /[？?]\s*$/.test(text)
  if (
    body.length <= SHORT_CORE &&
    !ASK_MARK.test(body) &&
    !endsWithQuestion &&
    !SALARY.test(body)
  ) {
    return { action: 'drop', reason: '无提问意图' }
  }

  return { action: 'ask', kind: 'question', reason: 'ok' }
}

/** 合并后的这句话是否已经长到可以直接提问（问号 + 足够长） */
export function isImmediateQuestion(text: string): boolean {
  const trimmed = String(text ?? '').trim()
  if (!trimmed) return false
  const core = trimmed.replace(PUNCT, '')
  if (core.length < IMMEDIATE_QUESTION_MIN) return false

  // 问号结尾：几乎肯定是完整问句，直接提问
  if (/[？?]\s*$/.test(trimmed)) return true

  /**
   * 句号结尾：默认还要等静默窗口，但**带请求/疑问骨架**的句子例外。
   *
   * 2026-10-23 真实日志：面试官说「请介绍一下你自己。」，ASR 定稿后
   * 系统白等 1200ms 才提问——用户感知就是「两秒多才出答案」。
   * 这类句子结构已经完整，再等只是在等一句不会来的续话。
   *
   * 只认 `。` 不认 `，`：逗号结尾明显是半句。
   */
  if (/[。.]\s*$/.test(trimmed)) return ASK_SHAPE.test(core)

  return false
}

/* ==========================================================================
 * 重复提问检测
 * ========================================================================== */

function normalizeForCompare(text: string): string {
  return text
    .replace(PUNCT, '')
    .replace(/^(嗯|哦|噢|啊|哎|唉|那|好|行|对|是)+/, '')
    .toLowerCase()
}

function bigrams(value: string): Set<string> {
  const set = new Set<string>()
  for (let i = 0; i < value.length - 1; i += 1) set.add(value.slice(i, i + 2))
  if (value.length === 1) set.add(value)
  return set
}

/* ==========================================================================
 * 短追问 / 催促语防抖
 * ========================================================================== */

/**
 * 同一道题的时间窗。
 *
 * 2026-11-10 真实 HR 面：07:30 问「有哪些交互细节」，候选人沉默 37 秒，
 * HR 在中间补了一句「嗯，有吗？」。系统把这句当成第 19 题重新发起生成，
 * 正在读的第 18 题答案被顶走，最后只憋出「我感觉都差不多吧」。
 * 60 秒覆盖「思考停顿 + 一次催促」的完整区间，再长就该算新题了。
 */
export const SHORT_FOLLOWUP_WINDOW_MS = 60_000

/** 清洗用的句首应答词，反复剥 */
const FOLLOWUP_LEAD = /^(嗯|啊|呃|额|噢|哦|唉|哎|好的|好|那个|那|对|是)+/

/**
 * 催促语片段。用来做**整串覆盖**而不是「包含即命中」。
 *
 * 只写「包含」会误杀真问题：「嗯，为什么会喜欢他们呢？」也含「为什么」，
 * 但它是第 17 题的正经追问。整串覆盖要求每个字都属于催促片段，
 * 「会喜欢他们」剩下的部分就把它挡回去了；「物理呢？」「React 呢？」
 * 同理不会被吃掉 —— 这两句在 2026-10-18 的回放里是必须保留的真问题。
 */
const FOLLOWUP_TOKEN =
  /(有有吗|有吗|还是说没有呢|还是说没有|是吗|对吧|对吗|哪些呢|哪一些|学的哪一些|有看过哪一些|看过哪一些|比如说呢|为什么呢|怎么说|具体呢|然后呢|学的|看过|比如说|没有|具体|哪些|为什么|怎么|还是|呢|吧|啊|呀|嘛|哦|啦|吗|的|说|有|看|学|一|些|嗯)/g

/** 出现实义内容的词，一律不按催促语处理（双保险） */
const FOLLOWUP_SUBSTANTIVE =
  /(react|vue|vite|flutter|项目|源码|薪资|加班|单休|城市|到岗|产品|体验|框架|算法|性能|测试|简历|开源|前端|后端|喜欢他们|会喜欢)/i

/**
 * 判定一条转写是不是「同题催促 / 短追问」，不该新建题目卡片。
 *
 * 三条同时成立才返回 true：
 *   1. 去标点、去句首应答词后长度在 1..12 字；
 *   2. 整串都能被催促片段覆盖（没有实义残余），且不含实义名词；
 *   3. 距上一题不超过 `SHORT_FOLLOWUP_WINDOW_MS`。
 *
 * `prevQuestionTime` 传 0 表示「调用方自己保证有正在展示的答案」，
 * 此时跳过时间判定，方便单测与其它调用点复用纯文本判定。
 *
 * 调用方还必须自己确认「上一题已有答案或正在流式输出」——
 * 开局第一句就是「有吗」时没有可锁定的答案，应该照常提问。
 */
export function isShortFollowUpOrPrompt(
  rawText: string,
  prevQuestionTime = 0,
  now = Date.now()
): boolean {
  const text = String(rawText ?? '').trim()
  if (!text) return false

  let core = text.replace(PUNCT, '')
  for (let i = 0; i < 4; i += 1) {
    const next = core.replace(FOLLOWUP_LEAD, '')
    if (next === core) break
    core = next
  }
  if (!core || core.length > 12) return false
  if (FOLLOWUP_SUBSTANTIVE.test(core)) return false

  // 整串覆盖：把所有催促片段抠掉后不应剩下实义内容
  const residual = core.replace(FOLLOWUP_TOKEN, '').trim()
  if (residual) return false

  if (prevQuestionTime > 0 && now - prevQuestionTime > SHORT_FOLLOWUP_WINDOW_MS) return false
  return true
}

/**
 * 两句提问的相似度（Dice 系数，0..1）。
 *
 * 用字符二元组而不是编辑距离：中文短句里换个语序、少个主语很常见，
 * 「你先简单自我介绍一下」和「简单介绍一下你自己」二元组重合度依然很高。
 *
 * 只用来识别**近乎逐字重复**（本场 Q5 与 Q8 的答案逐字相同），
 * 语义级改写交给提示词里的「只答增量」规则。
 */
export function questionSimilarity(a: string, b: string): number {
  const x = bigrams(normalizeForCompare(a))
  const y = bigrams(normalizeForCompare(b))
  if (!x.size || !y.size) return 0
  let intersection = 0
  for (const gram of x) if (y.has(gram)) intersection += 1
  return (2 * intersection) / (x.size + y.size)
}

/**
 * 判定为「同一问题」的阈值。
 *
 * 2026-11-10 从 0.75 提到 0.88：0.75 会把「手头有没有 offer？为什么不去？」
 * 和「手头有没有 offer？」判成同一题（实测 Dice **0.783**）——后半问被整段吞掉。
 * 实测合法重复仍在阈值内：
 *   逐字重复 1.000 / 「请做一下自我介绍」vs「做一下自我介绍」0.923 /
 *   「再讲一遍你做过的项目」vs「讲一遍你做过的项目」0.941。
 * 而真正的不同问题（Q24 vs Q26、Trinity vs AgentDeck）都在 0.32 以下。
 *
 * 代价：换语序的重复（「做一下自我介绍」vs「请再做一次自我介绍」0.571）
 * 不再由这里捕获。这是可接受的——intro / project 本来就不降级成 duplicate
 * （见 `resolveQuestionType`），少判一次只会得到完整重讲，不会得到半句答案。
 */
export const DUPLICATE_THRESHOLD = 0.88

/** 疑问信号：出现「上一题没有的新疑问词」就说明这是新问题，不是复述 */
const QUESTION_MARKER =
  /(有没有|是不是|能不能|会不会|为什么|为啥|怎么|怎样|如何|什么|哪些|哪个|多少|吗|呢|吧)/g
/** 并列问句切分：问号 / 分号 / 句号都算一问 */
const CLAUSE_SPLIT = /[？?；;。！!]+/
/** 具体名词（项目名、技术名）：两题各有一个、且完全不同时不能算同一题 */
const NAMED_ENTITY = /[A-Za-z][A-Za-z0-9+#.]{1,}/g

function questionClauses(text: string): string[] {
  return String(text ?? '')
    .split(CLAUSE_SPLIT)
    .map((clause) => clause.trim())
    .filter(Boolean)
}

function questionMarkers(text: string): Set<string> {
  return new Set(String(text ?? '').match(QUESTION_MARKER) ?? [])
}

function namedEntities(text: string): Set<string> {
  return new Set(
    (String(text ?? '').match(NAMED_ENTITY) ?? []).map((entity) => entity.toLowerCase())
  )
}

export interface DuplicateVerdict {
  duplicate: boolean
  /** 与最像的那条历史问题的相似度；没有候选时为 0 */
  score: number
  /** 最像的那条历史问题原文（没命中时也填，供日志解释「差一点就撞上」） */
  matched: string
  reason: 'identical' | 'near-identical' | 'new-question' | 'different-topic' | 'no-match'
}

/**
 * 「这是不是上一题的重复提问」——比光看一个 Dice 分数严格。
 *
 * 三条硬否决（优先级高于相似度）：
 *  1. 标点清理后**完全相同** → 直接 duplicate（唯一无条件通道）；
 *  2. 当前题比命中题**多出并列问句 / 多出疑问词** → 新问题；
 *     例：「手头有没有 offer？」→「手头有没有 offer？为什么不去？」
 *  3. 两题只共享「项目 / 经历」这类壳词，具体名词不同（Trinity vs AgentDeck）
 *     → 不同题。
 *
 * `recentQuestions` 按时间正序传入，内部只看最近 3 条、从新到旧找，
 * 与 `ipc.ts` 原来的 `slice(-3).reverse()` 口径一致。
 */
export function detectDuplicateQuestion(
  current: string,
  recentQuestions: string[],
  threshold: number = DUPLICATE_THRESHOLD
): DuplicateVerdict {
  const asked = normalizeForCompare(current)
  const candidates = recentQuestions
    .slice(-3)
    .reverse()
    .map((raw) => ({
      raw,
      norm: normalizeForCompare(raw),
      score: questionSimilarity(current, raw)
    }))
  if (!asked || !candidates.length) {
    return { duplicate: false, score: 0, matched: '', reason: 'no-match' }
  }

  const exact = candidates.find((candidate) => candidate.norm === asked)
  if (exact) return { duplicate: true, score: 1, matched: exact.raw, reason: 'identical' }

  const best = candidates.reduce((left, right) => (right.score > left.score ? right : left))
  if (best.score < threshold) {
    return { duplicate: false, score: best.score, matched: best.raw, reason: 'no-match' }
  }

  const currentClauses = questionClauses(current)
  const bestClauses = questionClauses(best.raw)
  const newMarkers = [...questionMarkers(current)].filter(
    (marker) => !questionMarkers(best.raw).has(marker)
  )
  if (currentClauses.length > bestClauses.length || (currentClauses.length >= 2 && newMarkers.length)) {
    return {
      duplicate: false,
      score: best.score,
      matched: best.raw,
      reason: 'new-question'
    }
  }

  const currentEntities = namedEntities(current)
  const bestEntities = namedEntities(best.raw)
  if (
    currentEntities.size &&
    bestEntities.size &&
    [...currentEntities].every((entity) => !bestEntities.has(entity))
  ) {
    return {
      duplicate: false,
      score: best.score,
      matched: best.raw,
      reason: 'different-topic'
    }
  }

  return { duplicate: true, score: best.score, matched: best.raw, reason: 'near-identical' }
}

/**
 * 连续追问时，判定「这段答案和上一段几乎重复」的阈值。
 *
 * 2026-10-25 真实会话：连着两次「还有吗？」，两段答案的 Dice 相似度是 **0.572**
 * ——讲的是同一个批处理脚本，只换了叙述顺序。同一个话题换个角度再讲一遍，
 * 相似度大约 0.3–0.4（同一场里「自我介绍」和「项目介绍」都提到两个项目，
 * 实测 0.388），所以 0.45 能把「重复」和「相关」分开。
 *
 * 比 `DUPLICATE_THRESHOLD` 松：问题可以一字不差，答案不可能——
 * 换个开头、调个顺序，字面相似度就掉下去了，但听感上还是同一段。
 */
export const ANSWER_REPEAT_THRESHOLD = 0.45

/* ==========================================================================
 * 念稿回声检测（自己念屏幕上的答案被麦克风录回去）
 * ========================================================================== */

/**
 * 判定「这段转写是不是在念屏幕上已经有的答案」的重合比例。
 *
 * 为什么用**覆盖率**而不是 `questionSimilarity` 的 Dice 系数：
 * 念稿时转写是短片段（十几到几十字），答案是一整段（几百字）。
 * Dice = 2|A∩B| / (|A|+|B|)，分母被长答案拉大，边念边录的片段
 * 实测只有 0.1 上下，永远够不到阈值。覆盖率 = |A∩B| / |A| 才是
 * 「这段转写里有多少字是答案里出现过的」——正是要问的问题。
 */
export const ANSWER_ECHO_THRESHOLD = 0.35

/**
 * 转写有效字数下限。
 *
 * 12 字是拿真实录音标定的：低于 12 字的片段（「一周内可以到岗」这种）
 * 既可能是念稿，也可能是面试官在复述你的话；此时宁可不拦 ——
 * 漏拦一次的代价是重复生成一段答案，误拦一次的代价是**面试官的问题被吞掉**，
 * 后者严重得多。
 */
export const ANSWER_ECHO_MIN_CHARS = 12

/** 答案本身太短时不做回声判定：短答案没有「念稿」这个场景 */
const ANSWER_ECHO_MIN_ANSWER = 30

/**
 * 两段文本的字符二元组重合率（0..1）。
 *
 * **方向是单向的**：分母取 `textA` 的二元组数，也就是「A 里有多少字是 B 里出现过的」。
 * 这个口径是刻意的，换成正反平均的 Dice 会直接废掉这两个功能：
 *   · 念稿判定里 A 是十几字的转写、B 是几百字的答案，Dice 的分母被答案拉大，
 *     实测只能到 0.1 上下，永远够不到 0.35 的阈值；
 *   · 分裂判定里 A 是候选人实际说的三五句话、B 是 AI 的整段建议稿，同理。
 * 需要问的问题本来就是「A 有多少内容出自 B」，不是「两段有多像」。
 */
export function calcBigramOverlap(textA: string, textB: string): number {
  const a = normalizeForCompare(textA)
  const b = normalizeForCompare(textB)
  if (!a || !b) return 0
  const gramsA = bigrams(a)
  const gramsB = bigrams(b)
  if (!gramsA.size) return 0
  let hit = 0
  for (const gram of gramsA) if (gramsB.has(gram)) hit += 1
  return hit / gramsA.size
}

/**
 * 这段 ASR 转写是不是在复述屏幕上的答案。
 *
 * 命中即静默丢弃 —— 不新建题目、不清屏、不刷新主视图，只在诊断日志留一行。
 * 这是 2026-11-11 真实场次里最致命的一个循环：候选人照着答案念 → 麦克风
 * 收回去 → 系统当成新问题 → 生成一段几乎一样的答案 → 候选人接着念 →
 * 无限续杯，一场面试烧掉几万 token，而且屏幕上永远在刷新，根本没法读。
 *
 * 只看字形重合，不做语义判断：念稿的特征就是**连续十几个字一字不差**，
 * 换个说法复述答案的候选人不会命中，这正是我们要保留的真问题。
 */
export function isRepeatingAnswer(asrText: string, currentAnswer: string): boolean {
  const spoken = normalizeForCompare(asrText)
  const answer = normalizeForCompare(currentAnswer)
  if (spoken.length < ANSWER_ECHO_MIN_CHARS) return false
  if (answer.length < ANSWER_ECHO_MIN_ANSWER) return false
  return calcBigramOverlap(asrText, currentAnswer) >= ANSWER_ECHO_THRESHOLD
}

/* ==========================================================================
 * 模糊追问检测（双轨事实缺失时的兜底开关）
 * ========================================================================== */

/**
 * 明确的「技术/事实实体」名单：命中其一就说明这句话自己说得清，不需要兜底。
 *
 * 与 `isFollowUpQuestion` / `shouldInheritSubject` 的差别：
 * 那两个是「要不要补上一题的主语」，这里是「这句话会不会把一个具体产品名
 * 锁死在答案开头」。所以薪资、加班、到岗这类 HR 实体也算——它们有唯一正确答法，
 * 套「万金油三点」只会答非所问。
 */
const EXPLICIT_ENTITY =
  /(react|vue|vite|webpack|next\.?js|nuxt|flutter|typescript|javascript|node\.?js|python|golang|rust|java\b|sql|mysql|postgres|redis|mongodb|docker|k8s|kubernetes|nginx|git\b|langchain|langgraph|zustand|redux|echarts|d3|状态机|闭包|原型链|虚拟\s*dom|事件循环|微任务|索引|事务|隔离级别|死锁|线程|进程|协程|算法|复杂度|数据结构|薪资|工资|待遇|加班|单休|大小周|到岗|入职|城市|offer)/i

/**
 * 模糊追问的句式标记。
 *
 * 「为什么 / 具体说说 / 合理吗」这类问法本身不携带信息，答案的内容完全取决于
 * 上一句说了什么；而上一句如果只有 AI 建议稿、没有候选人口述，任何具体产品名
 * 都是猜的。
 */
const AMBIGUOUS_MARK =
  /(具体说说|具体讲讲|具体讲|展开讲|展开说|详细说|细说|为什么|为啥|合理吗|合适吗|可以吗|行不行|有哪些细节|哪些细节|细节呢|他们|她们|它们|这个|那个|这套|上面|刚才|继续说|接着讲|还有吗|举个例子|怎么说)/

/** 模糊短句的长度上限：超过这个长度基本自带主语与信息量 */
export const AMBIGUOUS_MAX_CHARS = 18

/**
 * 句式标记只在「中短句」范围内有效。
 *
 * 超过这个长度还拿「为什么」去判，会把
 * 「你刚才提到调度模块，最后为什么定了这个方案」这种自带主语、
 * 信息量充足的长追问也塞进「主流程克制/骨架屏/断网兜底」那套三点式，
 * 答案是写废的——那三点讲的是前端健壮性，跟调度取舍毫无关系。
 */
const AMBIGUOUS_HARD_MAX = 30

/**
 * 「至少 3 个连续拉丁字母」= 点名了某个具体东西。
 *
 * 实体表永远列不全（MADDPG / vLLM / Triton 都不在里面），
 * 但只要句子里出现了这种 token，答案的主语就有着落了，
 * 不需要靠通用结构去回避。
 */
const LATIN_ENTITY = /[A-Za-z]{3,}/

/**
 * 这句话是不是「离开上一题就没法答」的模糊追问。
 *
 * 判定顺序不能换：
 *   1. 先剥句首语气词（「嗯，那你为什么喜欢它？」→「你...」）；
 *   2. 有明确实体 → 立刻 false（「为什么选 React」自己说得清）；
 *   3. 短句（≤18 字）→ true；
 *   4. 中短句（≤30 字）且命中追问句式 → true；再长的按自带信息量处理。
 */
export function isAmbiguousFollowUp(rawQuestion: string): boolean {
  const text = String(rawQuestion ?? '').trim()
  if (!text) return false

  let core = text.replace(PUNCT, '')
  for (let i = 0; i < 4; i += 1) {
    const next = core.replace(/^(嗯|哦|噢|啊|哎|唉|那|好|行|对|是|呃|额)+/, '')
    if (next === core) break
    core = next
  }
  if (!core) return false
  if (EXPLICIT_ENTITY.test(core)) return false
  if (LATIN_ENTITY.test(core)) return false
  if (core.length <= AMBIGUOUS_MAX_CHARS) return true
  if (core.length > AMBIGUOUS_HARD_MAX) return false
  return AMBIGUOUS_MARK.test(core)
}
