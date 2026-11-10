/**
 * 提问文本归一化 —— ASR 同音错字静默纠错 + 口语前缀/助词坍缩。
 *
 * 为什么需要：2026-11-09 前端岗两场真实面试暴露了两类问题。
 *
 *   1. **多一个字就漏判**
 *      「你好，请介绍下你自己。」命中知识库，而「你好，请介绍一下你自己。」
 *      没命中。字面只差一个「一」，但反向覆盖率的分子分母都变了，
 *      再叠上句首礼貌用语，问题串对标题的覆盖率被稀释到阈值以下。
 *
 *   2. **错词直接透传给模型**
 *      ASR 把「全栈」听成「全单」，这句话原样进了知识库检索和提示词，
 *      于是模型先解释「我按前端方向理解这道题，说的是全栈……」——
 *      真人语音面试绝不会去纠正字幕错别字，这是最典型的提词器痕迹。
 *
 * 设计上分成两个输出：
 *   - `normalized`：**只用于检索**的规范串。剥前缀、坍缩动补结构、去标点，
 *     让「介绍下」和「介绍一下」在检索层面完全等价。
 *   - `promptText`：**用于提示词**的文本。只做错词纠正与礼貌前缀剥离，
 *     保留「讲讲/说说」这类口语动词——把「讲讲你的项目」改成「介绍你的项目」
 *     会让模型的口播腔调变书面，得不偿失。
 *
 * 两者都调用同一个纠错字典，保证「检索看到的」和「模型看到的」是同一道题。
 */

/* ==========================================================================
 * ASR 静态热词纠错表
 * ========================================================================== */

export interface HotwordRule {
  /** 被误识别的写法（可多条指向同一个正确词） */
  from: string
  /** 正确写法 */
  to: string
  /** 备注：为什么收这一条，方便以后判断能不能删 */
  note?: string
}

/**
 * 常见技术同音错词。
 *
 * 收录标准：**真机 ASR 输出过的**或高度可预期的中文音译/空耳，
 * 而不是把整个技术词典塞进来——替换是静默的，误替换比漏替换更危险。
 *
 * 按「错词 → 正确词」组织，而不是「正确词 → 错词数组」：
 * 一个正确词往往有五六种听法，按错词建索引查找更快，也更好按需增删。
 *
 * 扩展方式（设置页以后接自定义词表时用同一个入口）：
 *   `extendHotwordRules([{ from: '瑞克特', to: 'React' }])`
 */
export const ASR_HOTWORD_RULES: HotwordRule[] = [
  // ── 岗位方向 ──
  { from: '全单', to: '全栈', note: '前端岗高频，2026-11-09 真机出现' },
  { from: '全站', to: '全栈', note: '同音，且「全站」本身是 SEO 术语，必须纠' },
  { from: '拳战', to: '全栈' },
  { from: '全战', to: '全栈' },
  { from: '全盏', to: '全栈' },

  // ── 前端框架与工具链 ──
  { from: '瑞艾克特', to: 'React' },
  { from: '瑞克特', to: 'React' },
  { from: '瑞阿克特', to: 'React' },
  { from: '瑞艾克', to: 'React' },
  { from: '维特', to: 'Vite' },
  { from: '怀特', to: 'Vite' },
  { from: '微特', to: 'Vite', note: '与「微服务」不冲突：整词匹配' },
  { from: '泰普斯克瑞普特', to: 'TypeScript' },
  { from: '组斯特', to: 'Zustand' },
  { from: '佐斯特', to: 'Zustand' },
  { from: '坦斯塔克', to: 'TanStack' },
  { from: '维特斯特', to: 'Vitest' },

  // ── Agent / 后端 ──
  { from: '兰格拉夫', to: 'LangGraph' },
  { from: '朗格拉夫', to: 'LangGraph' },
  { from: '兰格graph', to: 'LangGraph' },
  { from: '兰切恩', to: 'LangChain' },
  { from: 'ファストAPI', to: 'FastAPI', note: '日语片假名误转写' },
  { from: '发斯特API', to: 'FastAPI' },
  { from: '法斯特API', to: 'FastAPI' },
  { from: '拍森', to: 'Python' },
  { from: '派森', to: 'Python' },
  { from: '瑞迪斯', to: 'Redis' },
  { from: '泡斯特格瑞斯', to: 'PostgreSQL' },

  // ── 2026-11-10 真实 HR 面转写里出现的错词 ──
  { from: '比特印', to: '比特鹰', note: '公司名，11-10 录音「我是这个比特印的 HR」' },
  { from: '比特因', to: '比特鹰' },
  { from: '雷特19', to: 'React 19', note: '11-10 录音「了解这个雷特19它有新增哪些东西」' },
  { from: '来个19', to: 'React 19' },
  { from: '瑞特19', to: 'React 19' },
  { from: 'Vtest', to: 'Vitest', note: '导出稿里把 Vitest 写成 Vtest' },
  { from: 'deep sick', to: 'DeepSeek' },
  { from: 'Deep Sick', to: 'DeepSeek' },
  { from: 'cloud code', to: 'Claude Code' },
  { from: 'Cloud Code', to: 'Claude Code' }
]

/** 运行时索引：按 `from` 长度倒序，保证「瑞艾克特」先于「瑞艾克」被替换 */
let hotwordIndex: HotwordRule[] = buildIndex(ASR_HOTWORD_RULES)

function buildIndex(rules: HotwordRule[]): HotwordRule[] {
  return [...rules].sort((a, b) => b.from.length - a.from.length)
}

/**
 * 追加自定义纠错规则（设置页词表、单测都走这里）。
 *
 * 同一个 `from` 只保留第一次注册的映射，后面的忽略——
 * 两条规则抢同一个错词时，静默覆盖会让排查变得无从下手。
 */
export function extendHotwordRules(rules: HotwordRule[]): void {
  const known = new Set(hotwordIndex.map((rule) => rule.from))
  const added = (rules ?? []).filter((rule) => rule.from && rule.to && !known.has(rule.from))
  if (!added.length) return
  hotwordIndex = buildIndex([...hotwordIndex, ...added])
}

/** 单测用：恢复内置词表 */
export function resetHotwordRules(): void {
  hotwordIndex = buildIndex(ASR_HOTWORD_RULES)
}

export interface HotwordHit {
  from: string
  to: string
  count: number
}

/**
 * 静默纠正同音错词。
 *
 * 只替换**整词**：中文错词两侧不能紧邻汉字（否则「全单」会命中「安全单价」这类
 * 词组内部），英文/数字错词两侧不能紧邻 `[A-Za-z0-9]`（否则改坏已有单词）。
 * 这条约束是必需的——静默替换没有任何提示，改错一个词比不改更难排查。
 */
export function fixAsrHotwords(text: string): { text: string; hits: HotwordHit[] } {
  let out = String(text ?? '')
  if (!out) return { text: out, hits: [] }
  const hits: HotwordHit[] = []

  for (const rule of hotwordIndex) {
    const { from, to } = rule
    if (!from) continue
    let replaced = 0
    // 逐次定位而不是一次性 replace：需要自己判断左右边界
    let cursor = 0
    let next = ''
    while (cursor <= out.length) {
      const at = out.indexOf(from, cursor)
      if (at < 0) break
      const before = at > 0 ? out[at - 1] : ''
      const after = out[at + from.length] ?? ''
      if (blocksBoundary(from, before, after)) {
        next += out.slice(cursor, at + from.length)
        cursor = at + from.length
        continue
      }
      next += out.slice(cursor, at) + to
      cursor = at + from.length
      replaced += 1
    }
    if (replaced > 0) {
      out = next + out.slice(cursor)
      hits.push({ from, to, count: replaced })
    }
  }

  return { text: out, hits }
}

const CJK = /[\u4e00-\u9fff]/
const ALNUM = /[A-Za-z0-9]/

/**
 * 边界判定。
 *
 * 中文错词**不做**汉字邻接检查：汉语没有词边界，「你对全单有哪些了解」里
 * 「全单」两侧全是汉字，按邻接判定就永远替换不了。中文只靠「错词本身足够长」
 * 来控制误伤（两个字以上，且都是技术同音词）。
 *
 * 含拉丁字母/数字的错词才需要边界：`维特` → `Vite` 之类的目标串可能
 * 嵌在 `viterbi` 这种单词里，不做边界会改坏已有英文词。
 */
function blocksBoundary(from: string, before: string, after: string): boolean {
  if (!from) return true
  const head = from[0]
  const tail = from[from.length - 1]
  const startsCjk = CJK.test(head)
  const endsCjk = CJK.test(tail)

  /**
   * 中文起头的错词一律不做汉字邻接检查，包括「雷特19」「兰格graph」这类
   * **以数字/拉丁收尾的混合串**。
   *
   * 2026-11-10 踩到：旧实现只在首尾都是汉字时跳过邻接检查，混合串会落到
   * `CJK.test(head) && CJK.test(before)` 这条上。而「了解这个雷特19」里
   * 「雷特19」前面正好是汉字「个」，于是唯一该纠的错词反而被自己的边界
   * 规则挡住了。汉语没有词边界，按邻接判断就永远替换不了中文错词。
   */
  if (startsCjk) {
    // 仍需防止以字母/数字收尾的混合串嵌进更长的英文单词（如 xxxgraphQL）
    if (!endsCjk && ALNUM.test(tail) && ALNUM.test(after)) return true
    return false
  }

  if (ALNUM.test(head) && ALNUM.test(before)) return true
  if (ALNUM.test(tail) && ALNUM.test(after)) return true
  return false
}

/* ==========================================================================
 * 口语前缀与助词坍缩
 * ========================================================================== */

/**
 * 句首礼貌用语 / 语气词 / 呼语。
 *
 * 反复剥（`while`）而不是一次剥完：真实问法会连叠好几层——
 * 「面试官您好，那个，我想问一下，麻烦您讲一下……」。
 *
 * 注意 `请` 单独一条：ASR 常把「你好，请介绍一下」断成「你好，请」+「介绍一下」，
 * 只按「请问」收会漏掉裸「请」。
 */
const LEADING_FILLER =
  /^(?:面试官|老师|您好|你好|你们好|请问|请教|那个|嗯+|呃+|额+|啊+|麻烦(?:你|您)?|请|我想问一下|我想问|想问一下|想问|那个我想问)[，,。、：:\s]*/

/**
 * 动补结构 → 中性动词。
 *
 * 只坍缩「怎么说」这一层，不碰「说什么」：
 *   介绍一下你自己 / 介绍下你自己 / 说说你自己 → 介绍你自己
 *   讲讲你的项目 / 聊一下你的项目 → 介绍你的项目
 *
 * 为什么统一成「介绍」而不是删掉：删掉之后「你的项目」会变成一个名词短语，
 * 在标题反向匹配里反而更容易撞上无关条目。留一个动词当锚点更稳。
 */
const VERB_COLLAPSE =
  /(介绍一下|介绍下|讲一下|讲下|讲一讲|讲讲|说一下|说下|说一说|说说|聊一下|聊一聊|聊聊|谈一下|谈一谈|谈谈|阐述一下)/g

/** 句尾语气词：只在检索串里剥，提示词文本保留 */
const TAIL_PARTICLE = /(吧|呢|啊|呀|哈|嘛|哦|啦)+$/

/** 检索串里要抹掉的标点（含中英文、书名号、引号） */
const ALL_PUNCT = /[\s。．.，,、！!？?；;：:…~～"'“”‘’（）()【】\[\]《》<>—\-_/\\|]/g

export interface NormalizedQuery {
  /** 原始输入，一个字都不改，供日志与回溯 */
  raw: string
  /**
   * 只用于检索的规范串：错词已纠、礼貌前缀已剥、动补结构已坍缩、标点已去。
   * 两条只差助词的问法在这里会变成完全相同的字符串。
   */
  normalized: string
  /**
   * 用于提示词与用户展示的文本：错词已纠、礼貌前缀已剥，
   * **保留**「讲讲/说说」这类口语动词和句尾语气词。
   */
  promptText: string
  /** 命中的纠错规则，供诊断日志 */
  hotwordHits: HotwordHit[]
  /** 被剥掉的句首片段（剥了才记，没剥为 null） */
  strippedLead: string | null
}

/**
 * 归一化一条面试官提问。
 *
 * 纯函数、无副作用（除读模块级词表），可以在主进程、渲染进程和单测里直接调用。
 */
export function normalizeInterviewQuery(rawText: string): NormalizedQuery {
  const raw = String(rawText ?? '')
  const fixed = fixAsrHotwords(raw)

  let lead = fixed.text.trim()
  let strippedLead: string | null = null
  // 最多剥 8 层：真实问法会叠「面试官您好 + 那个 + 我想问一下 + 麻烦您」四层，
  // 留一倍余量；再多就是病态输入，宁可保留一点礼貌语也不要把整句剥空
  for (let round = 0; round < 8; round += 1) {
    const match = lead.match(LEADING_FILLER)
    if (!match) break
    strippedLead = (strippedLead ?? '') + match[0]
    lead = lead.slice(match[0].length)
  }

  /**
   * 提示词文本：保留动词与语气词，只收一下首尾空白和重复标点。
   *
   * 剥空了要退回原文——整句就是「你好」时，剥完是空串，
   * 空用户消息会让模型对着一段没有问题的提示词自由发挥。
   */
  const stripped = lead
    .replace(/^[，,。、：:\s]+/, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  const promptText = stripped || raw.trim()

  const normalized = promptText
    .replace(VERB_COLLAPSE, '介绍')
    .replace(TAIL_PARTICLE, '')
    .replace(ALL_PUNCT, '')
    .toLowerCase()

  return {
    raw,
    normalized,
    promptText,
    hotwordHits: fixed.hits,
    strippedLead: strippedLead || null
  }
}

/**
 * 归一化「知识库条目标题 / 别名」，口径必须和提问侧完全一致，
 * 否则「介绍你自己」永远等不上「自我介绍」。
 *
 * 刻意**不做**动补坍缩：标题本来就是名词短语（「自我介绍」），
 * 坍缩只对问句有意义；但语气词与标点要同样抹掉。
 */
export function normalizeEntryLabel(text: string): string {
  return String(text ?? '')
    .replace(TAIL_PARTICLE, '')
    .replace(ALL_PUNCT, '')
    .toLowerCase()
}

/** 剥掉助词后的「骨架」，用于「只差一两个助词」的等价判定 */
const PARTICLES = /(一下|一个|的|了|呢|吧|啊|呀|嘛|哦|啦|吗)/g

export function skeleton(text: string): string {
  return normalizeEntryLabel(text).replace(PARTICLES, '')
}
