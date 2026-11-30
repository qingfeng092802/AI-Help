/**
 * 把当前生效的全部提示词导成一份可读 markdown。
 *
 * 为什么要有这个脚本：提示词分散在 `prompts.ts`（静态前缀 + 题型块 + 动态块）、
 * `promptTypes.ts`（字数指令 + 预算）、`intentRouter.ts`（意图桶 + 反问识别）、
 * `ipc.ts`（extraRules 五条）、`rescueCards.ts`（速答卡）五处，想知道线上到底发出去什么，
 * 唯一可靠的办法是**真跑一遍拼装函数**再把结果 dump 出来 —— 读源码会漏掉条件分支与预算裁剪。
 *
 * 跑法（改完源码要先重新 bundle）：
 *   node -e "const e=require('esbuild');e.buildSync({entryPoints:['src/main/ai/prompts.ts'],bundle:true,platform:'node',format:'cjs',outfile:'.tmp/prompts.cjs',external:['electron'],logLevel:'error'})"
 *   node _qa/prompt-dump.cjs
 */
const fs = require('fs')
const path = require('path')

const P = require('../.tmp/prompts.cjs')
const T = require('../.tmp/promptTypes.cjs')
const R = require('../.tmp/rescueCards.cjs')
const I = require('../.tmp/intentRouter.cjs')

const TYPES = Object.keys(P.QUESTION_TYPE_BLOCKS)

/** 一个「典型」会话：有简历背景、有 JD、有公司信息、两轮历史。 */
const CONTEXT = [
  '候选人：陈延，3 年前端，本科能源与动力工程，2023.07–2025.02 星野科技前端工程师。',
  '项目：Trinity —— 监控平台图表组件库，图表首屏渲染从 3.2s 优化到 1.06 秒。',
  '项目：StackPilot —— 多智能体编排工作台，用 LangGraph 编排，流式走 SSE。',
  '目标岗位：AI 应用开发工程师（前端偏重）。',
  '公司：比特印，做 AI 应用工程落地，团队 40 人。'
].join('\n')

const TURNS = [
  { question: '简单介绍一下你自己。', answer: '面试官好，我主攻前端工程化与 AI 应用。' },
  { question: '你做过最有挑战的项目是什么？', answer: 'Trinity 的图表重写。' }
]

const KB = {
  knowledgeBases: [
    {
      id: 'kb-1',
      name: '面试题库',
      desc: '',
      createdAt: 0,
      updatedAt: 0,
      entries: [
        { id: 'e-1', title: '闭包', content: '闭包是函数与其词法环境的组合；常用于封装私有状态。' },
        { id: 'e-2', title: '事件循环', content: '宏任务与微任务，微任务在当前宏任务结束后清空。' }
      ]
    }
  ],
  activeIDs: ['kb-1']
}

const out = []
const w = (s = '') => out.push(s)

w('# InterviewAssistant 全部提示词（导出快照）')
w()
w(`导出时间：${new Date().toISOString()}`)
w()
w('> 本文件由 `_qa/prompt-dump.cjs` 真跑拼装函数生成，不是从源码抄的 —— 条件分支、预算裁剪后的结果都在里面。')
w()

// ───────────── 一、静态前缀 ─────────────
w('## 一、静态前缀（KV Cache 冻结段，SHA-256 锁定）')
w()
w('拼装顺序：`ROLE_AND_FORMAT` → 背景段 → roleLens 指令 → 知识库段 → `FOLLOW_UP_HANDLING`。**这五段一字都不能动**，`tests/prompt-v2027.test.ts` 逐字锁死。')
w()
w('### 1.1 ROLE_AND_FORMAT')
w()
w('```text')
w(P.ROLE_AND_FORMAT)
w('```')
w()
w('### 1.2 背景段模板（实际内容随用户填写变化）')
w()
w('```text')
w('--- My Background, Target Role, and Company Research ---')
w(CONTEXT)
w('---')
w('Draw on this material whenever it is relevant. Do not read it back verbatim; speak it as something you already know.')
w('```')
w()
w('### 1.3 FOLLOW_UP_HANDLING')
w()
w('```text')
w(P.FOLLOW_UP_HANDLING)
w('```')
w()

// ───────────── 二、题型块 ─────────────
w('## 二、QUESTION_TYPE_BLOCKS（15 个题型）')
w()
TYPES.forEach((t, i) => {
  const body = P.QUESTION_TYPE_BLOCKS[t]
  w(`### 2.${i + 1} ${t}（${body.length} 字符）`)
  w()
  w('```text')
  w(body.trim())
  w('```')
  w()
})

// ───────────── 三、字数指令 ─────────────
w('## 三、LENGTH_INSTRUCTIONS（15 条字数目标）')
w()
w('### 3.1 全局口径 LENGTH_TARGET_RULE')
w()
w('```text')
w(T.LENGTH_TARGET_RULE)
w('```')
w()
w('### 3.2 各题型字数行')
w()
w('| 题型 | 字符数 |')
w('|---|---|')
for (const t of TYPES) w(`| ${t} | ${String(T.LENGTH_INSTRUCTIONS[t] || '').length} |`)
w()
for (const t of TYPES) {
  w(`**${t}**`)
  w()
  w('```text')
  w(String(T.LENGTH_INSTRUCTIONS[t] || '(无)').trim())
  w('```')
  w()
}

// ───────────── 四、动态追加块 ─────────────
w('## 四、动态追加块（每轮拼进 system prompt / user message 末尾，不参与缓存）')
w()
w('### 4.1 FACT_LOCK_BLOCK（P7）')
w()
w('```text')
w(String(P.FACT_LOCK_BLOCK || '').trim())
w('```')
w()
w('### 4.2 ORAL_FORMAT_LINE（P2/P3/P4 总出口，拼在 user message 最末）')
w()
w('```text')
w(String(P.ORAL_FORMAT_LINE || '').trim())
w('```')
w()
w('### 4.3 buildAskBackDirective（P9，反问环节）')
w()
w('```text')
w(P.buildAskBackDirective('反问：如果我顺利入职，前三个月最核心的业务目标是什么？').trim())
w('```')
w()
w('### 4.4 buildSplitBrainGuardBlock（双轨防分裂）')
w()
try {
  w('```text')
  w(
    P.buildSplitBrainGuardBlock({
      mode: 'manual_override',
      spoken: '这个我们团队其实没用过，我只在 demo 里跑过。',
      suggested: '我们线上用 LangGraph 做多智能体编排，QPS 两千。',
      questionType: 'technical',
      question: '你们线上真的用 LangGraph 吗？'
    }).trim()
  )
  w('```')
} catch (e) {
  w(`（调用签名不匹配：${e.message}）`)
}
w()

// ───────────── 五、完整 system prompt ─────────────
w('## 五、system prompt（前缀只印一遍，其余题型只印动态段）')
w()
w('> 静态前缀在 15 个题型里逐字相同（这正是缓存能命中的前提），所以这里**只印一份全文**，')
w('> 其余 14 个题型只印「去掉前缀之后」的动态段 —— 题型块、绑定规则、首句规则、字数行、FACT_LOCK 都在动态段里。')
w()
w('### 5.0 完整样例：technical（含前缀）')
w()
const SAMPLE = (() => {
  try {
    return P.buildSystemPrompt({
      context: CONTEXT,
      questionType: 'technical',
      knowledgeBases: KB.knowledgeBases,
      activeIDs: KB.activeIDs,
      recentTurns: TURNS
    })
  } catch (e) {
    return `（拼装失败：${e.message}）`
  }
})()
w('```text')
w(SAMPLE)
w('```')
w()

/** 前缀右边界：FOLLOW_UP_HANDLING 的最后一次出现（与 prompt-v2027.test.ts 同口径）。 */
const FOLLOW = P.FOLLOW_UP_HANDLING
const cutOf = (s) => {
  const at = s.lastIndexOf(FOLLOW)
  return at < 0 ? 0 : at + FOLLOW.length
}

w('### 5.1–5.15 各题型动态段（前缀之后的全部内容）')
w()
w('| 题型 | 全文长度 | 动态段长度 |')
w('|---|---|---|')
const ALL = []
TYPES.forEach((t, i) => {
  let sys = ''
  try {
    sys = P.buildSystemPrompt({
      context: CONTEXT,
      questionType: t,
      knowledgeBases: KB.knowledgeBases,
      activeIDs: KB.activeIDs,
      recentTurns: TURNS
    })
  } catch (e) {
    sys = `（拼装失败：${e.message}）`
  }
  ALL.push([t, sys])
  w(`| ${t} | ${sys.length} | ${sys.length - cutOf(sys)} |`)
})
w()
ALL.forEach(([t, sys], i) => {
  w(`#### 5.${i + 1} ${t}`)
  w()
  w('```text')
  w(sys.slice(cutOf(sys)).trim())
  w('```')
  w()
})

// ───────────── 六、user message ─────────────
w('## 六、user message（各分支）')
w()
const USER_CASES = [
  ['普通概念题', '什么是闭包？', 'concept'],
  ['多分项设计题', '设计一个短链系统，需要考虑 1. 高并发发号 2. 缓存穿透 3. 存储扩容 4. 监控告警', 'design'],
  ['手写代码题', '手写一个 Promise.all 的实现', 'algorithm'],
  ['反问环节', '反问：如果我顺利入职，前三个月最核心的业务目标是什么？', 'general']
]
USER_CASES.forEach(([label, raw, type], i) => {
  w(`### 6.${i + 1} ${label}（${type}）`)
  w()
  w('```text')
  w(P.buildQuestionPrompt(raw, 'zh-CN', 'python', type))
  w('```')
  w()
})

// ───────────── 七、其他 prompt ─────────────
w('## 七、其它提示词')
w()
const OTHERS = [
  ['自我介绍（独立入口 buildSelfIntroPrompt）', () => {
    const r = P.buildSelfIntroPrompt({ methodology: '（方法论正文略，来自内置 presets）', resume: CONTEXT, jd: 'AI 应用开发工程师（前端偏重）' })
    return `${r.system}\n\n──── user ────\n${r.user}`
  }],
  ['公司调研', () => P.buildCompanyResearchSystemPrompt(false)],
  ['模拟面试出题', () => P.buildMockQuestionSystemPrompt({ role: 'AI 应用开发', context: CONTEXT, answerLanguage: 'zh-CN' })],
  ['模拟面试反馈', () => P.buildMockFeedbackSystemPrompt('中文')],
  ['模拟面试总结', () => P.buildMockSummarySystemPrompt('中文')]
]
for (const [label, fn] of OTHERS) {
  try {
    const text = String(fn())
    w(`### ${label}（${text.length} 字符）`)
    w()
    w('```text')
    w(text.trim())
    w('```')
    w()
  } catch (e) {
    w(`### ${label} —— 调用签名不匹配，跳过：${e.message}`)
    w()
  }
}

// ───────────── 八、速答卡 ─────────────
w('## 八、速答卡（rescueCards.ts，0ms 直出，不进模型）')
w()
for (const card of R.RESCUE_CARDS) {
  w(`### ${card.id} · ${card.title}`)
  w()
  w(`- 匹配正则：\`${String(card.pattern)}\``)
  w(`- 开口锚点：${card.anchor}`)
  w(`- 正文（${card.answer.length} 字）：${card.answer}`)
  w(`- 提纲：${card.cues.join(' / ')}`)
  w()
}

// ───────────── 九、意图桶 ─────────────
w('## 九、意图路由桶（intentRouter.ts）')
w()
w('| 桶 | 正则 | 条目 |')
w('|---|---|---|')
for (const b of I.INTENT_BUCKETS) {
  w(`| ${b.id} | \`${String(b.pattern)}\` | ${(b.entries || []).map(String).join(' / ')} |`)
}
w()
if (I.ASK_BACK_PATTERN) {
  w(`反问识别正则：\`${String(I.ASK_BACK_PATTERN)}\``)
  w()
}

const text = out.join('\n')
const file = path.join(__dirname, 'prompt-dump-2026-11-30.md')
fs.writeFileSync(file, text, 'utf8')
console.log(`写出 ${file}`)
console.log(`总字符 ${text.length}`)