/**
 * 知识库注入规划（R6 最小版）。
 *
 * 今天的行为是「整库进静态前缀」：在一场面试里它是常量，DeepSeek 前缀缓存
 * 几乎全命中（实测 98.4%），所以对**小库**来说最省。但它有两个硬上限：
 *   · 库一大就撞 60k 字符预算，`buildBoundedKnowledgeBaseSection` 只能收缩；
 *   · 相关条目被几十条无关条目稀释，模型挑错条目的概率随库线性上升。
 *
 * 所以这里按体量分档，而不是一律检索：
 *   · 小库（<30 条且 <15000 字）→ 不动，走原来的整库前缀；
 *   · 大库 → 只取相关的 5 条，并把这些条目挪到**动态段末尾**（`kbPlacement: 'tail'`）。
 *
 * 为什么必须放末尾：实测同样 5 条，放前缀命中率 54.3%，放末尾 71.7%——
 * 因为放前缀等于每题都从知识库那一段开始失配，后面全跟着重算。
 *
 * 这里**不做**向量检索：现有字面匹配 + BM25 在 60 问法基准上是 48/60，
 * 且 0 误命中；在没有证据证明「字面匹配救不了」之前，135MB 模型与 onnx
 * 的 ABI 成本不该先付。
 */
import {
  effectiveEntryTitle,
  findKbMatch,
  segmentForSearch,
  type KbMatch
} from './kbMatch'
import type { KnowledgeBase, KnowledgeEntry } from './types'

/** 低于这两个阈值就不启用检索：小库整库进前缀更便宜，也更少出错 */
export const RETRIEVAL_MIN_ENTRIES = 30
export const RETRIEVAL_MIN_CHARS = 15000
/** 低于这个分数视为「库里没有相关内容」，退回整库前缀 */
export const RETRIEVAL_MIN_SCORE = 0.5
/** 检索时送进提示词的条目数 */
export const RETRIEVAL_TOP_N = 5

export interface RetrievalSelection {
  kbId: string
  kbName: string
  entryId: string
  title: string
  chars: number
  score: number
}

export interface RetrievalPlan {
  /** 真正要交给 buildSystemPrompt 的知识库（检索时已裁到选中条目） */
  knowledgeBases: KnowledgeBase[]
  /** 与 knowledgeBases 对应的启用 id */
  activeIDs: string[]
  placement: 'prefix' | 'tail'
  reason: 'small-corpus' | 'retrieved' | 'no-relevant'
  selected: RetrievalSelection[]
  /** 语料体量，写进诊断日志用 */
  totalEntries: number
  totalChars: number
}

function enabledEntries(kb: KnowledgeBase): KnowledgeEntry[] {
  return (kb.entries ?? []).filter((entry) => entry.isEnabled !== false)
}

function entryChars(entry: KnowledgeEntry): number {
  return String(entry.content ?? '').length
}

/**
 * 条目相关性打分。
 *
 * 口径刻意简单：问题分词后，标题命中按 3 分、正文命中按 1 分，再除以问题词数
 * 归一化。它**只负责排序**，不负责判定「有没有命中」——那个结论仍由
 * `findKbMatch` 给（0.75 阈值 + 主题漂移检查），两者混在一起会让阈值语义变糊。
 */
/**
 * 问句里的功能词：它们在每个条目里都出现，谁都能命中，排序会被它们带偏。
 * （实测「怎么」一词让「流式输出和断线续传怎么做」压过了一切。）
 */
const SCORE_STOPWORDS = new Set([
  '怎么',
  '如何',
  '什么',
  '为什么',
  '哪些',
  '哪个',
  '可以',
  '一般',
  '应该',
  '需要',
  '是否',
  '有没有',
  '以及',
  '还有',
  '这个',
  '那个',
  '一下',
  '请问',
  '介绍',
  '讲讲',
  '说说',
  '解决',
  '处理'
])

export function scoreEntry(title: string, content: string, questionTokens: string[]): number {
  // 单字不成词：`Intl.Segmenter` 在部分环境会把「缓存」切成「缓」「存」，
  // 这会让「HTTP 缓存协商」这类无关条目顶到最前（实测就是这个原因）。
  // 中文单字信息量太低，直接不计——真需要单字匹配的场景，正文包含关系会兜住。
  const usable = questionTokens.filter(
    (token) => !/^[\u4e00-\u9fa5]$/.test(token) && !SCORE_STOPWORDS.has(token)
  )
  if (usable.length === 0) return 0
  const titleTokens = new Set(segmentForSearch(effectiveEntryTitle(title, content)))
  const contentTokens = new Set(segmentForSearch(content))
  let score = 0
  for (const token of usable) {
    if (titleTokens.has(token)) score += 3
    else if (contentTokens.has(token)) score += 1
  }
  return score / usable.length
}

/**
 * 条目分词缓存。
 *
 * 语料 1.6MB 时，每次问答都重算 1600 条的分词要 440ms（R9 压测实测），
 * 而分词结果只跟条目内容有关、跟问题无关——它是白烧的。用 WeakMap 挂在
 * 条目对象上：`database.listKnowledgeBases()` 返回的是同一批对象引用，
 * 条目一改对象就换，缓存自然失效（若调用方每次新建对象，只是退回原速度，不会算错）。
 */
interface EntryTokens {
  title: Set<string>
  content: Set<string>
}
const tokenCache = new WeakMap<object, EntryTokens>()

function tokensFor(entry: KnowledgeEntry): EntryTokens {
  const cached = tokenCache.get(entry)
  if (cached) return cached
  const title = String(entry.title ?? '')
  const content = String(entry.content ?? '')
  const built: EntryTokens = {
    title: new Set(segmentForSearch(effectiveEntryTitle(title, content))),
    content: new Set(segmentForSearch(content))
  }
  tokenCache.set(entry, built)
  return built
}

function scoreEntryCached(entry: KnowledgeEntry, usable: string[]): number {
  if (usable.length === 0) return 0
  const { title, content } = tokensFor(entry)
  let score = 0
  for (const token of usable) {
    if (title.has(token)) score += 3
    else if (content.has(token)) score += 1
  }
  return score / usable.length
}
/** 同名条目（同一主题的多份稿子）只留一条，别让 5 个名额被三份同题稿占满 */
function topicKey(title: string): string {
  // 只剥「合成/副本/草稿」这类复制标记，**不能**剥所有数字——
  // 「技术点 1..40」是不同主题，全剥掉会退化成「只留一条」。
  return title
    .replace(/[（(]\s*(?:合成|副本|草稿|备份|复制)[^）)]*[）)]/g, '')
    .replace(/\s*#\d+$/, '')
    .replace(/[\s:：、，,。.！!？?\-—_/]/g, '')
    .trim()
}

/**
 * 规划这一轮的知识库注入方式。
 *
 * @param mustInclude `findKbMatch` 已经认定的命中条目：它必须进选中集合，
 *   否则 `kbFocus` 会在提示词里承诺「这段是这道题的答案」，而正文根本没送进去。
 */
export function planKbInjection(params: {
  knowledgeBases: KnowledgeBase[]
  activeIDs: string[]
  question: string
  mustInclude?: Pick<KbMatch, 'kbId' | 'entryId'> | null
  /**
   * 是否允许检索化。缺省 true 是为了让既有调用方与测试保持原语义；
   * 线上由设置项 `kbRetrievalEnabled`（默认 false）决定。
   * 关掉时直接返回整库进前缀，与 R6 之前的行为逐字一致。
   */
  enabled?: boolean
}): RetrievalPlan {
  const { knowledgeBases, activeIDs, question, mustInclude, enabled = true } = params
  const active = new Set(activeIDs)
  const activeKbs = knowledgeBases.filter((kb) => active.has(kb.id))

  let totalEntries = 0
  let totalChars = 0
  for (const kb of activeKbs) {
    for (const entry of enabledEntries(kb)) {
      totalEntries += 1
      totalChars += entryChars(entry)
    }
  }

  const baseline: RetrievalPlan = {
    knowledgeBases,
    activeIDs,
    placement: 'prefix',
    reason: 'small-corpus',
    selected: [],
    totalEntries,
    totalChars
  }

  if (!enabled) return baseline

  if (totalEntries < RETRIEVAL_MIN_ENTRIES && totalChars < RETRIEVAL_MIN_CHARS) {
    return baseline
  }

  const questionTokens = segmentForSearch(question)
  const usableTokens = questionTokens.filter(
    (token) => !/^[\u4e00-\u9fa5]$/.test(token) && !SCORE_STOPWORDS.has(token)
  )
  const ranked: RetrievalSelection[] = []
  for (const kb of activeKbs) {
    for (const entry of enabledEntries(kb)) {
      const content = String(entry.content ?? '')
      ranked.push({
        kbId: kb.id,
        kbName: kb.name,
        entryId: entry.id,
        title: effectiveEntryTitle(String(entry.title ?? ''), content),
        chars: content.length,
        score: scoreEntryCached(entry, usableTokens)
      })
    }
  }

  // 一条都不相关时不做「伪检索」：把 5 条随机条目塞进提示词只会误导模型，
  // 而整库进前缀在小库/冷启动下反而更省（实测 98.4% 命中）。
  if (!mustInclude && ranked.every((item) => item.score < RETRIEVAL_MIN_SCORE)) {
    return { ...baseline, reason: 'no-relevant' }
  }
  const must = mustInclude
    ? ranked.find((item) => item.kbId === mustInclude.kbId && item.entryId === mustInclude.entryId)
    : undefined

  const picked: RetrievalSelection[] = []
  if (must) picked.push(must)
  const seenTopics = new Set<string>(must ? [topicKey(must.title)] : [])
  // 同分时按条目短优先：短条目更像「专门为这题写的」，也更省预算
  for (const item of [...ranked].sort((a, b) => b.score - a.score || a.chars - b.chars)) {
    if (picked.length >= RETRIEVAL_TOP_N) break
    if (must && item.kbId === must.kbId && item.entryId === must.entryId) continue
    const key = topicKey(item.title)
    if (key && seenTopics.has(key)) continue
    seenTopics.add(key)
    picked.push(item)
  }

  const pickedIds = new Map<string, string[]>()
  for (const item of picked) {
    const list = pickedIds.get(item.kbId) ?? []
    list.push(item.entryId)
    pickedIds.set(item.kbId, list)
  }

  const narrowed: KnowledgeBase[] = activeKbs.map((kb) => {
    const ids = pickedIds.get(kb.id)
    if (!ids) return { ...kb, entries: [] }
    // 按相关性排序，而不是保留库里的原顺序：模型对靠前的内容注意力更高，
    // 而这批条目本来就少（5 条），顺序不该由「当初录入的先后」决定。
    const byId = new Map((kb.entries ?? []).map((entry) => [entry.id, entry]))
    const ordered = ids
      .map((id) => byId.get(id))
      .filter((entry): entry is KnowledgeEntry => Boolean(entry))
    return { ...kb, entries: ordered }
  })

  return {
    knowledgeBases: narrowed,
    activeIDs: activeKbs.map((kb) => kb.id),
    placement: 'tail',
    reason: 'retrieved',
    selected: picked,
    totalEntries,
    totalChars
  }
}

/**
 * 给调用点用的一步到位版本：先按 old 路径找命中，再决定注入方式。
 * 检索判定失败（例如 question 太短）时原样返回，不阻断答题。
 */
export function planKbInjectionForQuestion(params: {
  knowledgeBases: KnowledgeBase[]
  activeIDs: string[]
  question: string
  enableBM25?: boolean
  role?: 'frontend' | null
}): { plan: RetrievalPlan; match: KbMatch | null } {
  const match = findKbMatch(params.question, params.knowledgeBases, params.activeIDs, {
    enableBM25: params.enableBM25,
    role: params.role ?? null
  })
  const plan = planKbInjection({
    knowledgeBases: params.knowledgeBases,
    activeIDs: params.activeIDs,
    question: params.question,
    mustInclude: match ? { kbId: match.kbId, entryId: match.entryId } : null
  })
  return { plan, match }
}