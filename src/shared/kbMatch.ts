/**
 * 知识库命中检测 —— 「这道题资料库里有没有现成答案」。
 *
 * 为什么需要它：2026-10-20 用户反馈「AI 答的和资料库里存的不一样」。
 * 实测（`_qa/e2e/kb-fidelity-main.js`）确认了两层原因：
 *   1. 会话没勾选知识库 → 资料库一个字都没进 prompt，模型只能自己编；
 *   2. 勾选了也没用 → 「const 关键字的作用」被判成 general（140 字），
 *      而资料库条目有 272 字，硬预算装不下，模型只能压成摘要。
 *
 * 这个模块只解决第 2 层的**识别**部分：判断当前问题是否对应某一条资料。
 * 命中后由调用方（`ipc.ts`）放宽该题字数上限，并在提示词里要求「按这条的要点答」。
 *
 * 只匹配**标题**和**内容里是否原样出现这个问题**，不做语义相似度——
 * 宁可漏判（退回原来的行为），也不要误判（把无关条目塞给模型、把每道题都拉长）。
 */

import MiniSearch from 'minisearch'
import type { KnowledgeBase, KnowledgeEntry } from './types'
import { KB_ALIAS_MAX } from './kbLimits'

/**
 * 「其他叫法」的分隔符：中英文逗号 / 顿号 / 中英文分号 / 换行。
 *
 * 用户是从聊天记录里粘进来的，写法五花八门，全都要认。
 */
const ALIAS_SPLIT = /[,，、;；\r\n]+/

/**
 * 归一化「其他叫法」列表。
 *
 * 三件事缺一不可：
 *  1. **拆** —— 输入可能是 `'a，b、c'` 这样一整串，也可能已经是数组；
 *  2. **剥空** —— 空串别名在匹配时覆盖率是 0/0，会被算成「完全命中」，
 *     等于给所有问题都塞一条答案，必须丢掉；
 *  3. **去重 + 封顶** —— 别名是匹配耗时的乘法因子（见 `KB_ALIAS_MAX`）。
 */
export function normalizeAliases(input: string[] | string | null | undefined): string[] {
  const source = Array.isArray(input) ? input.join('\n') : String(input ?? '')
  const seen = new Set<string>()
  const out: string[] = []
  for (const piece of source.split(ALIAS_SPLIT)) {
    const value = piece.trim()
    if (!value || seen.has(value)) continue
    seen.add(value)
    out.push(value)
    if (out.length >= KB_ALIAS_MAX) break
  }
  return out
}

export interface KbMatch {
  kbId: string
  kbName: string
  entryId: string
  entryTitle: string
  /** 条目正文字数（去空白），调用方用它决定放宽到多少 */
  entryChars: number
  /**
   * 命中方式，只用于诊断日志。
   *
   * `alias` 和 `title` 走的是同一套判定，区别只在「撞上的是标题还是其他叫法」。
   * 分开记是因为排查时含义完全不同：
   *   日志里全是 `via=alias` → 标题起得不对，用户全靠别名救
   *   一条 `via=alias` 都没有 → 别名要么没配，要么配的和标题一样
   */
  via: 'title' | 'alias' | 'content' | 'bm25'
  /** 命中来源：精确匹配或 BM25 兜底（实验性开关） */
  matchSource: 'exact' | 'bm25'
  /** BM25 分数（仅诊断用） */
  score?: number
}

/** 内部用：多命中排序时带上覆盖率分数，不对外暴露 */
interface Scored extends KbMatch {
  score: number
}

/**
 * 标题前缀的序号：「1. 」「一、」「（2）」这类，匹配前要剥掉。
 *
 * 原来的写法是 `/^[\s\d一二三四五六七八九十]+[.、）)．]?\s*​/`，
 * 字符类可以无限重复、分隔符还是可选的，于是「一一对应」「1234567」这种
 * 以数字/中文数字开头的正文会被**整行吃空**。标题短还看不出来，
 * 一旦用正文首行兜底（无标题条目），首行被吃空就直接等于没有标题。
 *
 * 改成：序号最多 3 位，且后面必须跟分隔符或空白。
 *   1. const ✓   一、自我介绍 ✓   1 const ✓   1.const ✓
 *   一一对应 ✗   1234567 ✗
 */
const LEAD_INDEX =
  /^\s*(?:(?:\d{1,3}|[一二三四五六七八九十]{1,2})[.、）)．]|(?:\d{1,3}|[一二三四五六七八九十]{1,2})\s+)\s*/
const PUNCT = /[\s。．.，,、！!？?；;：:…~～"'“”‘’（）()【】\[\]《》<>—\-_/\\|]/g

function normalize(text: string): string {
  return String(text ?? '')
    .replace(LEAD_INDEX, '')
    .replace(PUNCT, '')
    .toLowerCase()
}

/**
 * 提问框架词 —— 不携带任何话题信息，算覆盖率前从**问题**里剥掉。
 *
 * 为什么必须剥：token 化之后，短问题的分母很小，一个噪声 token 就吃掉一半分。
 *   「volatile 有啥用」 → [volatile, 有, 啥, 用]，4 个 token 里 2 个是噪声，
 *   对标题「volatile 关键字的作用」的正向覆盖率只有 2/4 = 0.5，直接漏判。
 * 剥掉之后只剩 [volatile]，覆盖率 1.0。
 *
 * 只剥「怎么问的」，不剥「问的是什么」——所以下面这些**故意不在表里**：
 *   的 / 了 / 是 / 怎么 / 为什么 / 区别 / 原理 / 作用 / 机制 / 优缺点
 * 「缓存雪崩怎么解决」里的「怎么」看着像噪声，剥了反而破坏「怎么解决」这个语义单元，
 * 而这种问法本来靠反向匹配就能中。
 *
 * 2026-10-20 基准（`_qa/kb-match-bench.ts`）：内置清洗让命中从 6/20 提到 12/20。
 */
const STOP_WORDS =
  /(请问|请教|你能|您能|你可以|麻烦|帮我|大概|简单|简要|粗略|稍微|到底|究竟|说一下|讲讲看|讲讲|说说|聊聊|谈谈|介绍一下|解释一下|举个例子|举例说明|举例子|一下|那个|这个|这种|那种|是干嘛的|有啥用|是什么呢|有哪些|是啥|什么|吗|呢|啊|呀|吧|嘛|哦|嗯|哈)/g

/**
 * 比较类问句的「尾巴」——单独一张表，和 STOP_WORDS 分开维护。
 *
 * 为什么必须单独剥：这些短语在**正向**覆盖率里全进分母，却不提供任何
 * 匹配信号。`coverage(问题 → 标题)` 的分母是问题自己的字数，所以
 *   问题「UDP 和 TCP 有啥不一样」 12 字，只有 udp/和/tcp 共 7 字能在
 *   标题「TCP 和 UDP 的区别」里找到 → 7/12 = 0.58，漏判。
 * 剥掉尾巴只剩 [udp, 和, tcp] → 3/3 = 1.0。
 *
 * 同一句话写成「UDP 和 TCP 的区别」也还是漏（7/10 = 0.70），
 * 因为「的/区/别」同样白占分母——所以这里连「有什么区别」一起剥。
 * 剥完剩下的两端名词（udp / tcp）才是真正的匹配信号。
 *
 * 不并进 STOP_WORDS 的原因：那张表剥的是「怎么问的」（请问/讲讲/吗），
 * 这张表剥的是「在问什么关系」（比较意图）。混在一起以后想单独调
 * 比较问法就无从下手了。
 */
const COMPARE_TAIL =
  /(有啥不一样|有什么不一样|有啥区别|有什么区别|有什么不同|有啥不同|的区别|的不同|不同在哪|差在哪|区别在哪|有啥关系|有什么关系|哪个好|怎么选|分别是什么)/g

/**
 * 剥掉提问框架词。剥完太短（信息被剥没了）就退回原文，
 * 宁可带着噪声去匹配，也不能把问题剥成空串。
 */
function stripStopWords(normalizedQuery: string): string {
  const stripped = normalizedQuery.replace(STOP_WORDS, '').replace(COMPARE_TAIL, '')
  return stripped.length >= KB_MATCH_MIN_QUERY ? stripped : normalizedQuery
}

/**
 * 切成「匹配单元」：英文/数字/`c++` 这类整体算一个，汉字逐个算一个。
 *
 * 为什么必须整体切：原来按**字符**消账，于是
 *   问题「const 关键字的作用」 vs 标题「static 关键字的作用」
 * 的 const 里 c/o/n/s/t 有 s、t、c 能在 static 里找到，中文部分又完全一致，
 * 覆盖率算出 9/11 = 0.82，直接命中——用户库里 const / static / volatile
 * 三条「关键字的作用」，问 const 会答成 static。
 * 2026-10-20 基准测试（`_qa/kb-match-bench.ts`）第一次跑就撞出来了。
 *
 * 按 token 切之后，const 和 static 是**两个不相等的 token**，
 * 谁也不会替谁买单。
 */
function splitTokens(text: string): string[] {
  const out: string[] = []
  for (const m of String(text ?? '').matchAll(/[a-z0-9+#]+|[\u4e00-\u9fff]/gi)) {
    out.push(m[0].toLowerCase())
  }
  return out
}

/** 只取英文/数字 token，用于「专有名词必须沾边」这道闸门 */
function latinTokens(tokens: string[]): string[] {
  return tokens.filter((t) => /^[a-z0-9+#]+$/.test(t))
}

/**
 * 多重集覆盖率：needle 里每个 token 能在 haystack 里找到几次，**按字符数加权**。
 *
 * 用「逐个消账」而不是 `includes`，是因为口语转写常有错字和多余的字
 * （「const关键字起什么作用」），逐个比对比整串相等宽容得多。
 *
 * 权重取 token 的字符长度，而不是「一个 token 算一分」：
 * 一个 `mysql` 和一个 `的` 信息量差着量级，按个数算会让英文术语占比高的标题
 * 分母被压得过小。2026-10-20 十轮基准里就翻过车——
 *   问题「MySQL 索引什么时候会失效」 vs 标题「MySQL 索引失效的场景」
 * 按个数算：命中 5 个 token / 共 8 个 = 0.625，漏判；
 * 按字符算：命中 9 字 / 共 12 字 = 0.75，刚好过线（和 1.0.5 字符级行为一致）。
 * 同时 `const` 和 `static` 仍然各算各的，不会互相买单。
 */
function coverage(needle: string, haystack: string): number {
  if (!needle) return 0
  const need = splitTokens(needle)
  if (need.length === 0) return 0
  const pool = splitTokens(haystack)
  let hitChars = 0
  let totalChars = 0
  for (const token of need) {
    totalChars += token.length
    const index = pool.indexOf(token)
    if (index >= 0) {
      hitChars += token.length
      pool.splice(index, 1)
    }
  }
  return totalChars === 0 ? 0 : hitChars / totalChars
}

/** 只取汉字 token（覆盖率的分母里不算英文） */
function cjkOnly(tokens: string[]): string[] {
  return tokens.filter((t) => !/^[a-z0-9+#]+$/.test(t))
}

/**
 * 纯中文覆盖率：英文 token 完全不参与分母。
 *
 * 补的是加权覆盖率的另一个极端——
 *   问题「缓存雪崩怎么解决」 vs 标题「Redis 缓存雪崩」
 * 中文部分 4/4 全中，可标题里那个 `Redis`（5 个字符）不在问题里，
 * 加权后只有 4/9 = 0.44，直接漏判。真实口语里没人会说「Redis 缓存雪崩」全称。
 */
function cjkCoverage(needle: string, haystack: string): number {
  const need = cjkOnly(splitTokens(needle))
  /**
   * 中文样本太小时不参与判定。
   *
   * 标题「React 虚拟 DOM」的中文部分只有「虚拟」两个字，任何含「虚拟」的问题
   * 对它都是 2/2 = 1.0 满分——2026-10-20 十轮基准里，
   * 拼接上下文后的「虚拟内存的作用 这个有什么好处」就这样命中了 React 虚拟 DOM。
   * 少于 3 个汉字时样本量不足以区分话题，直接不参与，交给加权覆盖率。
   */
  if (need.length < 3) return 0
  const pool = cjkOnly(splitTokens(haystack))
  let hit = 0
  for (const token of need) {
    const index = pool.indexOf(token)
    if (index >= 0) {
      hit += 1
      pool.splice(index, 1)
    }
  }
  return hit / need.length
}

/**
 * 反向匹配（标题 → 问题）用的分数：加权与纯中文取高。
 *
 * 只用在反向上，因为两个方向的「英文词缺席」含义不同：
 *   · 正向（问题 → 标题）：问题里说了 `TCP`，标题里没有，那就是真不匹配，该罚；
 *   · 反向（标题 → 问题）：标题写「Redis 缓存雪崩」，面试官口语只说「缓存雪崩」，
 *     省略品牌名是常态，不该因为 `Redis` 没出现就把整条判死。
 *
 * 正向**不能**用这个：问题「TCP 和 UDP 的区别」的中文部分只剩「和 / 的 / 区 / 别」，
 * 对标题「进程和线程的区别」纯中文覆盖率是 4/4 = 1.0，会直接答错题
 * ——2026-10-20 十轮基准里就撞出来过，`TCP 和 UDP 的区别` 被答成了「进程和线程」。
 */
function reverseScore(title: string, query: string): number {
  /**
   * 反向比较前两边都剥掉「比较意图」尾巴。
   *
   * 标题「进程和线程的区别」剥成「进程和线程」，问题「进程和线程到底有什么区别」
   * 也剥成「进程和线程」——7/7 完全相等。
   * 不剥的话标题那三个字（的 / 区 / 别）永远进分母、问题里又永远没有，
   * 8 字标题最多只能拿到 5/8 = 0.625，长问句一律漏判。
   *
   * 只有反向这么做：正向的 pool 是标题，剥掉标题里的字只会让分更低，
   * 而正向本来就不该靠「区别」这种意图词得分。
   */
  const t = title.replace(COMPARE_TAIL, '')
  const q = query.replace(COMPARE_TAIL, '')
  return Math.max(coverage(t, q), cjkCoverage(t, q))
}

/** 问题太短不做匹配：「为什么」这种会命中一大片 */
export const KB_MATCH_MIN_QUERY = 4
/** 标题覆盖率阈值：低于这个值说明标题讲的是别的事 */
export const KB_MATCH_THRESHOLD = 0.75
/** 反向匹配（标题整句出现在问题里）要求标题至少这么长，否则「热词」这种会命中一切 */
export const KB_MATCH_MIN_TITLE = 4

/**
 * 反向匹配的「话题锚点」闸门。
 *
 * 只靠字面覆盖率分不开「介绍一下你自己」和「介绍自己的项目」——
 * 两者对标题「自我介绍」的覆盖率都是 3/4：
 *   介绍一下你自己 → 自✓ 我✗ 介✓ 绍✓
 *   介绍自己的项目 → 自✓ 我✗ 介✓ 绍✓
 * 字面几乎一样，语义是两个题型。区别在于问题里有没有换话题：
 * 前者多出来的是「一下」「你」，后者多出来的是「项目」。
 *
 * 所以覆盖率不足 1.0 的反向命中，要求问题里不含下面这些话题锚点。
 */
const TOPIC_SHIFT =
  /(项目|经历|工作|实习|公司|团队|算法|代码|实现|原理|机制|区别|优缺点|缺点|优点|冲突|失败|挑战|规划|难点|架构|性能|面试官|岗位|简历)/
/** 正文原样包含问题时，问题至少要有这么长，否则容易误命中 */
export const KB_MATCH_MIN_SUBSTRING = 6

function countChars(text: string): number {
  return Array.from(String(text ?? '').replace(/\s/g, '')).length
}

/** 正文首行剥掉序号后的样子，用来给没标题的条目兜底 */
const FALLBACK_TITLE_MAX = 30

/**
 * 条目的「实际标题」——标题为空时退回正文首行。
 *
 * 为什么需要：标题是命中知识库的主通道，可数据库和 UI 都不拦空标题
 * （新建条目默认叫「新条目」，用户全删掉也能存；从 txt 导入时
 * `document.title` 也可能是空串）。标题一空，正向反向两条路全断，
 * 只剩「正文原样包含问题」这条极窄的通道——等于资料库白存了。
 *
 * 很多人粘贴答案的格式本来就是「第一行标题，下面是正文」，
 * 拿首行当标题正好能救回这种条目。
 *
 * 首行如果是答案正文（「const 意味着只读…」），当标题用也不会误命中：
 * 它和问题的字面覆盖率很低，反向门槛过不去。
 */
export function effectiveEntryTitle(title: string, content: string): string {
  const explicit = String(title ?? '').trim()
  if (explicit) return explicit
  const firstLine =
    String(content ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ''
  return firstLine.replace(LEAD_INDEX, '').slice(0, FALLBACK_TITLE_MAX)
}

/**
 * 追问判定的两个条件：**短** + **带指代词**。
 *
 * 真实面试里最高频的形态就是这个：
 *   问完「Redis 缓存雪崩」→「那它有什么缺点」
 *   问完「索引失效的场景」→「这个有什么好处」
 * 「它」「这个」离开上一题就是无意义的字符串，任何字面匹配都救不了。
 *
 * 为什么不用「距上一条 < 15 秒」这种时间判据：
 *   · `findKbMatch` 是纯函数，签名里根本没有时间戳，加进去要污染整个 shared 层；
 *   · 面试官停顿 8 秒还是 20 秒，和相关性本来就没关系——
 *     真正决定相关性的只有「这句话自己说不完整」这一个特征。
 *
 * 为什么限定 12 个字：超过 12 字的句子基本自带主语，
 * 「操作系统里进程和线程到底有什么区别」这种不需要靠上一题也能匹配。
 */
const FOLLOW_UP_MAX_CHARS = 12
const FOLLOW_UP_MARK = /(它|这个|那个|这样|那么|该方案|这套|上面|刚才|前面|这种方案|这一步)/
/** 出现这些词说明话题换了，不拼上一题（场景词，不是技术意图词） */
const FOLLOW_UP_NEW_TOPIC = /(项目|经历|工作|实习|公司|团队|岗位|简历|面试官|自我介绍)/
const FOLLOW_UP_PUNCT = /[\s。，、？！,.?!：:；;…~～]/g

/** 这句话是不是「离开上一题就读不懂」的追问 */
export function isFollowUpQuestion(question: string): boolean {
  const bare = String(question ?? '').replace(FOLLOW_UP_PUNCT, '')
  if (!bare) return false
  if (bare.length > FOLLOW_UP_MAX_CHARS) return false
  if (!FOLLOW_UP_MARK.test(bare)) return false
  return !FOLLOW_UP_NEW_TOPIC.test(bare)
}

/**
 * 构造**只用于匹配**的查询串。
 *
 * 两个必须守住的边界：
 *  1. 拼出来的串只喂给 `findKbMatch`，注入给模型的 userPrompt 必须还是原始
 *     `question`——否则模型会把上一题当成这一题答；
 *  2. 只用上一题的**问题**，不用它的答案。答案里可能有十几个技术名词，
 *     全拼进来只会把匹配带偏。
 */
export function buildMatchQuery(question: string, previousQuestion: string): string {
  const prev = String(previousQuestion ?? '').trim()
  if (!prev) return question
  if (!isFollowUpQuestion(question)) return question
  return `${prev} ${question}`
}


/* ------------------------------ 正文缓存 ------------------------------ */

interface CachedEntry {
  content: string
  title: string
  aliasesKey: string
  chars: number
  normalized: string
  candidates: Array<{ via: 'title' | 'alias'; normalized: string }>
}

/**
 * 每条正文的 normalize / 计字 / 标题规范化都是纯函数，但一次提问要对整库重算一遍。
 * 实测 1000 条 × 5000 字时 normalize 占 78.6ms、计字占 38.1ms，而正文 includes 只占 0.8ms——
 * 缓存前者就把大头拿掉了。
 *
 * 失效方式用**内容引用比较**：数据库每次改动都会换掉条目的 content 字符串，
 * 引用不同即重建；warmKbCache 负责把删掉的条目从表里剔除。
 */
const entryCache = new Map<string, CachedEntry>()
const cacheStats = { hits: 0, misses: 0 }

export interface KbCacheStats {
  entries: number
  chars: number
  approxKB: number
  hits: number
  misses: number
}

function buildCacheEntry(kbId: string, entry: KnowledgeEntry, content: string): CachedEntry {
  const entryTitle = effectiveEntryTitle(entry.title, content)
  const candidates: CachedEntry['candidates'] = [
    { via: 'title', normalized: normalize(entryTitle) }
  ]
  for (const alias of normalizeAliases(entry.aliases)) {
    candidates.push({ via: 'alias', normalized: normalize(alias) })
  }
  const built: CachedEntry = {
    content,
    title: String(entry.title ?? ''),
    aliasesKey: JSON.stringify(entry.aliases ?? []),
    chars: countChars(content),
    normalized: normalize(content),
    candidates
  }
  entryCache.set(`${kbId}::${entry.id}`, built)
  return built
}

function getCacheEntry(kbId: string, entry: KnowledgeEntry, content: string): CachedEntry {
  const cached = entryCache.get(`${kbId}::${entry.id}`)
  // 正文/标题/别名任一变化都要重建：只比 content 会漏掉「改标题不改正文」
  if (
    cached &&
    cached.content === content &&
    cached.title === String(entry.title ?? '') &&
    cached.aliasesKey === JSON.stringify(entry.aliases ?? [])
  ) {
    cacheStats.hits += 1
    return cached
  }
  cacheStats.misses += 1
  return buildCacheEntry(kbId, entry, content)
}

/** 预热 + 修剪缓存；知识库加载或变更后调用。返回内存估算。 */
export function warmKbCache(knowledgeBases: KnowledgeBase[]): KbCacheStats {
  const alive = new Set<string>()
  for (const kb of knowledgeBases) {
    for (const entry of kb.entries) {
      const content = String(entry.content ?? '')
      if (!entry.isEnabled || !content.trim()) continue
      const key = `${kb.id}::${entry.id}`
      alive.add(key)
      const cached = entryCache.get(key)
      if (!cached || cached.content !== content) buildCacheEntry(kb.id, entry, content)
    }
  }
  for (const key of [...entryCache.keys()]) {
    if (!alive.has(key)) entryCache.delete(key)
  }
  return getKbCacheStats()
}

export function getKbCacheStats(): KbCacheStats {
  let chars = 0
  let bytes = 0
  for (const cached of entryCache.values()) {
    chars += cached.content.length
    bytes += cached.content.length * 2 + cached.normalized.length * 2
    for (const candidate of cached.candidates) bytes += candidate.normalized.length * 2
  }
  return {
    entries: entryCache.size,
    chars,
    approxKB: Math.ceil(bytes / 1024),
    hits: cacheStats.hits,
    misses: cacheStats.misses
  }
}

/** 测试用：清空缓存与命中计数 */
export function resetKbCache(): void {
  entryCache.clear()
  cacheStats.hits = 0
  cacheStats.misses = 0
}

/**
 * 在选中的知识库里找一条能直接回答 `question` 的条目。
 *
 * 优先标题命中（标题就是题目本身），其次正文原样包含问题。
 * 多个命中时先比覆盖率（谁更像这道题），覆盖率相同再取字数最少的
 * ——越短越像「专门为这道题写的答案」。
 */
export function findKbMatch(
  question: string,
  knowledgeBases: KnowledgeBase[],
  activeIds: string[],
  options: { enableBM25?: boolean } = {}
): KbMatch | null {
  const rawQuery = normalize(question)
  if (rawQuery.length < KB_MATCH_MIN_QUERY) return null
  /**
   * 两个变体都试，取分高的那个。
   *
   * 只剥不还原会误伤：「请你简单介绍一下你自己吧」剥掉「简单」「介绍一下」「吧」
   * 之后剩「请你你自己」，反而把「介绍」这个 intro 的关键触发词剥没了，
   * 对标题「自我介绍」的覆盖率从 0.75 掉到 0.25。
   * 两个都试就同时吃到两边的好处：啰嗦问法靠剥，正式问法靠原文。
   */
  const stripped = stripStopWords(rawQuery)
  const queryVariants = stripped === rawQuery ? [rawQuery] : [rawQuery, stripped]
  const queryLatin = new Set(
    queryVariants.flatMap((q) => latinTokens(splitTokens(q)))
  )

  const selected = knowledgeBases.filter((kb) => activeIds.includes(kb.id))
  const titleHits: Scored[] = []
  const contentHits: Scored[] = []

  for (const kb of selected) {
    for (const entry of kb.entries) {
      if (!entry.isEnabled) continue
      const content = String(entry.content ?? '')
      if (!content.trim()) continue

      const cached = getCacheEntry(kb.id, entry, content)
      const base = {
        kbId: kb.id,
        kbName: kb.name,
        entryId: entry.id,
        // 没起标题时用正文首行兜底，否则提示词里会渲染成「The knowledge base entry 「」」
        entryTitle: effectiveEntryTitle(entry.title, content),
        entryChars: cached.chars
      }

      /**
       * 候选标题 = 真标题 + 其他叫法（`entry.aliases`）。
       *
       * 为什么不做「先跑原库、没命中再展开别名跑第二遍」：
       *   1. 排序会失真——第一遍只要有一条刚过 0.75 的**错误**标题就直接返回，
       *      别名那条 1.0 的正确答案永远轮不到；
       *   2. 第二遍要把所有条目的 normalize / countChars / 分库过滤重算一次。
       * 放进同一个循环、同一个 titleHits 池子里按 score 排序，两个问题都没有。
       *
       * `base`（kbId / entryId / entryChars）在外层只算一次，别名不重复计字。
       */
      let bestHit: Scored | null = null
      for (const candidate of cached.candidates) {
        const title = candidate.normalized
        /**
         * 双向匹配，缺一不可。
         *
         * 正向（问题的字被标题覆盖）管「问得比标题详细」：
         *   标题「1. const 关键字的作用」← 问题「const 关键字的作用」
         *
         * 反向（标题的字大部分出现在问题里）管「问得比标题啰嗦」，这才是高频情况：
         *   标题「自我介绍」← 问题「做一个自我介绍」（4/4，整句出现）
         *   标题「自我介绍」← 问题「介绍一下你自己」（3/4，口语同义改写）
         * 单向匹配时「做一个自我介绍」只有 4/7=0.57，直接漏判——2026-10-20 用户实测：
         * 日志里 `[answer] type=intro chars=340 max=350`，没有 kb=yes。
         *
         * 反向门槛分两档：
         *   ≥1.0  标题整句出现在问题里，无条件算命中；
         *   ≥0.75 只要求「字基本都在」，但必须过 TOPIC_SHIFT 闸门——
         *         否则「介绍自己的项目」会把开场题的 510 字答案套到项目讲述上。
         *
         * 两个 query 变体（原文 / 剥过停用词）各算一次，取分高的。
         */
        let forwardCoverage = 0
        let reverseCoverage = 0
        let reverseAllowed = false
        let reverseExact = false
        for (const variant of queryVariants) {
          const fwd = title ? coverage(variant, title) : 0
          if (fwd > forwardCoverage) forwardCoverage = fwd
          if (title.length >= KB_MATCH_MIN_TITLE) {
            const rev = reverseScore(title, variant)
            if (rev >= 1) reverseExact = true
            if (rev > reverseCoverage) {
              reverseCoverage = rev
              reverseAllowed = !TOPIC_SHIFT.test(variant)
            }
          }
        }
        const titleForward = forwardCoverage >= KB_MATCH_THRESHOLD
        const titleReverse =
          reverseExact || (reverseCoverage >= KB_MATCH_THRESHOLD && reverseAllowed)

        /**
         * 专有名词闸门：问题里带英文/代码词时，标题里必须至少有一个同款。
         *
         * 挡的是「const 关键字的作用」命中「static 关键字的作用」这种：
         * token 化之后中文部分仍然 6/7 相同（都是「关键字的作用」），
         * 光靠覆盖率分不开，只能要求 const 和 static 这两个词正面撞上。
         *
         * 只在**两边都有英文词**时才生效：纯中文问题不受影响，
         * 标题是纯中文而问题带了英文（比如问「TCP 三次握手」、
         * 标题写「三次握手的过程」）也不受影响。
         */
        const titleLatin = latinTokens(splitTokens(title))
        const latinGate =
          queryLatin.size === 0 ||
          titleLatin.length === 0 ||
          titleLatin.some((t) => queryLatin.has(t))

        if (!latinGate || !(titleForward || titleReverse)) continue
        const score = Math.max(forwardCoverage, reverseCoverage)
        // 同一条目既命中标题又命中别名时，留分高的那个（别名可能配得比标题准）
        if (!bestHit || score > bestHit.score) {
          bestHit = { ...base, via: candidate.via, score, matchSource: 'exact' }
        }
      }
      if (bestHit) {
        titleHits.push(bestHit)
        continue
      }

      /**
       * 内容通道用**原始问题**（没剥停用词）做原样包含判断：
       * 剥过之后只剩话题词，`includes` 反而更容易撞上正文里的巧合片段。
       */
      if (
        rawQuery.length >= KB_MATCH_MIN_SUBSTRING &&
        cached.normalized.includes(rawQuery)
      ) {
        contentHits.push({ ...base, via: 'content', score: 0, matchSource: 'exact' })
      }
    }
  }

  const pool = titleHits.length > 0 ? titleHits : contentHits
  if (pool.length === 0) {
    /**
     * 实验性兜底：精确通道全空时才走 BM25（默认关闭）。
     * 默认关闭时行为必须与 1.0.26 完全一致——这是灰度的前提。
     */
    if (options.enableBM25) {
      const fallback = findBm25Match(question, knowledgeBases, activeIds)
      if (fallback) return fallback
    }
    return null
  }
  /**
   * 先比覆盖率，再比字数。
   *
   * 原来只按 `entryChars` 升序——只要都过了 0.75 就算平手，
   * 于是「const 关键字的作用」会输给字数更少的「static 关键字的作用」。
   * 覆盖率高的那条才更像这道题，字数只是打平后的第二判据。
   */
  pool.sort((a, b) => b.score - a.score || a.entryChars - b.entryChars)
  const { score: _score, ...hit } = pool[0]
  return hit
}

/**
 * 命中知识库时这一题的字数上限。
 *
 * 取「原题型预算」和「条目字数 + 余量」的较大者，再封顶 800：
 *  - 条目比预算短，就不用放宽（比如资料库里只有一句话）；
 *  - 条目很长也不能无限放宽，800 字≈3.8 分钟，再长提示板没法用。
 *
 * 余量从固定的 40 改成「12%，最少 60」：提示词现在要求模型「至少写到条目字数」，
 * 只留 40 字余量的话，模型多写一句话就会撞上硬截断，反而把最后一个要点整句丢掉。
 * 2026-10-20 实测：自我介绍条目 505 字，模型写 468 字——下限逼它写长，
 * 上限必须同步放宽，否则从「写太短」变成「写太长被砍」。
 */
export function budgetWithKbMatch(baseBudget: number, entryChars: number): number {
  if (entryChars <= 0) return baseBudget
  const slack = Math.max(60, Math.round(entryChars * 0.12))
  return Math.max(baseBudget, Math.min(entryChars + slack, KB_MAX_BUDGET))
}

/** 命中知识库后的字数硬顶 */
export const KB_MAX_BUDGET = 800

/* ------------------------------ BM25 兜底（实验性） ------------------------------ */

/** BM25 命中最低分：低于它的结果宁可不召回，避免把无关条目塞进提示词 */
export const BM25_MIN_SCORE = 8

interface Bm25Doc {
  id: string
  kbId: string
  kbName: string
  entryId: string
  entryTitle: string
  entryChars: number
  title: string
  aliases: string
  content: string
}

/**
 * 中文分词：优先 Intl.Segmenter；老环境退化为「拉丁词 + CJK 二元组」。
 * 必须兼容，因为 Electron/Node 版本跨度大，而兜底检索不能因此崩。
 */
export function segmentForSearch(text: string): string[] {
  const value = String(text ?? '')
  const tokens: string[] = []
  const SegmenterCtor = (Intl as unknown as {
    Segmenter?: new (
      locale: string,
      options: { granularity: 'word' }
    ) => { segment: (input: string) => Iterable<{ segment: string; isWordLike?: boolean }> }
  }).Segmenter

  if (SegmenterCtor) {
    const segmenter = new SegmenterCtor('zh-CN', { granularity: 'word' })
    for (const part of segmenter.segment(value)) {
      if (part.isWordLike === false) continue
      const token = part.segment.trim().toLowerCase()
      if (token) tokens.push(token)
    }
    return tokens
  }

  const latin = /[A-Za-z][A-Za-z0-9+#._-]*/g
  for (const match of value.match(latin) ?? []) tokens.push(match.toLowerCase())
  const cjk = new RegExp('[\u4e00-\u9fa5]+', 'g')
  for (const match of value.match(cjk) ?? []) {
    for (let index = 0; index < match.length; index += 1) {
      tokens.push(match.slice(index, index + 2))
    }
  }
  return tokens
}

let bm25Cache: { key: string; mini: MiniSearch<Bm25Doc>; docs: Map<string, Bm25Doc> } | null = null

function bm25Signature(knowledgeBases: KnowledgeBase[]): string {
  return knowledgeBases
    .map((kb) => `${kb.id}:${kb.updatedAt}:${kb.entries.length}`)
    .join('|')
}

function getBm25Index(knowledgeBases: KnowledgeBase[]): {
  mini: MiniSearch<Bm25Doc>
  docs: Map<string, Bm25Doc>
} | null {
  const selected = knowledgeBases.filter((kb) => kb.entries.length > 0)
  if (selected.length === 0) return null
  const key = bm25Signature(selected)
  if (bm25Cache && bm25Cache.key === key) return bm25Cache

  const mini = new MiniSearch<Bm25Doc>({
    fields: ['title', 'aliases', 'content'],
    storeFields: [],
    tokenize: (text) => segmentForSearch(text)
  })
  const docs = new Map<string, Bm25Doc>()
  const all: Bm25Doc[] = []
  for (const kb of selected) {
    for (const entry of kb.entries) {
      if (!entry.isEnabled) continue
      const content = String(entry.content ?? '')
      if (!content.trim()) continue
      const doc: Bm25Doc = {
        id: `${kb.id}::${entry.id}`,
        kbId: kb.id,
        kbName: kb.name,
        entryId: entry.id,
        entryTitle: effectiveEntryTitle(entry.title, content),
        entryChars: countChars(content),
        title: String(entry.title ?? ''),
        aliases: normalizeAliases(entry.aliases).join(' '),
        content
      }
      docs.set(doc.id, doc)
      all.push(doc)
    }
  }
  if (all.length === 0) return null
  mini.addAll(all)
  bm25Cache = { key, mini, docs }
  return bm25Cache
}

function findBm25Match(
  query: string,
  knowledgeBases: KnowledgeBase[],
  activeIds: string[]
): KbMatch | null {
  const selected = knowledgeBases.filter((kb) => activeIds.includes(kb.id))
  const index = getBm25Index(selected)
  if (!index) return null

  const hits = index.mini.search(query, {
    boost: { title: 2, aliases: 1.5 },
    combineWith: 'OR'
  })
  const top = hits[0]
  if (!top || top.score < BM25_MIN_SCORE) return null
  const doc = index.docs.get(String(top.id))
  if (!doc) return null
  return {
    kbId: doc.kbId,
    kbName: doc.kbName,
    entryId: doc.entryId,
    entryTitle: doc.entryTitle,
    entryChars: doc.entryChars,
    via: 'bm25',
    matchSource: 'bm25',
    score: top.score
  }
}
