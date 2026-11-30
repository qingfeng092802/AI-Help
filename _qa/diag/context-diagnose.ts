/**
 * 只读诊断：打印 #40 / #10 / #38 的真实拼装上下文。
 *
 * 为什么需要它：三版评分里 #40 连续垫底（4.50 → 5.50 → 5.00），大段在背
 * 「七家厂商四十六个模型、九百多条契约测试」；#10 / #38 反复偏短、后半段没讲。
 * 这可能是①知识库检索误命中把题劫持了、②档位路由（题型/预算/register）给错、
 * ③模型自己跑偏。改提示词之前必须先在**同一配置**下看清拼进去的到底是什么。
 *
 * 只读：不写任何文件、不改业务代码、不调模型。所有调用的都是应用真实模块
 * （classifyQuestionType / findKbMatch / planKbInjection / buildSystemPrompt），
 * 参数按 src/main/ipc.ts 的调用点逐项对齐（kbRetrievalEnabled=true、同一份
 * 简历/JD 上下文、真实知识库、单轮无历史）。
 *
 * 用法：node _qa/diag/run-context-diagnose.cjs
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { buildSystemPrompt, DEFAULT_KB_LIMITS, FOLLOW_UP_HANDLING } from '../../src/main/ai/prompts'
import {
  QUESTION_BUDGETS,
  HR_DAILY_MAX_CHARS,
  TECH_DEEP_MAX_CHARS,
  charBudgetForParts,
  classifyInterviewRegister,
  classifyQuestionType,
  detectNamedTechs,
  extractExplicitParts
} from '../../src/shared/promptTypes'
import type { KnowledgeBase } from '../../src/shared/types'
import { budgetWithKbMatch, findKbMatch } from '../../src/shared/kbMatch'
import { planKbInjection } from '../../src/shared/kbRetrieval'
import { computeFollowupDepth, decayedCharBudget, detectChallengeSignal } from '../../src/shared/followupBudget'

const ROOT = path.resolve(__dirname, '..', '..')
const INPUT = JSON.parse(fs.readFileSync(path.join(ROOT, '_qa', 'e2e', 'ai-app-input.json'), 'utf8'))

/** 与 ai-app-run.cjs 完全同一份上下文（岗位 + JD + 简历）。 */
const CONTEXT = [
  `目标岗位：${INPUT.role}`,
  '',
  '岗位描述（JD）：',
  INPUT.jd,
  '',
  '候选人简历：',
  INPUT.resume
].join('\n')

const TARGETS = [40, 10, 38]

function readSettings(): { dataDir: string; kbRetrievalEnabled: boolean } {
  const appdata = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  const p = path.join(appdata, 'interview-assistant-win', 'settings.json')
  const j = JSON.parse(fs.readFileSync(p, 'utf8')) as { dataDir?: string; kbRetrievalEnabled?: boolean }
  return {
    dataDir: j.dataDir || path.join(os.homedir(), 'Documents', 'InterviewAssistantData'),
    kbRetrievalEnabled: j.kbRetrievalEnabled !== false
  }
}

function loadKnowledgeBases(dataDir: string): KnowledgeBase[] {
  const p = path.join(dataDir, 'interview-assistant.json')
  const db = JSON.parse(fs.readFileSync(p, 'utf8')) as { knowledgeBases?: KnowledgeBase[] }
  return (db.knowledgeBases || []).map((kb) => ({
    ...kb,
    entries: (kb.entries || []).filter((e) => e.isEnabled !== false)
  }))
}

const zh = (s: string) => String(s || '').replace(/\s/g, '').length

/** 静态前缀长度：与 tests/prompt-v2027.test.ts 同口径（截到 FOLLOW_UP_HANDLING 结束）。 */
function prefixLength(prompt: string): number {
  const at = prompt.lastIndexOf(FOLLOW_UP_HANDLING)
  return at < 0 ? 0 : at + FOLLOW_UP_HANDLING.length
}

const settings = readSettings()
const kbs = loadKnowledgeBases(settings.dataDir)
const activeIDs = kbs.map((kb) => kb.id)
const allEntries = kbs.flatMap((kb) => kb.entries.map((e) => ({ kb: kb.name, title: e.title, chars: zh(e.content) })))

console.log('## 诊断环境')
console.log('')
console.log(`- 数据目录：\`${settings.dataDir}\``)
console.log(`- kbRetrievalEnabled：**${settings.kbRetrievalEnabled}**（诊断按 true 跑）`)
console.log(`- 知识库：${kbs.length} 个 / 启用条目 **${allEntries.length}** 条 / 总 ${allEntries.reduce((s, e) => s + e.chars, 0)} 字`)
console.log(`- 上下文：${CONTEXT.length} 字符（与 ai-app-run.cjs 同一份 role+JD+简历）`)
console.log(`- 历史轮次：0（对齐 saveTurn:false 的单轮作答）`)
console.log('')

const rows: string[] = []
const details: string[] = []

for (const no of TARGETS) {
  const q = INPUT.questions.find((x: { no: number }) => x.no === no)
  if (!q) continue
  const question: string = q.question

  const questionType = classifyQuestionType({ text: question, isDuplicate: false, hasScreenshot: false })
  const register = classifyInterviewRegister(question, questionType)

  const kbMatch = findKbMatch(question, kbs, activeIDs, { enableBM25: false, role: undefined })
  const plan = planKbInjection({
    knowledgeBases: kbs,
    activeIDs,
    question,
    mustInclude: kbMatch,
    enabled: settings.kbRetrievalEnabled
  })

  // —— 与 ipc.ts 逐项对齐的预算推导 ——
  const explicitPartCount = extractExplicitParts(question).length
  const hasNamedTech = detectNamedTechs(question).length > 0
  const rawBudget = kbMatch
    ? budgetWithKbMatch(QUESTION_BUDGETS[questionType].maxChars, kbMatch.entryChars)
    : charBudgetForParts(questionType, explicitPartCount, hasNamedTech)
  const followupDepth = computeFollowupDepth([], question)
  const challenged = detectChallengeSignal(question)
  const charBudget = decayedCharBudget(rawBudget, followupDepth, challenged)
  const registerCap =
    register === 'hr_daily' ? HR_DAILY_MAX_CHARS : register === 'tech_deep' ? TECH_DEEP_MAX_CHARS : undefined
  const effectiveCharBudget = registerCap !== undefined ? Math.min(charBudget, registerCap) : charBudget
  /**
   * 与 ipc.ts:1721-1726 逐字对齐：只有「本文档深/质疑面/环节分档」才该走 override，
   * 首轮普通题必须留 undefined，否则提示词会把首轮说成 "this is a follow-up turn"。
   */
  const budgetOverride =
    followupDepth > 0 || challenged || registerCap !== undefined ? effectiveCharBudget : undefined
  const maxTokens = Math.max(200, Math.min(QUESTION_BUDGETS[questionType].minTokens + 150, Math.ceil(QUESTION_BUDGETS[questionType].minTokens + 150)))

  // —— 真实拼装 ——
  const truncations: string[] = []
  const prompt = buildSystemPrompt({
    context: CONTEXT,
    knowledgeBases: kbs,
    activeIDs,
    kbPlacement: plan.placement,
    recentTurns: [],
    kbLimits: DEFAULT_KB_LIMITS,
    onKbTruncated: (info) => truncations.push(JSON.stringify(info)),
    questionType,
    kbFocus: kbMatch ? { entryTitle: kbMatch.entryTitle, entryChars: kbMatch.entryChars } : undefined,
    charBudgetOverride: budgetOverride
  })

  // 同一题在「完全无知识库」下的拼装，用来把注入字数单独量出来
  const bare = buildSystemPrompt({
    context: CONTEXT,
    knowledgeBases: [],
    activeIDs: [],
    recentTurns: [],
    questionType,
    kbFocus: kbMatch ? { entryTitle: kbMatch.entryTitle, entryChars: kbMatch.entryChars } : undefined,
    charBudgetOverride: budgetOverride
  })

  const prefix = prefixLength(prompt)
  const dyn = zh(prompt.slice(prefix))
  const injected = zh(prompt) - zh(bare)
  const kbHijack = plan.selected.filter((s) => /(AgentDeck|StackPilot|Trinity|SpecKit)/i.test(s.title))

  rows.push(
    `| #${no} | \`${questionType}\` | ${register} | ${QUESTION_BUDGETS[questionType].maxChars} | ${rawBudget} | **${effectiveCharBudget}** | ${
      kbMatch ? `\`${kbMatch.via}\` / ${kbMatch.matchSource}${kbMatch.score != null ? ` / ${kbMatch.score.toFixed(2)}` : ''}` : '未命中'
    } | ${kbMatch ? `${kbMatch.entryTitle}（${kbMatch.entryChars} 字）` : '—'} | ${plan.selected.length} | ${injected} | ${prefix} | ${dyn} | ${zh(prompt)} |`
  )

  details.push(
    [
      `### #${no} ${question.slice(0, 60)}`,
      '',
      `- 题型：\`${questionType}\`（预算 maxChars=${QUESTION_BUDGETS[questionType].maxChars}，maxTokens≥${QUESTION_BUDGETS[questionType].minTokens}）`,
      `- 档位：\`${register}\`${registerCap !== undefined ? `（cap=${registerCap}）` : '（无 cap）'}`,
      `- budgetOverride=${budgetOverride ?? '（首轮普通题，不注入 override）'}；预算链：raw=${rawBudget}（${kbMatch ? `budgetWithKbMatch(${QUESTION_BUDGETS[questionType].maxChars}, ${kbMatch.entryChars})` : `charBudgetForParts(parts=${explicitPartCount}, namedTech=${hasNamedTech ? 'yes' : 'no'})`}）→ depth=${followupDepth} challenged=${challenged} → charBudget=${charBudget} → effective=${effectiveCharBudget}`,
      `- kbMatch：${kbMatch ? `via=\`${kbMatch.via}\` src=\`${kbMatch.matchSource}\` score=${kbMatch.score ?? '—'} entry=「${kbMatch.entryTitle}」entryChars=${kbMatch.entryChars}` : '**未命中**'}`,
      `- 注入计划：placement=\`${plan.placement}\` reason=\`${plan.reason}\` selected=${plan.selected.length} 条`,
      ...plan.selected.map((s) => `  - 选中「${s.title}」${zh(s.content)} 字`),
      `- 命中自家项目名条目：${kbHijack.length ? kbHijack.map((s) => `「${s.title}」`).join('、') : '无'}`,
      `- 拼装长度：整包 ${zh(prompt)} 字 = 静态前缀 ${prefix} 字 + 动态段 ${dyn} 字；知识库注入净增 ${injected} 字`,
      `- 裁剪事件：${truncations.length ? truncations.join(' / ') : '无'}`,
      '- 动态段里真正生效的约束行（长度/知识库/首句）：',
      ...prompt
        .slice(prefix)
        .split('\n')
        .filter((l) => /(\d+\s*(字|chars)|LENGTH|KB REFERENCE|以它为准|entri|FIRST SENTENCE)/i.test(l))
        .map((l) => `  - ${l.trim()}`)
    ].join('\n')
  )
}

console.log('## 一、三题路由与注入总表')
console.log('')
console.log('| 题号 | questionType | register | 题型预算 | raw 预算 | 实际 charBudget | kbMatch via/score | 命中条目标题（字数） | 注入条目数 | 注入净增字数 | 静态前缀 | 动态段 | 整包 |')
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|')
for (const r of rows) console.log(r)
console.log('')
console.log('## 二、逐题明细')
console.log('')
for (const d of details) {
  console.log(d)
  console.log('')
}

console.log('## 三、知识库全量清单（19 条对照用）')
console.log('')
console.log('| # | 库 | 条目标题 | 字数 |')
console.log('|---|---|---|---|')
allEntries.forEach((e, i) => console.log(`| ${i + 1} | ${e.kb} | ${e.title} | ${e.chars} |`))