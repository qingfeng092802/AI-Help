import fs from 'node:fs'
import path from 'node:path'
import {
  ROLE_AND_FORMAT,
  QUESTION_TYPE_BLOCKS,
  FOLLOW_UP_HANDLING,
  SPLIT_BRAIN_OVERLAP_THRESHOLD,
  buildSplitBrainGuardBlock,
  buildSystemPrompt,
  buildQuestionPrompt,
  renderHistoryTurn,
  buildSelfIntroPrompt,
  buildStructuredTechnicalSystemPrompt,
  buildCompanyResearchSystemPrompt,
  buildMockQuestionSystemPrompt,
  buildMockFeedbackSystemPrompt,
  buildMockSummarySystemPrompt
} from '../src/main/ai/prompts'
import { buildSubjectPrefix } from '../src/shared/kbMatch'
import {
  charBudgetForParts,
  LENGTH_INSTRUCTIONS,
  QUESTION_BUDGETS,
  QUESTION_TYPE_LABELS
} from '../src/shared/promptTypes'
import type { QuestionType } from '../src/shared/promptTypes'

/**
 * 版本号直接读 package.json，不再手写。
 *
 * 以前 OUT 硬编码成 `PROMPTS-EXPORT-2.0.21.md`，每次发版都要改一行；
 * 漏改就会拿旧版提示词冒充当前版本。导出文档是「这一版到底发了什么提示词」
 * 的凭据，版本号必须跟包走。
 */
const pkg = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8')
) as { version: string }
const VERSION = pkg.version
const OUT = path.resolve(__dirname, '..', 'docs', `PROMPTS-EXPORT-${VERSION}.md`)
const now = new Date()
const EXPORT_DATE = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

const fence = (text: string): string => '````text\n' + text.replace(/\r\n/g, '\n') + '\n````'

const systemFor = (type: QuestionType): string =>
  buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: type
  })

/**
 * 从真实系统提示词里切出「题型绑定块」。
 *
 * 旧实现假设顺序是 `ROLE → 题型块 → ... → FOLLOW-UP HANDLING`，用
 * `full.startsWith(ROLE + 题型块)` 判断。KV Cache 重构后 FOLLOW_UP_HANDLING
 * 被挪进了 staticParts（排在题型块**之前**），于是 startsWith 恒为 false、
 * 所有题型都导出成「（无绑定块）」——2.0.21 快照里就是错的。
 *
 * 现在改成先定位题型块，再截到「首句规则 / LENGTH 行」之前：
 * dynamicParts 的顺序是 `题型块 + 绑定块 + 首句规则 + \n\n + LENGTH`。
 */
const bindingFor = (type: QuestionType): string => {
  const typeBlock = QUESTION_TYPE_BLOCKS[type]
  const full = systemFor(type)
  const start = full.indexOf(typeBlock)
  if (start < 0) return ''
  const rest = full.slice(start + typeBlock.length)
  const stop = rest.search(
    /\n\n(?:PROJECT )?FIRST SENTENCE RULE:|\n\n- (?:HARD )?LENGTH/
  )
  return rest.slice(0, stop >= 0 ? stop : rest.length).trim()
}

/**
 * 追问处理段。
 *
 * v2.0.21 起 `FOLLOW_UP_HANDLING` 已从模块导出（单测要靠它标出静态前缀的
 * 准确边界），这里直接用常量，不再靠字符串切分去猜。
 */
const followUpBlock = (): string => FOLLOW_UP_HANDLING.trim()

const syntheticBackground = [
  '【示例候选人背景】',
  '目标岗位：AI 应用开发工程师（公开课方向）',
  '岗位描述：负责 AI 应用/Agent 的工程落地与公开课案例开发。',
  '',
  '【示例简历】',
  '能源与动力工程本科；主创过一个多 Agent 检索评测项目，负责状态机编排与检索消融；',
  '做过只读 Text-to-SQL 问数，使用查询只读模式、Authorizer 白名单、前置语句检查和 query_only。',
  '',
  '【示例公司调研】',
  '公司主要做企业技术培训与公开课，岗位强调工程落地、案例开发和教学表达。'
].join('\n')

const syntheticTurns = [
  {
    id: 't1',
    question: '先介绍一下你的项目。',
    answer: '我主创过一个多 Agent 检索评测项目，负责状态机编排和检索消融。',
    category: '项目深挖',
    feedback: '',
    suggestedAnswer: '',
    score: 0,
    dimensions: null,
    speakerLabel: 'interviewer',
    createdAt: 1
  },
  {
    id: 't2',
    question: '检索消融是怎么做的？',
    answer: '固定语料和题目，只换检索方式，观察 nDCG@5 的变化。',
    category: '项目深挖',
    feedback: '',
    suggestedAnswer: '',
    score: 0,
    dimensions: null,
    speakerLabel: 'interviewer',
    createdAt: 2
  }
] as any

const syntheticKb = [
  {
    id: 'kb1',
    name: '示例课程资料',
    desc: '用于演示知识库段落的虚构资料',
    createdAt: 1,
    updatedAt: 1,
    entries: [
      {
        id: 'e1',
        title: '示例条目：检索链路',
        content: '示例条目正文：检索链路分为召回、重排、生成三步。',
        aliases: [],
        isEnabled: true,
        createdAt: 1,
        updatedAt: 1
      }
    ]
  }
] as any

const fullExample = buildSystemPrompt({
  context: syntheticBackground,
  knowledgeBases: syntheticKb,
  activeIDs: ['kb1'],
  recentTurns: syntheticTurns,
  questionType: 'design',
  kbFocus: { entryTitle: '示例条目：检索链路', entryChars: 30 }
})

const presetExample = buildSystemPrompt({
  context: syntheticBackground,
  knowledgeBases: [],
  activeIDs: [],
  questionType: 'behavioral',
  presetTip: {
    title: '示例行为面资料',
    content: '示例方法：先给态度，再给证据，最后给边界。'
  }
})
const presetStart = presetExample.indexOf('--- Built-in Interview Playbook:')
const presetBlock = presetStart >= 0 ? presetExample.slice(presetStart) : ''

const kbOnlyExample = buildSystemPrompt({
  context: '',
  knowledgeBases: syntheticKb,
  activeIDs: ['kb1'],
  questionType: 'design'
})
const kbStart = kbOnlyExample.indexOf('--- Selected Knowledge Bases ---')
const kbEnd = kbOnlyExample.indexOf('\n---\n', kbStart + 10)
const kbBlock = kbStart >= 0 && kbEnd > kbStart ? kbOnlyExample.slice(kbStart, kbEnd + 5) : ''

const followupLengthExample = buildSystemPrompt({
  context: '',
  knowledgeBases: [],
  activeIDs: [],
  questionType: 'design',
  charBudgetOverride: 200
})
const followupLengthLine = followupLengthExample
  .split('\n')
  .find((line) => line.startsWith('- LENGTH: this is a follow-up turn.')) ?? ''

const qTypes = Object.keys(QUESTION_TYPE_BLOCKS) as QuestionType[]

const lines: string[] = []
lines.push(`# 项目 Prompt 导出（v${VERSION}）`)
lines.push('')
lines.push(`> 导出时间：${EXPORT_DATE}`)
lines.push('> 源码：`src/main/ai/prompts.ts`、`src/shared/promptTypes.ts`、`src/shared/kbMatch.ts`')
lines.push('> 生成方式：**直接调用应用真实函数**（`buildSystemPrompt` / `buildQuestionPrompt` / `buildSplitBrainGuardBlock` 等）后落盘，不是手抄。')
lines.push('> 示例中的候选人、简历、公司、知识库、口述均为虚构占位，不含个人数据。')
lines.push('> 代码围栏使用四个反引号，方便直接复制。')
lines.push('> 历史快照 `PROMPTS-EXPORT.md`（v2.0.11）与各版本的 `PROMPTS-EXPORT-<版本>.md` 保留不动，本文是当前版本。')
lines.push('')
lines.push('## 0. 调用链路')
lines.push('')
lines.push('| 功能 | 系统提示词 | 用户消息 | 备注 |')
lines.push('| --- | --- | --- | --- |')
lines.push('| 实时答题 | `buildSystemPrompt()` | `buildQuestionPrompt()` | 主链路，按题型拼装 |')
lines.push('| 截图答题 | `buildStructuredTechnicalSystemPrompt()` | `buildQuestionPrompt()` | 截图 OCR 后走结构化技术答 |')
lines.push('| 一键自我介绍 | `buildSelfIntroPrompt().system` | `buildSelfIntroPrompt().user` | 方法论 + 简历 + JD |')
lines.push('| 公司调研 | `buildCompanyResearchSystemPrompt()` | 抓官网 / 搜索结果 | 分 `fromSearch` 两种口径 |')
lines.push('| 模拟面试出题 | `buildMockQuestionSystemPrompt()` | 背景 + JD + 知识库 | 只输出 JSON |')
lines.push('| 模拟面试评分 | `buildMockFeedbackSystemPrompt()` | 题目 + 答案 + 背景 | 四维评分，只输出 JSON |')
lines.push('| 模拟面试总评 | `buildMockSummarySystemPrompt()` | 整场逐题记录 | 只输出 JSON |')
lines.push('')
lines.push('---')
lines.push('')
lines.push('## 0.1 一次实时答题请求到底发了什么')
lines.push('')
lines.push('系统提示词由 `buildSystemPrompt()` 拼成，**顺序被 KV Cache 锁死**：')
lines.push('前面几段在同一场面试里逐字节不变，DeepSeek 的前缀缓存每轮都能命中；')
lines.push('变化的全部堆在最后。任何把「按题变化」的内容塞进前面的改动，都会让缓存命中率掉下来。')
lines.push('')
lines.push('| 位置 | 段 | 是否随题变化 | 说明 |')
lines.push('| --- | --- | --- | --- |')
lines.push('| 静态 1 | `ROLE_AND_FORMAT` | 否 | 身份 + 格式铁律 + ASR 纠错 + 口播自然度 |')
lines.push('| 静态 2 | `My Background, Target Role, and Company Research` | 否 | 本场 `context`（简历/JD/公司调研） |')
lines.push('| 静态 3 | 岗位视角 `buildRoleLensDirective()` | 否 | 只在检到前端岗时出现 |')
lines.push('| 静态 4 | `Selected Knowledge Bases` | 否 | 勾选的知识库正文 |')
lines.push('| 静态 5 | `FOLLOW-UP HANDLING` | 否 | 追问怎么接（只答增量） |')
lines.push('| 动态 1 | `Recent Interview Conversation` | 是 | 最近 8 轮，v2.0.21 起按「双轨」渲染 |')
lines.push('| 动态 2 | 证据抑制 `CROSS-ANSWER REUSE` | 是 | 本场已经用过的硬论据清单 |')
lines.push('| 动态 3 | 题型块 + 绑定块 + 首句规则 + `LENGTH` 行 | 是 | 决定这题怎么答、答多长 |')
lines.push('| 动态 4 | `Built-in Interview Playbook` | 是 | 行为面命中内置避坑资料时 |')
lines.push('| 动态 5 | `Answer Source For This Question` | 是 | 命中的知识库条目 |')
lines.push('')
lines.push('用户消息 = `buildQuestionPrompt()` 的输出，末尾再挂上 `extraRules`：')
lines.push('寒暄 / 纯追问 / 重复题 / 回避性追问等等的临时约束，以及 v2.0.21 的圆场块（见 3.5）。')
lines.push('')

lines.push('## 1. 实时答题系统提示词')
lines.push('')
lines.push('### 1.1 公共块 `ROLE_AND_FORMAT`')
lines.push(fence(ROLE_AND_FORMAT))
lines.push('')

lines.push('### 1.2 题型块 `QUESTION_TYPE_BLOCKS`')
for (const type of qTypes) {
  lines.push(`#### ${type} · ${QUESTION_TYPE_LABELS[type]}`)
  lines.push(fence(QUESTION_TYPE_BLOCKS[type]))
}
lines.push('')

lines.push('### 1.3 题型绑定块 `buildQuestionBinding`')
lines.push('')
lines.push('实际输出中，固定前缀是 ROLE → 背景 → 知识库 → FOLLOW-UP；题型块和绑定块属于动态段，位于 Recent 之后、LENGTH 之前。')
lines.push('')
lines.push('| 题型 | 绑定块 |')
lines.push('| --- | --- |')
lines.push('| project / behavioral / intro / fit | `RESUME-BOUND (STRONG)` |')
lines.push('| technical / general / algorithm / company | `OBJECTIVE KNOWLEDGE (DIRECT)` |')
lines.push('| concept | `OBJECTIVE KNOWLEDGE (DIRECT)` + `CONCEPT UNKNOWN FALLBACK` |')
lines.push('| design | 无绑定块（题型块自身已含设计规则） |')
lines.push('| greeting / confirm / duplicate / fact | 无绑定块 |')
lines.push('')
for (const type of ['project', 'technical', 'concept', 'design'] as QuestionType[]) {
  const binding = bindingFor(type)
  lines.push(`#### ${type} 的绑定块`)
  lines.push(binding ? fence(binding) : '（无绑定块）')
}
lines.push('')

lines.push('### 1.4 追问处理 `FOLLOW_UP_HANDLING`')
lines.push(fence(followUpBlock()))
lines.push('')

lines.push('### 1.5 长度约束 `LENGTH_INSTRUCTIONS`')
lines.push('')
lines.push('| 题型 | 预算（maxChars / minTokens） |')
lines.push('| --- | --- |')
for (const type of qTypes) {
  const budget = QUESTION_BUDGETS[type]
  lines.push(`| ${type} | ${budget.maxChars} / ${budget.minTokens} |`)
}
lines.push('')
for (const type of qTypes) {
  lines.push(`#### ${type}`)
  lines.push(fence(LENGTH_INSTRUCTIONS[type]))
}
lines.push('')
lines.push('### 1.6 首句规则')
lines.push('')
lines.push('除 `greeting` / `confirm` 外，系统提示词末尾会追加：')
lines.push(fence('FIRST SENTENCE RULE: the first sentence must be the core conclusion AND must contain at least one quantified detail (30%, 200ms, 2个, 3人, 400 毫秒). Only use a number that the facts support; if no number is supported, use the most concrete specific fact available — never invent a metric.'))
lines.push('')
lines.push('### 1.7 动态段落')
lines.push('')
lines.push('- `--- My Background, Target Role, and Company Research ---` + `context`')
lines.push('- `--- Recent Interview Conversation ---` + 最近 8 轮问答')
lines.push('- `--- Selected Knowledge Bases ---` + 勾选的知识库')
lines.push('- `--- Answer Source For This Question ---` + 命中的知识库条目')
lines.push('- `--- Built-in Interview Playbook: 标题 ---` + 行为面内置资料')
lines.push('')
lines.push('#### 知识库段（未命中具体条目时）')
lines.push(fence(kbBlock || '（未生成）'))
lines.push('')
lines.push('#### 完整示例：design + 背景 + 历史 + 命中知识库')
lines.push(fence(fullExample))
lines.push('')
lines.push('#### 行为面内置资料的注入段')
lines.push(fence(presetBlock || '（未生成）'))
lines.push('')
lines.push('#### 追问/质疑时的长度行')
lines.push(fence(followupLengthLine || '（未生成）'))
lines.push('')

/* ==========================================================================
 * 2. v2.0.21 双轨事实与圆场块
 * ========================================================================== */

const spokenTurn = {
  id: 't-spoken',
  question: '你平时主要用什么开发工具？',
  answer:
    '我用 Claude Code 做主力工具，配合 MCP 把浏览器和数据库都接进来，首字延迟从 1.2 秒降到 0.7 秒，降幅 40%。',
  actualSpokenAnswer: '其实我用的是 Codex 那个工具，主要拿它写脚本和改配置。',
  truthSource: 'mic_captured',
  createdAt: 3
} as any

const plainTurn = {
  id: 't-plain',
  question: '介绍一下你做的 Agent 项目。',
  answer: '我用 LangGraph 搭了一个多 Agent 的求职助手，负责状态机编排与检索消融。',
  createdAt: 4
} as any

const guardA = buildSplitBrainGuardBlock({
  previousTurn: spokenTurn,
  currentQuestion: '那你觉得它和别的工具比优势在哪？',
  questionType: 'technical'
})
const guardB = buildSplitBrainGuardBlock({
  previousTurn: plainTurn,
  currentQuestion: '为什么喜欢它？',
  questionType: 'general'
})
const guardNone = buildSplitBrainGuardBlock({
  previousTurn: { ...spokenTurn, actualSpokenAnswer: '嗯，对' },
  currentQuestion: '那你觉得瓶颈在哪？',
  questionType: 'technical'
})
const subjectPrefix = buildSubjectPrefix('那有哪些坑？', 'Redis 和 MySQL 的区别是什么')

lines.push('## 2. 双轨事实（v2.0.21 新增）')
lines.push('')
lines.push('系统里同时存在两份「答案」：')
lines.push('')
lines.push('| 字段 | 是什么 | 谁写的 |')
lines.push('| --- | --- | --- |')
lines.push('| `answer` | AI 给出的**建议稿** | 模型 |')
lines.push('| `actualSpokenAnswer` | 候选人**嘴上的实际口述** | 麦克风采样 / Alt+E 手动纠偏 |')
lines.push('| `truthSource` | 这份口述是哪来的 | `ai_assumed`（默认，没采到）/ `mic_captured` / `manual_override` |')
lines.push('')
lines.push('### 2.1 历史怎么渲染 `renderHistoryTurn()`')
lines.push('')
lines.push('模型看到 `My previous answer:` 就会认为「这是我说的」，顺着一个候选人从未说过的方案往下接 —— 双轨分裂就是这么来的。')
lines.push('有口述时历史只陈述口述，AI 建议稿降级成「候选方案」。')
lines.push('')
lines.push('#### 有口述（说的和写的不一样）')
lines.push(fence(renderHistoryTurn(spokenTurn)))
lines.push('#### 没有口述（照旧）')
lines.push(fence(renderHistoryTurn(plainTurn)))
lines.push('')
lines.push('### 2.2 圆场块 `buildSplitBrainGuardBlock()`')
lines.push('')
lines.push('两个**互斥**分支，只往用户消息尾部的 `extraRules` 贴，绝不进静态前缀。')
lines.push('返回空串表示不需要注入。')
lines.push('')
lines.push(`#### 分支 A · \`ground_truth_override\`（口述与建议稿重合 < ${SPLIT_BRAIN_OVERLAP_THRESHOLD}）`)
lines.push('')
lines.push('面试官听到的是口述、追问也是冲口述去的，再提原方案等于自曝提词器。')
lines.push(fence(guardA || '（未触发）'))
lines.push('#### 分支 B · `ambiguous_followup_guard`（没有口述 + 当前是模糊追问）')
lines.push('')
lines.push('上一轮没有口述证据，任何具体产品名都是猜的 —— 猜错会比不答更快露馅。')
lines.push(fence(guardB || '（未触发）'))
lines.push('#### 不触发的例子：口述只是「嗯，对」')
lines.push('')
lines.push('自动采到的碎片与建议稿重合度天然接近 0，不设长度门槛的话一句「嗯」就能把整段建议稿作废。')
lines.push(fence(guardNone || '（空串，不注入）'))
lines.push('')
lines.push('### 2.3 承接上题 `buildSubjectPrefix()`')
lines.push('')
lines.push('短追问（「那有哪些坑？」「还有吗」）在题面第 0 位挂一句锚点，让模型知道在问谁。')
lines.push('前缀只贴在最外层：`buildQuestionPrompt` 内部的分支判定仍然只看原句，')
lines.push('否则上一题里的「区别」会把「有哪些坑」误送进八股分支。')
lines.push(fence(subjectPrefix || '（不承接）'))
lines.push('')
lines.push('挂上之后的用户消息开头：')
lines.push(fence(buildQuestionPrompt('那有哪些坑？', 'zh-CN', 'python', 'technical', subjectPrefix)))
lines.push('')

lines.push('## 3. 实时答题用户消息 `buildQuestionPrompt()`')
lines.push('')

const promptExamples: Array<[string, string]> = [
  [
    '普通题（无技术解析、无分项）',
    buildQuestionPrompt('请介绍一下你的项目。', 'zh-CN', 'python', 'project')
  ],
  [
    '八股/技术知识题',
    buildQuestionPrompt('const 关键字的作用', 'zh-CN', 'python', 'technical')
  ],
  [
    '算法题',
    buildQuestionPrompt(
      '算法题：给你一个整数数组 nums，找出一个子数组，元素和最大，返回这个最大子数组和。',
      'zh-CN',
      'python',
      'algorithm'
    )
  ],
  [
    '点名技术 + 两个分项（Q7 形态）',
    buildQuestionPrompt(
      'DeepSeek Harness“一切皆插件”，如果要给它开发一个自定义工具插件，插件需要实现哪些接口？怎么测试它？',
      'zh-CN',
      'python',
      'design'
    )
  ],
  [
    '括号四维（Q9 形态）',
    buildQuestionPrompt(
      '自研 vs 用开源 Agent 框架，决策时看哪些因素（可控性、社区、维护、锁定风险）？',
      'zh-CN',
      'python',
      'design'
    )
  ]
]
for (const [title, text] of promptExamples) {
  lines.push(`### ${title}`)
  lines.push(fence(text))
}
lines.push('')
lines.push('> 注意：Q9 的「锁定风险」含单字「锁」，会命中 `isBaguwen`，但多分项分支优先于八股分支，当前使用 multi-part 模板；后续可收窄 `isBaguwen` 的单字「锁」。')
lines.push('')

lines.push('## 4. 其他链路')
lines.push('')
const intro = buildSelfIntroPrompt({
  methodology: '【示例方法论】身份 → 一个最硬的证据 → 与岗位的匹配。',
  resume: '【示例简历】能源与动力工程本科；主创多 Agent 检索评测项目。',
  jd: '【示例 JD】AI 应用开发工程师（公开课方向）。'
})
lines.push('### 4.1 一键自我介绍')
lines.push('#### system')
lines.push(fence(intro.system))
lines.push('#### user')
lines.push(fence(intro.user))
lines.push('')

lines.push('### 4.2 截图答题系统提示词')
lines.push(fence(buildStructuredTechnicalSystemPrompt({
  context: syntheticBackground,
  knowledgeBases: [],
  activeIDs: []
})))
lines.push('')

lines.push('### 4.3 公司调研')
lines.push('#### 抓官网（fromSearch=false）')
lines.push(fence(buildCompanyResearchSystemPrompt(false)))
lines.push('#### 联网检索（fromSearch=true）')
lines.push(fence(buildCompanyResearchSystemPrompt(true)))
lines.push('')

lines.push('### 4.4 模拟面试 · 出题')
lines.push(fence(buildMockQuestionSystemPrompt('中文', 5, 'normal')))
lines.push('### 4.5 模拟面试 · 单题评分')
lines.push(fence(buildMockFeedbackSystemPrompt('中文')))
lines.push('### 4.6 模拟面试 · 整场总评')
lines.push(fence(buildMockSummarySystemPrompt('中文')))
lines.push('')

lines.push('## 5. 题型路由与预算')
lines.push('')
lines.push('分类实现：`src/shared/promptTypes.ts` 的 `classifyQuestionType()`。顺序：')
lines.push('')
lines.push('`screenshot → duplicate → greeting → confirm → algorithm → fit → company → concept → 括号三维/动作任务 → design → technical → fact → intro → project → behavioral → general`')
lines.push('')
lines.push('| 题型 | 名称 | 字数上限 | maxTokens |')
lines.push('| --- | --- | --- | --- |')
for (const type of qTypes) {
  lines.push(`| ${type} | ${QUESTION_TYPE_LABELS[type]} | ${QUESTION_BUDGETS[type].maxChars} | ${QUESTION_BUDGETS[type].minTokens} |`)
}
lines.push('')
lines.push(
  `> 注：多分项题按分项数放宽预算，上限 640 字（\`charBudgetForParts()\`）。` +
    `design 基准 ${QUESTION_BUDGETS.design.maxChars} 字，3 / 4 / 5 项分别为 ` +
    `${charBudgetForParts('design', 3)} / ${charBudgetForParts('design', 4)} / ${charBudgetForParts('design', 5)} 字；` +
    `2 项且点名开源项目时放宽到 ${charBudgetForParts('design', 2, true)} 字。` +
    `裁剪时若回答承诺“分三层”等且已写满，另有 180 字额外放宽。`
)

fs.writeFileSync(OUT, lines.join('\n') + '\n', 'utf8')
console.log('wrote', OUT, lines.join('\n').length, 'chars')
