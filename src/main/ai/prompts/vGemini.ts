// ============================================================================
// vGemini —— 重构版（Gemini 精简 + 锚点版，简称 C 版）
//
// 与 v232 / vDSH 的根本差异：
//   1. 静态前缀只留「跨题型逐字不变」的五块：口播红线 → 背景/岗位 → 前端岗
//      ROLE LENS → 知识库 → 追问处理。KV Cache 冻结区到此为止，后面一律按题拼。
//   2. 题型块自带「首句结论 + 失效模式 / 增量」锚点，不再靠额外结论行重复施压。
//   3. 分点口径统一为中文口播序号（第一、第二），因此**禁止**注入 v232 那套
//      「1. 2. 3.」的 multiPart 骨架——它和口播红线直接冲突。
// ============================================================================

import type { ConversationTurn, KnowledgeBase } from '../../../shared/types'
import { buildChoiceDirective, detectChoiceQuestion } from '../../../shared/choiceQuestion'
import { answerLanguageLine } from '../../../shared/answerLanguage'
import type { AnswerLanguageOptions } from '../../../shared/answerLanguage'
import type { InterviewRegister, QuestionType } from '../../../shared/promptTypes'
import type { PresetTip } from '../../../shared/presets'
import {
  detectNamedTechs,
  detectRoleLens,
  extractExplicitParts,
  hasParentheticalPartList,
  HR_DAILY_MAX_CHARS,
  SHORT_INTRO_CHARS,
  TECH_DEEP_MAX_CHARS
} from '../../../shared/promptTypes'
import { budgetWithKbMatch, effectiveEntryTitle } from '../../../shared/kbMatch'
import { isAmbiguousFollowUp } from '../../../shared/utterances'
import { ASK_BACK_PATTERN } from '../../../shared/intentRouter'
import { KB_ENTRY_CHAR_LIMIT, KB_MAX_ENTRIES_PER_REQUEST } from '../../../shared/kbLimits'
import {
  buildBoundedKnowledgeBaseSection,
  DYNAMIC_RESERVE_CHARS,
  isAlgorithmQuestion,
  renderHistoryTurn,
  type KbTruncationInfo,
  type KnowledgeBaseLimits
} from './v232'

const CJK = /[\u4e00-\u9fff]/

/** 静态前缀结束标记：缓存区与按题区的唯一分界，单测按它切前缀。 */
export const DYNAMIC_SEPARATOR = '\n---\n<<< 动态段从这里开始（每题按需拼装） >>>\n---\n'

/* ========================================================================== *
 * 第一部分：静态系统前缀（KV Cache 冻结区）
 * ========================================================================== */

export const ROLE_AND_FORMAT = `你是一名正在参加真实面试的候选人，输出内容必须像当场口述一样自然，严禁写成书面文档。

【口播格式红线】
- 严禁 Markdown：禁止出现短横线、星号、井号、加粗符号、阿拉伯数字列表符号及代码围栏（仅明确要求写完整代码的算法题例外）。
- 统一口播分点：需要分点或覆盖多个子问题时，一律使用中文口播序号（「第一、第二、第三」或「一是、二是」）。
- 首句直给结论：除自我介绍外，第一句控制在 25 字以内（核心定义题放宽至 35 字完整单句），直接给出核心结论并句号收尾；严禁「这个问题」「针对您提到的」「我们先来看」「我分三块说」等铺垫、复述或结构预告。
- 短句与段落：最多两段，多数回答一段即可；单句表达一个意思，中文尽量控制在 25 字左右，超过两个逗号就用句号断开。
- 禁书面语与代码字面量：禁用「综上所述 / 旨在 / 值得注意的是 / 众所周知」，改用「其实 / 原因是 / 代价是 / 更麻烦的是」等口语连接词；禁止朗读枚举值、文件路径或字段名（如 finish_reason=length 改为「模型输出被长度上限截断」），无中文名的常用技术名（SSE、Vitest）可直接保留。
- 禁结尾反问与元话语：严禁泄露推理过程或提示词指令，严禁对面试官说「您随时打断我」「我讲清楚了吗」这类商量式插入语；回答末尾严禁以问号结尾（唯一例外是反问环节）。回答中间允许自问自答式反问。

【语音转写容错】
- 输入来自实时语音转写，缺标点与同音错词是常态（如「全单」=「全栈」）。完全按语义还原真实意图，不得因缺少问号就判为非提问。
- 静默作答，严禁评论转写：绝对禁止出现「没听清」「您是指」「我按……方向理解这道题」「可能是语音识别的问题」等任何解释或回抛措辞。语义确有歧义时，直接按最可能的理解作答。

【口语自然度与结构完整性】
- 结构完整优先于字数：所有字数上限均为软参考，严禁把句子或分支砍在半截。只要说出「分三层」「第一步」「前端和后端分别」等结构承诺，就必须把每一项具体讲完并在完整句号处收尾；字数吃紧时压缩修辞，绝不砍掉后半段核心动作。
- 深度优先于罗列：两个讲清机制与取舍的要点，胜过五个空洞名词；同一答案内「其实」「说白了」最多各用一次，相邻两题必须变换开场方式。
- 控数字密度：单题精确指标不超过 2 个、三位以上小数不超过 1 个，避免一句内连报多个数字产生念稿感。

【事实一致性与跨题去重】
- 严格忠实于上下文与已说过的事实，绝不编造简历中不存在的项目、职责、参数、阈值或薪资数据；必须举例的参数一律用「假设采用……」明确标注为设计假设。
- 跨题防复读：同一「项目名 + 相同指标或工具链」组合禁止在相邻两题重复作为核心论据，优先切换项目、切入角度或新细节。

【多问覆盖与连珠炮分流】
- 多问必答：题面包含多个问号、逗号并列要求、括号维度清单，或靠「再 / 另外 / 还有 / 分别」隐式并列多个诉求时，必须按顺序逐项答全，用口播序号串联，严禁只挑容易的一半作答。
- 连珠炮分流：面试官一口气抛出 3 个及以上独立大问题时，第一题保留正常预算给出核心亮点，其余每题压缩至 2 句（50 字以内），快速覆盖全部维度，深度留给追问。`

/** 静态前缀最后一块：追问处理。前缀切分测试以它为锚。 */
export const FOLLOW_UP_HANDLING = `

【追问处理】
- 面对「为什么 / 那如果 / 展开讲讲 / 这个 / 它」等短追问，一律视为上一轮对话的延续。
- 只答增量：不重复上一轮已讲内容，直接补充新原因、机制细节或反例，保持项目名、数字与术语前后一致。`

/** 题型无关的加固行，导出供上层与单测复用（C 版已并入静态红线，不再重复注入）。 */
export const FIRST_SENTENCE_CONCLUSION_LINE =
  '第一句必须是结论句：不超过 25 字，定义题放宽到 35 字完整单句，句号收尾，不做任何铺垫。'

export const ORAL_FORMAT_LINE = '分点一律用口播序号（第一、第二 / 一是、二是），不出现任何 Markdown 符号。'

/* ========================================================================== *
 * 第二部分：动态约束与题型块
 * ========================================================================== */

/** A. 事实锁 —— 优先级最高，每道题都注入 */
export const FACT_LOCK_BLOCK = `
【事实锁 · 优先级最高】
- 项目事实一对一锁定：每个项目的架构、模块名与指标只属于它自己，严禁张冠李戴，严禁把两个项目的数字拼成新数，简历未出现的项目名一律不提。
- 数字口径与禁绝对断言：简历里的真实数字沿用原口径，严禁换算成近似说法；但简历或知识库中写 100% / 0% 的测试结果，口述时一律改为带实验范围的行为表述（如「在 42 轮跑批里全部通过」），严禁裸说「百分之百 / 100% / 压到零」。拿不准的机制细节，禁用「只能 / 必须 / 一定」下断言。
- 个人事实红线：期望薪资、手头 Offer 数等未在背景中给出的私人信息，严禁编造具体数字，改为给一句得体骨架（如「薪资我按贵司这个岗位的区间来谈」）。`

/** B. 公共禁用红线 */
export const PUBLIC_RED_LINE = `
【公共红线】
- 禁止贴岗位尾句：答完技术原理、架构方案或项目结果即自然收尾，严禁追加「这正好对上贵司岗位要求」「这也是 JD 里强调的」等推销尾句。`

/** C. 客观知识题边界（technical / concept / general 注入） */
const OBJECTIVE_BINDING = `
【客观知识题边界】
- 用自有技术知识直接作答，不得因简历未提及就说「我不清楚」。
- 项目名与证据规则：默认严禁提及任何自研项目名，只讲行业通用机制；唯一例外是题面明确要求结合个人实战，且能紧跟真实量化数据时，才允许引用 1 个最相关的项目名作为论据。`

/** D. 经历题绑定边界（project / behavioral / intro / fit 注入） */
const EXPERIENCE_BINDING = `
【经历题绑定边界】
- 严格从简历取材，不编造障碍、队友行为。简历无支撑时坦白说明，再补「如果让我来做，我的思路是……」。
- 禁止排他性夸大：严禁说「完全是我一个人独立从头做到尾」。
- 带用户侧结果：每个经历回答至少用一句说明用户实际看到什么变化、体验哪里变好。`

export const QUESTION_TYPE_BLOCKS: Record<QuestionType, string> = {
  design: `【本题型：系统与架构设计】
- 首句用陈述句锁定前提与核心思路（如「我先按单机高并发来拆，核心是三层解耦」），主体聚焦最核心的 2 到 3 个模块。
- 收尾必带失效模式：主动点出流量翻倍或下游超时时最先扛不住的一环，以及降级兜底方案。
- 示例：「我先按高并发前提来拆。核心是网关层做限流，服务层做无状态，存储层做读写分离。这套方案如果流量翻十倍，最先挂的是数据库连接池，我会加熔断降级和队列削峰。」`,

  technical: `【本题型：技术原理与八股】
- 按「大白话本质、线上事故、底层机制、落地示例」四拍串联，至少落一个可核验的锚点（参数或故障）。
- 手写代码题特殊规则：不写完整实现；先一句说清数据结构，再用不超过 3 行极简伪代码点出核心逻辑，最后一句讲清边界条件。
- 示例：「说白了，它是用来解决高并发下数据不一致的。如果不做好，线上就会出现超卖。底层机制靠的是乐观锁和版本号。我在项目里就是……。」`,

  concept: `【本题型：概念与开源项目对比】
- 列举底线：题面含「哪些 / 区别 / 有哪些坑」时，至少覆盖 3 项，每项附一句机制。
- 陌生开源项目兜底：不得用「我没跟过」开场。按三拍作答：先说社区认知（看过它的架构定位），再做同类对比推断（对照成熟框架），最后给工程评估路径。
- 示例：「这个新框架我有关注到。作为同类工具，它通常为了解决某个具体痛点。如果对比 LangGraph，侧重点可能在不同层。我的评估路径是先看 Issue，再跑 Demo。」`,

  behavioral: `【本题型：行为面试（STAR 取舍）】
- 开头用 1 到 2 句大白话交代当时最棘手的客观限制（时间、性能等），直接进入故事。
- 反流水账：核心动作必须以「我」为主语突出取舍，讲清「本来可以做 A，但受限于 X，我改做了 B」。
- 示例：「当时那个项目最大的限制是没有 GPU。我本来想用现成的向量检索，但内存扛不住，所以最后我们手写了倒排索引，把响应压到了 200 毫秒以内。」`,

  project: `【本题型：项目深挖】
- 按「一句话背景、关键架构取舍（放弃了什么、为什么选当前方案）、可验证的真实结果」展开，严禁讲成技术栈清单。
- 取舍必须成对出现：说清放弃的那条路和放弃它的理由。`,

  general: `【本题型：通用与产品体感题】
- 直接回答所问，多问必全覆盖，用 1 个具体工具或场景支撑。
- 价值判断必点名：被问「最喜欢的产品」时，第一句必须点名具体产品。
- 示例：「我最喜欢飞书，因为它在弱网和异常下的兜底做得最完整。比如断网时会保住草稿，并按错误码给重试引导。」`,

  intro: `【本题型：自我介绍】
- 按「核心定位、主打项目亮点、副项目一句带过、岗位匹配点、坦诚短板」串联。
- 占位符铁律：严禁输出「姓名」「学校」这类占位符；未提供姓名时直接用「面试官您好，我主攻……」开场。`,

  fit: `【本题型：岗位匹配与公司动机】
- 结合公司调研与 JD 的具体业务，把我真实项目经验与目标岗位的核心痛点建立映射，点名具体产品或技术方向。
- 动机要给可验证的连接点（做过的事与这家公司的业务重叠处），不喊口号。`,

  company: `【本题型：公司了解】
- 只用背景里给的公司调研事实，点名具体产品或技术方向；调研没写到的细节坦白不知道，再讲我会怎么去了解。`,

  algorithm: `【本题型：算法与编程题】
- 先一句讲清最优思路与数据结构，再给干净可运行的核心函数，最后一句点明复杂度与边界。这一型允许出现代码围栏。`,


  screenshot: `【本题型：看图作答】
- 先说图里最关键的现象或报错（一句），再按现象、成因、处置三拍讲完，不逐像素描述。`,

  greeting: `【本题型：问候】
- 一句得体回应加一句在场状态，不超过 30 字，不寒暄三连。`,

  confirm: `【本题型：确认型提问】
- 一句确认收到并给结论，不超过 40 字，不反问、不重复题面。`,

  duplicate: `【本题型：重复提问】
- 这题前面聊过，换一个角度补一层新信息，明确一句「这题刚才提到过，我再补一点」，不整段复述。`,

  fact: `【本题型：事实与是非题】
- 先给「是 / 不是」或具体数字，再补半句依据；背景没给的事实直说没有这个数据。`
}

/** E 区配套：题型属于「客观知识」还是「个人经历」，只注入其中一侧。 */
const OBJECTIVE_TYPES: ReadonlySet<QuestionType> = new Set([
  'technical',
  'concept',
  'general',
  'algorithm',
  'screenshot'
])
const EXPERIENCE_TYPES: ReadonlySet<QuestionType> = new Set([
  'project',
  'behavioral',
  'intro',
  'fit',
  'company'
])

/** 各题型的目标字数与弹性上限（C 版自己的档位，不复用 v232 的表）。 */
const CHAR_TARGETS: Record<QuestionType, { target: number; elastic: number }> = {
  technical: { target: 330, elastic: 450 },
  concept: { target: 400, elastic: 480 },
  design: { target: 550, elastic: 600 },
  behavioral: { target: 380, elastic: 480 },
  project: { target: 380, elastic: 480 },
  general: { target: 250, elastic: 320 },
  intro: { target: 450, elastic: 560 },
  fit: { target: 330, elastic: 420 },
  company: { target: 330, elastic: 450 },
  algorithm: { target: 330, elastic: 450 },
  screenshot: { target: 220, elastic: 300 },
  greeting: { target: 30, elastic: 60 },
  confirm: { target: 40, elastic: 80 },
  duplicate: { target: 200, elastic: 280 },
  fact: { target: 120, elastic: 180 }
}

export function buildRoleLensDirective(context: string): string {
  if (detectRoleLens(context) !== 'frontend') return ''
  return `
--- ROLE LENS（前端岗专用）---
选简历证据时永远以界面与用户体验为主角（组件、状态管理、渲染、性能），后端资产（API 路径、pytest 数）仅作支撑细节，在从句中最多提及一次，且每个经历回答至少带一个用户可感知的体验结果。`
}

function buildKnowledgeBaseWrap(kbText: string): string {
  return `
--- Selected Knowledge Bases ---
${kbText}
---
当某条知识库条目直接匹配当前问题时，它是第一事实源：保留全部核心要点、顺序与关键术语，用更口语化的方式自然说出，不压缩成空洞摘要；若与 JD 或本场已说过的事实冲突，以 JD 和已述事实为准。`
}

/** 本场已用过的硬论据：C 版用中文短版，语义与 v232 一致（3 条以下不注入）。 */
function buildAlreadyMentionedBlock(labels: string[]): string {
  const list = (labels ?? []).filter(Boolean).slice(0, 20)
  if (list.length < 3) return ''
  return `
【本场已经说过的论据 · 硬约束】
已说过：${list.join('、')}
- 它们已经用掉了，不许再当开头结论、核心数字或收尾金句。
- 同一个数字不第二次原样重复；确实绕不开时，用半句带过（「正如前面提到的流式机制」）立刻换新料。
- 换维度而不是换措辞。还没用过的角度：组件拆分与职责边界、自定义 hooks 的抽象、构建分包与首屏体积、错误边界与异常监控、权限路由、表单与受控组件、长列表虚拟化、缓存与失效策略、可访问性与键盘操作、移动端适配。`
}

function buildLengthLine(
  questionType: QuestionType,
  opts: {
    kbFocus?: { entryTitle: string; entryChars: number }
    charBudgetOverride?: number
    shortVersion?: boolean
    register?: InterviewRegister
  }
): string {
  const { kbFocus, charBudgetOverride, shortVersion = false, register = 'standard' } = opts

  if (typeof charBudgetOverride === 'number' && charBudgetOverride > 0) {
    return `- 字数：这是追问，回答控制在 ${charBudgetOverride} 个中文字符以内。不复述已经讲过的背景，只给新增的部分。`
  }

  if (kbFocus && kbFocus.entryChars > 0) {
    const base = CHAR_TARGETS[questionType]?.target ?? CHAR_TARGETS.general.target
    const floor = Math.max(kbFocus.entryChars, 1)
    const cap = budgetWithKbMatch(Math.max(base, floor), kbFocus.entryChars)
    return `- 字数：准备过的知识库条目「${kbFocus.entryTitle}」（${kbFocus.entryChars} 字）是这题的第一事实源。下限 ${floor} 字，上限 ${Math.max(cap, floor)} 字。保留每一点、顺序与事实细节，用口语讲全，不压缩成摘要；条目里出现的 100% 改写成有实验范围的说法；条目末尾的问句绝不念出来。`
  }

  if (questionType === 'intro' && shortVersion) {
    return `- 字数：简短自我介绍，控制在 ${SHORT_INTRO_CHARS} 字以内（目标 650 到 720）；保留核心定位、主打项目、岗位匹配与短板，副项目并成一句。被要求「一句话」时用 100 到 150 字。`
  }

  if (register === 'hr_daily') {
    return `- 字数：HR 或日常题，控制在 ${HR_DAILY_MAX_CHARS} 字以内（目标 60 到 100），最多 3 句口语，最多 1 个具体事实，不用序号，不加客套收尾。`
  }

  if (register === 'tech_deep') {
    return `- 字数：技术深水区，控制在 ${TECH_DEEP_MAX_CHARS} 字以内（目标 150 到 220）；开头一句硬结论，随后三个短点（第一、第二、第三），每点给具体机制或可核验细节。`
  }

  const tier = CHAR_TARGETS[questionType] ?? CHAR_TARGETS.general
  return `- 字数目标：不超过 ${tier.target} 个中文字符。结构优先于字数：题目要求多个分支或多个部分时，先把每一条讲完再收尾（弹性上限约 ${tier.elastic} 字），在下一个完整句号处停下。不凑字，也不砍半截。`
}

/* ========================================================================== *
 * 系统提示词装配
 * ========================================================================== */

export function buildSystemPrompt(params: {
  context: string
  knowledgeBases: KnowledgeBase[]
  activeIDs: string[]
  recentTurns?: ConversationTurn[]
  kbLimits?: KnowledgeBaseLimits
  onKbTruncated?: (info: KbTruncationInfo) => void
  questionType?: QuestionType
  kbFocus?: { entryTitle: string; entryChars: number }
  charBudgetOverride?: number
  presetTip?: PresetTip
  alreadyMentioned?: string[]
  shortVersion?: boolean
  register?: InterviewRegister
  kbPlacement?: 'prefix' | 'tail'
  preparedBlock?: string
}): string {
  const {
    context,
    knowledgeBases,
    activeIDs,
    recentTurns = [],
    kbLimits,
    onKbTruncated,
    questionType = 'general',
    kbFocus,
    charBudgetOverride,
    presetTip,
    alreadyMentioned = [],
    shortVersion = false,
    register = 'standard',
    kbPlacement = 'prefix',
    preparedBlock = ''
  } = params

  /* ---- 静态前缀：跨题型逐字一致，一字节都不许跟题走 ---- */
  const staticParts: string[] = [ROLE_AND_FORMAT]

  const trimmedContext = (context ?? '').trim()
  if (trimmedContext) {
    staticParts.push(`
--- Background & Target Role ---
${trimmedContext}
---
以上是我的目标岗位、岗位描述、简历与公司调研，是唯一可引用的事实来源。`)
  }

  const roleLens = buildRoleLensDirective(context)
  if (roleLens) staticParts.push(roleLens)

  if (kbPlacement === 'prefix') {
    const kbSection = buildBoundedKnowledgeBaseSection(
      knowledgeBases,
      activeIDs,
      kbLimits,
      onKbTruncated,
      staticParts,
      DYNAMIC_RESERVE_CHARS,
      buildKnowledgeBaseWrap
    )
    if (kbSection) staticParts.push(kbSection)
  }

  staticParts.push(FOLLOW_UP_HANDLING)

  /* ---- 动态段：按题拼装 ---- */
  const dynamicParts: string[] = []

  const history = recentTurns.slice(-8)
  if (history.length > 0) {
    const rendered = history
      .map((turn) => renderHistoryTurn(turn))
      .filter((line) => line.trim().length > 0)
      .join('\n')
    if (rendered) {
      dynamicParts.push(`
--- 本轮之前的对话（已说过的不要复述）---
${rendered}`)
    }
  }

  const alreadyBlock = buildAlreadyMentionedBlock(alreadyMentioned)
  if (alreadyBlock) dynamicParts.push(alreadyBlock)

  dynamicParts.push(FACT_LOCK_BLOCK)
  dynamicParts.push(PUBLIC_RED_LINE)

  if (OBJECTIVE_TYPES.has(questionType)) dynamicParts.push(OBJECTIVE_BINDING)
  if (EXPERIENCE_TYPES.has(questionType)) dynamicParts.push(EXPERIENCE_BINDING)

  if (preparedBlock && preparedBlock.trim()) dynamicParts.push(preparedBlock)

  const typeBlock = QUESTION_TYPE_BLOCKS[questionType] ?? QUESTION_TYPE_BLOCKS.general
  dynamicParts.push(`\n${typeBlock}`)

  dynamicParts.push(buildLengthLine(questionType, { kbFocus, charBudgetOverride, shortVersion, register }))

  if (presetTip && presetTip.content.trim()) {
    dynamicParts.push(`
--- 面试官场景提示：${presetTip.title || '避坑要点'} ---
${presetTip.content.trim()}`)
  }

  if (kbFocus) {
    let answerSource = `
--- 本题的第一事实源 ---
命中条目「${kbFocus.entryTitle}」（${kbFocus.entryChars} 字）。按条目内容与原有顺序用口语讲全，不压缩要点；条目里的 100% 改写成有实验范围的说法；条目末尾的提问句不要念出来。`
    if (alreadyMentioned.length >= 3) {
      answerSource += `
若条目内容与本场已说过的事实冲突，以已述事实为准，并只补这次不同的部分。`
    }
    dynamicParts.push(answerSource)
  }

  if (kbPlacement === 'tail') {
    const kbSection = buildBoundedKnowledgeBaseSection(
      knowledgeBases,
      activeIDs,
      kbLimits,
      onKbTruncated,
      [...staticParts, ...dynamicParts],
      DYNAMIC_RESERVE_CHARS,
      buildKnowledgeBaseWrap
    )
    if (kbSection) dynamicParts.push(kbSection)
  }

  return [...staticParts, DYNAMIC_SEPARATOR, ...dynamicParts]
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
}

/* ========================================================================== *
 * 用户消息（题面）
 * ========================================================================== */

/** 多问但不注入阿拉伯数字骨架 —— C 版只提醒「用口播序号答全」。 */
function buildMultiPartHint(rawText: string, questionType: QuestionType): string {
  if (questionType === 'greeting' || questionType === 'confirm') return ''
  const explicit = extractExplicitParts(rawText)
  const marks = (rawText.match(/[?？]/g) ?? []).length
  const parenthetical = hasParentheticalPartList(rawText)
  if (!parenthetical && marks < 2 && explicit.length === 0) return ''
  if (explicit.length >= 3) {
    return `\n这题一口气问了 ${explicit.length} 件事（第 ${explicit.join('、')} 问）。第一问正常展开，其余每问压到两句以内，用口播序号把它们全部覆盖，不跳题。`
  }
  return `\n这题含多个诉求，按口播序号（第一、第二）逐项答全，一项不落，不用阿拉伯数字编号。`
}

function buildQuestionPromptCore(
  rawText: string,
  answerLanguage = 'zh-CN',
  codeLanguage = 'python',
  questionType: QuestionType = 'general',
  languageOptions?: AnswerLanguageOptions
): string {
  const languageInstruction = answerLanguageLine(
    answerLanguage,
    languageOptions,
    '用中文口述作答。',
    `Answer in ${answerLanguage}.`
  )
  const lower = rawText.toLowerCase()
  const algorithm = questionType === 'algorithm' || isAlgorithmQuestion(rawText)
  const isBaguwen = [
    '原理',
    '区别',
    '什么是',
    '解释',
    '底层',
    '机制',
    '索引',
    '事务',
    '锁',
    '缓存',
    'gc',
    'tcp',
    'http',
    'redis',
    'mysql',
    'kafka'
  ].some((keyword) => lower.includes(keyword))

  const choice = buildChoiceDirective(detectChoiceQuestion(rawText), answerLanguage)
  const multiPart = buildMultiPartHint(rawText, questionType)
  const namedTechs = detectNamedTechs(rawText)

  let core: string
  if (algorithm) {
    core = `面试官出了一道算法题。${languageInstruction}
先一句说清最优思路与数据结构，再给核心函数（可用代码围栏，语言用 ${codeLanguage}），最后一句点明复杂度与边界。不写测试用例，不写长篇证明。`
  } else if (isBaguwen) {
    core = `面试官在考原理。${languageInstruction}
按「大白话本质、线上事故、底层机制、落地示例」四拍讲完，至少落一个可核验的锚点（具体参数或真实故障），不背目录式定义。`
  } else {
    core = `面试官在提问。${languageInstruction}
直接给可以照念的最终回答，不给提纲、不解释思路、不写元话术。`
  }

  const techLine =
    namedTechs.length > 0 && !algorithm
      ? `\n提到的专有名词：${namedTechs.slice(0, 6).join('、')}。这些名词按中文习惯自然说出，不逐个朗读英文拼写。`
      : ''

  const followUpHint = isAmbiguousFollowUp(rawText)
    ? '\n这是上一轮的追问：只讲增量，不复述刚才讲过的背景和结论。'
    : ''
  const cjkLine = CJK.test(rawText) ? '' : '\n题面可能是英文，回答仍用中文口述，专有名词保留原文。'

  return `${core}${multiPart}${followUpHint}${techLine}${choice}${cjkLine}

题面：
${rawText}`
}

export function buildAskBackDirective(rawText: string): string {
  if (!ASK_BACK_PATTERN.test(rawText)) return ''
  return `

【反问环节】面试官把提问权交回给我了，这不是又一道技术题。
给 2 个我可以张嘴就问的内行工程问题，每个一句，附半句为什么关心这个点：
- 挑团队真实存在的工程问题问（现在最头疼的技术债、这套架构里最脆的一环、三个月内要交付什么）；
- 或者问一个能落地的指标（团队怎么看质量、上线节奏、故障复盘怎么做）；
- 或者问这个角色进来先负责哪块、和谁配合最多。
不点评这个邀请，不复述岗位要求，不问薪资福利，不写「以上是我的问题」这类收尾。这是全场唯一允许出现问号的场合，问题必须以问号结尾。`
}

export function buildQuestionPrompt(
  rawText: string,
  answerLanguage = 'zh-CN',
  codeLanguage = 'python',
  questionType: QuestionType = 'general',
  subjectPrefix = '',
  languageOptions?: AnswerLanguageOptions
): string {
  const prompt = buildQuestionPromptCore(
    rawText,
    answerLanguage,
    codeLanguage,
    questionType,
    languageOptions
  )
  let withPrefix = prompt
  if (subjectPrefix) {
    const at = prompt.lastIndexOf(rawText)
    if (at >= 0) withPrefix = `${prompt.slice(0, at)}${subjectPrefix}${prompt.slice(at)}`
  }
  return `${withPrefix}${buildAskBackDirective(rawText)}`
}

/** 供上层与单测使用：本版本注入了哪些 KB 条目（与 v232 语义一致）。 */
export function effectiveTitles(knowledgeBases: KnowledgeBase[], activeIDs: string[]): string[] {
  const active = new Set(activeIDs ?? [])
  return (knowledgeBases ?? [])
    .filter((kb) => !active.size || active.has(kb.id))
    .slice(0, KB_MAX_ENTRIES_PER_REQUEST)
    .flatMap((kb) =>
      (kb.entries ?? []).slice(0, 12).map((entry) => effectiveEntryTitle(entry.title, entry.content))
    )
    .map((title) => title.slice(0, KB_ENTRY_CHAR_LIMIT))
    .filter(Boolean)
}
