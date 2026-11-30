/**
 * L1 高频意图路由 —— 「这句话问的是哪道标准题」。
 *
 * 为什么在字面匹配之外再加一层：知识库匹配是**覆盖率**算法，对字面微调很敏感。
 * 2026-11-09 两场前端岗实测，同一道题换个说法就掉出阈值：
 *
 *   「你做过什么项目？」        → 命中「讲讲你做的储能优化项目」（前端岗严重跑偏）
 *   「你对 React 有什么认识？」 → 未命中，转 BM25 后命中「你的缺点是什么」
 *
 * 覆盖率救不了这类题，因为它衡量的是「字像不像」，不是「问的是哪类题」。
 * 高频必考题本来就有固定问法，用正则直接映射到标准题槽更可靠：
 * 命中即确定，不再参与打分排序。
 *
 * 与 `classifyQuestionType` 的分工：
 *   - `classifyQuestionType` 决定**怎么答**（题型 → 字数预算 → 提示词块）；
 *   - 本模块决定**从哪条资料里答**（意图 → 知识库条目），两者互不覆盖。
 */

import type { RoleLens } from './promptTypes'

/** 意图大类：决定检索时允许哪些条目参与 */
export type IntentCategory = 'intro' | 'project' | 'knowledge' | 'behavioral' | 'fit' | 'company'

export interface IntentBucket {
  id: string
  category: IntentCategory
  /** 命中即确定；用 `test()` 判定，不取捕获组 */
  pattern: RegExp
  /**
   * 该意图的标准题槽：条目标题/别名命中任一正则即视为「就是这条」。
   * 留空表示「不给固定槽位」，交给字面匹配 + 岗位加权。
   */
  entries?: RegExp[]
  /** 只在特定岗位视角下生效 */
  role?: RoleLens
  /**
   * 多个候选条目时怎么选。
   *
   * 默认 `shortest`：越短越像「专门为这道题写的那一条」。
   * 自我介绍例外，用 `longest`——用户会同时存「三分钟版」和「简短版」，
   * 这时候字数不是「专指程度」，而是「版本」。
   */
  prefer?: 'shortest' | 'longest'
  /**
   * 该意图下**必须排除**的条目标题。
   *
   * 前端岗问「你做过什么项目」时，储能优化（MILP / 热模型）这类条目
   * 即使字面更像也不能选——它和岗位方向完全脱节，答了反而是减分。
   */
  exclude?: RegExp
}

/**
 * 面试官把提问权交回来（反问环节）。
 *
 * 2026-11-30 64 题实测：原来只认「有什么想问 / 想问我 / 有什么问题要问」三个字面，
 * 而真实面试官的说法远比这多 ——「你还有什么想了解的」「最后你有问题问我吗」
 * 「这边你有什么想知道的」全都漏。漏掉之后这道题落到 general，
 * 模型就按普通技术题处理，于是出现「这个问题问得好…我猜您是想问…」的角色反转，
 * #64 只拿到 5.2 分。
 *
 * 刻意保守：「有什么问题」单独出现不匹配（「这有什么问题吗」是技术题），
 * 必须带上「问 / 想了解 / 最后 / 这边」这类交还提问权的信号词。
 *
 * 2026-11-30 第二轮 live 补漏：题库里这四道反问题的题面**整句以「反问：」开头**
 * （「反问：如果我顺利入职，前三个月最核心的业务目标…」），正文里一个信号词都没有，
 * 于是 P9 的 directive 一次都没注入，Q61–Q64 全部零问号。补 `反问\s*[：:]` 兜住这个写法。
 */
export const ASK_BACK_PATTERN =
  /(反问\s*[：:]|有什么想问|想问我|有什么问题要问|有问题问我|问题想问我|想问我点什么|有什么想了解|想了解点什么|您?有什么问题|你?有什么问题|最后.{0,8}(问你|问题)|有没有.{0,6}(想问|想了解|要问)|这边.{0,8}(想问|想了解|要问))/

/**
 * 意图表。**顺序即优先级**：越具体的放前面。
 *
 * 例如「你做过什么跟前端相关的项目」必须排在「你做过什么项目」之前，
 * 否则会被通用项目题先接走，丢掉「前端」这个关键限定。
 */
export const INTENT_BUCKETS: IntentBucket[] = [
  {
    id: 'self-intro',
    category: 'intro',
    pattern: /(自我介绍|介绍(一下|下)?(你)?自己(?!的?(项目|经历|作品|工作|公司|实习))|个人情况|自我评价|你是个什么样的人|简单介绍一下你)/,
    entries: [/自我介绍/],
    /**
     * 自我介绍按「版本」选，不按「越短越专指」选。
     *
     * 2026-11-09 真机：用户同时存了「自我介绍三分钟」(1303 字) 和
     * 「简短自我介绍」(758 字)，另外库里还有一条旧的「做一个自我介绍」(289 字)。
     * 按最短优先永远选中 289 那条旧稿，用户新写的两条一次都没被用过。
     */
    prefer: 'longest'
  },
  {
    id: 'frontend-project',
    category: 'project',
    pattern: /((前端|界面|控制台|工作台|组件|页面).{0,8}(项目|经历|作品|做过)|(做过|做过什么|哪些|什么).{0,6}(前端|界面|控制台|工作台))/,
    entries: [/控制台/, /前端/, /工作台/],
    exclude: /(储能|TideShift|算法|求解器|热模型|线性规划|MILP|热管理)/
  },
  {
    id: 'frontend-role-project',
    category: 'project',
    /**
     * 岗位视角限定的通用项目题：只在**前端岗**生效。
     *
     * 这是 L3 的核心：同一个「你做过什么项目？」，前端岗必须答控制台/工作台，
     * 而后端岗答储能优化项目是完全合理的。所以不写进通用桶，
     * 单独挂 `role: 'frontend'`，由 `routeIntent` 按岗位跳过。
     */
    role: 'frontend',
    pattern: /((做过|做了|负责过|参与过).{0,8}(哪些|什么|啥|几个)?项目|项目经历|(介绍|讲讲|说说|聊聊).{0,6}项目|(哪些|什么|啥|几个)项目|最有代表性的.{0,6}项目|项目介绍)/,
    entries: [/控制台/, /工作台/, /前端.{0,8}(项目|经历)/, /多智能体/],
    exclude: /(储能|TideShift|算法|求解器|热模型|线性规划|MILP|热管理|数组)/
  },
  {
    id: 'generic-project',
    category: 'project',
    pattern: /((做过|做了|负责过|参与过).{0,8}(哪些|什么|啥|几个)?项目|项目经历|(介绍|讲讲|说说|聊聊).{0,6}项目|(哪些|什么|啥|几个)项目|最有代表性的.{0,6}项目|项目介绍)/
  },
  {
    id: 'ai-tools',
    category: 'knowledge',
    pattern: /((使用|用|借助|靠).{0,6}(ai|人工智能).{0,6}(工具|编程|写代码|辅助|提效)|(ai|人工智能).{0,6}(辅助开发|工具链|写代码|提效)|怎么用.{0,4}ai)/,
    entries: [/^MCP使用$/i, /MCP服务/, /mcp工具/, /ai工具/i]
  },
  {
    id: 'stack-understanding',
    category: 'knowledge',
    pattern: /(全栈|全端)/,
    entries: [/全栈/]
  },
  {
    id: 'frontend-understanding',
    category: 'knowledge',
    pattern: /((对|谈谈|说说|讲讲).{0,6}前端.{0,6}(了解|理解|认识|看法)|前端.{0,4}(你怎么理解|是什么))/,
    entries: [/前端.{0,6}(理解|认识|了解)/]
  },
  {
    id: 'react-understanding',
    category: 'knowledge',
    pattern: /(react.{0,8}(认识|理解|了解|看法|原理|机制)|怎么理解.{0,4}react)/i,
    entries: [/react/i]
  },
  {
    id: 'ai-vs-ecommerce',
    category: 'knowledge',
    pattern: /((ai|人工智能).{0,8}产品.{0,12}(电商|区别|不同|差别|差异))/i,
    entries: [/ai.{0,6}(产品|前端).{0,8}(电商|区别)/i]
  },
  {
    id: 'streaming',
    category: 'knowledge',
    /**
     * 只认 SSE 专属词，**不认裸「流式」**。
     *
     * 真机实测：「移动端 H5 上流式对话界面键盘挡住输入框」里有「流式」两个字，
     * 就被这条桶接走，答成了 SSE 断线续传。流式是 AI 产品的通用描述词，
     * 出现在任何一道体验题里都正常，不能当意图信号。
     */
    pattern: /(sse|断线续传|断线重连|推帧|丢帧|事件流|事件序号)/i,
    entries: [/sse|断线|流式/i]
  },
  {
    id: 'mcp',
    category: 'knowledge',
    pattern: /(mcp.{0,6}(怎么|如何|设计|实现)|讲讲.{0,4}mcp)/i,
    entries: [/mcp/i]
  },
  {
    id: 'weakness',
    category: 'behavioral',
    pattern: /(缺点|不足|短板|劣势)/,
    entries: [/缺点/]
  },
  {
    id: 'why-frontend',
    category: 'fit',
    pattern: /(为什么.{0,6}(投|面|选|想).{0,4}(前端|我们|这个岗)|为什么面前端)/,
    entries: [/为什么.{0,6}前端/, /为什么投我们/]
  },
  {
    id: 'hardest',
    category: 'behavioral',
    pattern: /(最难|卡点|最大的挑战|最棘手)/,
    entries: [/最难/]
  },
  {
    id: 'no-internship',
    category: 'behavioral',
    pattern: /((没有|缺少|没).{0,4}实习)/,
    entries: [/没有.{0,6}实习/]
  },
  {
    id: 'online-issue',
    category: 'behavioral',
    pattern: /(线上问题|线上故障|怎么定位|怎么排查)/,
    entries: [/线上问题/]
  },
  {
    id: 'company-knowledge',
    category: 'company',
    pattern: /((对|了解|知道).{0,4}(我们|贵司|贵公司|咱们).{0,4}(公司|团队)?|对我们了解)/,
    entries: [/对我们了解/, /了解多少/]
  },
  {
    id: 'ask-back',
    category: 'company',
    pattern: ASK_BACK_PATTERN,
    entries: [/想问/, /想了解/]
  }
]

export interface RouteOptions {
  /** 当前面试的岗位视角；只有前端岗才会启用带 `role` 的桶 */
  role?: RoleLens | null
}

/**
 * 路由一条提问到意图桶。
 *
 * 传入的应当是**已归一化**的问句（见 `normalizeInterviewQuery`）：
 * 归一化把「介绍下」和「介绍一下」拉平之后，这里的正则不用再写两套。
 */
export function routeIntent(normalizedQuestion: string, options: RouteOptions = {}): IntentBucket | null {
  const text = String(normalizedQuestion ?? '')
  if (!text) return null
  for (const bucket of INTENT_BUCKETS) {
    if (bucket.role && bucket.role !== options.role) continue
    if (bucket.pattern.test(text)) return bucket
  }
  return null
}

/* ==========================================================================
 * 条目分类 —— BM25 兜底的兼容性闸门
 * ========================================================================== */

export type EntryCategory = IntentCategory

/**
 * 从条目标题判断它属于哪一类资料。
 *
 * 只用于「这类问题能不能用这条资料」，不参与排序。
 * 顺序有讲究：行为面词要先判，否则「项目里最难的点是什么」会被当成项目题。
 */
export function entryCategory(title: string): EntryCategory {
  const value = String(title ?? '')
  if (/自我介绍/.test(value)) return 'intro'
  if (/(缺点|优点|冲突|失败|最难|挑战|为什么没有|意见不和|规划|加班|遗憾)/.test(value)) {
    return 'behavioral'
  }
  if (/(对我们|公司|贵司)/.test(value)) return 'company'
  if (/(为什么.{0,6}(前端|投|面|选))/.test(value)) return 'fit'
  if (/(项目|控制台|工作台|平台|系统)/.test(value)) return 'project'
  return 'knowledge'
}

/**
 * 问题类别：优先用意图路由的结果，路由不到时按问法兜底推断。
 *
 * 兜底推断只看「问法」不看内容，所以宁可判成 knowledge（最宽），
 * 也不要瞎猜成 project —— 猜错会把一条行为面资料塞给技术题。
 */
export function queryCategory(normalizedQuestion: string, intent: IntentBucket | null): IntentCategory {
  if (intent) return intent.category
  const text = String(normalizedQuestion ?? '')
  if (/(做过|做了|负责|参与|项目|经历|作品)/.test(text)) return 'project'
  if (/(缺点|优点|冲突|失败|挑战|规划|加班|团队|沟通)/.test(text)) return 'behavioral'
  if (/(为什么|动机|选择|想加入)/.test(text)) return 'fit'
  if (/(公司|贵司|我们这边)/.test(text)) return 'company'
  return 'knowledge'
}

/**
 * 类别兼容表。
 *
 * 只放「允许」的组合，默认拒绝——BM25 的分数量纲跟意图没关系，
 * 一条行为面资料对技术题的 BM25 分数可以高得离谱（实测 278 分），
 * 唯一可靠的办法是先用类别把它挡掉。
 */
const COMPATIBLE: Record<IntentCategory, EntryCategory[]> = {
  knowledge: ['knowledge', 'intro'],
  intro: ['intro'],
  project: ['project'],
  behavioral: ['behavioral'],
  fit: ['fit', 'behavioral', 'company'],
  company: ['company', 'fit']
}

export function isCategoryCompatible(
  query: IntentCategory,
  entry: EntryCategory
): boolean {
  return (COMPATIBLE[query] ?? []).includes(entry)
}

/* ==========================================================================
 * 岗位方向加权
 * ========================================================================== */

/** 前端岗必须压下去的「与岗位脱节」话题 */
export const FRONTEND_OFF_TOPIC =
  /(储能|TideShift|峰谷|套利|热模型|热管理|一阶 RC|MILP|SOS2|线性规划|求解器|HiGHS|电芯|温升)/

/** 前端岗应当优先的话题 */
export const FRONTEND_ON_TOPIC =
  /(前端|控制台|工作台|界面|组件|React|Vue|状态管理|渲染|样式|交互|性能|工程化|SSE|可视化|ECharts)/i

export interface RoleWeight {
  /** 乘到 score 上：>1 加权，<1 降权，0 表示直接排除 */
  factor: number
  reason: string
}

/**
 * 岗位方向加权。
 *
 * 前端岗问「你做过什么项目」时，字面最像的是储能优化项目（554 字，
 * 通篇 MILP / 热模型），而它对这个岗位毫无价值。这里按岗位方向重排：
 * 与岗位脱节的条目降权到 0.35，前端侧条目加权 1.2。
 *
 * 降权而不是硬排除，是为了留一条退路：如果库里**只有**储能条目，
 * 至少还能答出来，不至于完全空手。
 */
export function roleWeight(entryTitle: string, role: RoleLens | null | undefined): RoleWeight {
  if (role !== 'frontend') return { factor: 1, reason: 'no-role' }
  const title = String(entryTitle ?? '')
  if (FRONTEND_OFF_TOPIC.test(title)) return { factor: 0.35, reason: 'off-topic' }
  if (FRONTEND_ON_TOPIC.test(title)) return { factor: 1.2, reason: 'on-topic' }
  return { factor: 1, reason: 'neutral' }
}

/* ==========================================================================
 * HR 闲聊题护栏（2026-11-10 真实 HR 面）
 * ========================================================================== */

/**
 * 这三类题**不允许**交给覆盖率检索。
 *
 * 事故原样：
 *   · 「我是比特鹰的 HR…你在哪个城市」→ 命中《自我介绍》400 字通稿；
 *   · 「学的能源与动力工程，为什么做技术开发」→ 命中《为什么投递我们公司前端岗》；
 *   · 「对加班和单休的看法」→ 命中《个人技术短板》，主动自爆 Flutter 缺口。
 *
 * 根因是 `entryCategory` 把「加班」和「缺点」归到同一个 behavioral 大类，
 * 而 BM25/字面通道靠「你 / 有 / 什么」这类虚词就能给出高分。类别闸门挡不住
 * 「同类但不同题」，题型预算也压不住 400 字条目。
 *
 * 主修复是上游 `rescueCards` 的硬短路（命中即返回，根本不进检索）。
 * 这里是第二道防线：万一问法绕开了卡片正则，仍然不让这几类题被长条目劫持，
 * 交给模型按 HR 日常题的 100 字档回答。
 *
 * 刻意**不收**「期望薪资 / 最快到岗」：用户知识库里存了对应短词条，
 * 命中是对的，全屏蔽反而把好资料挡在门外。
 */
export const HR_SMALLTALK_GUARD =
  /(我是.{0,8}(hr|人事|面试官|负责人)|在哪个城市|在什么城市|现在在哪|人在哪|目前在哪|加班|单休|大小周|作息|工作强度|能源与动力工程|能源跟动力工程|学的是能源|本专业|跨专业|为什么.{0,6}转行)/i

export function isHrSmallTalk(normalizedQuestion: string): boolean {
  return HR_SMALLTALK_GUARD.test(String(normalizedQuestion ?? ''))
}
