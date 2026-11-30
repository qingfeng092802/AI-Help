/**
 * 只读导出：把当前桌面版（v2.0.32）**真实下发的 system prompt 全文**导出来。
 *
 * 与 context-diagnose.ts 同一套调用链（参数逐项对齐 src/main/ipc.ts），
 * 区别只是它不分析、只把拼装结果原样写成 Markdown：
 *   · 静态前缀 / 动态段 的分界处插一行 `<<< 动态段从这里开始 >>>`
 *   · 每个题目前给出题型、档位、预算、kbFocus、字数
 *
 * 只读：不写库、不建会话、不调模型；产物只有 _qa/diag/out/ 下的 md。
 *
 * 用法：node _qa/diag/run-dump-prompt.cjs [输入json] [输出md]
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
const INPUT_PATH = process.argv[2] || path.join(ROOT, '_qa', 'e2e', 'ai-app-input-r10.json')
const OUT_PATH = process.argv[3] || path.join(ROOT, '_qa', 'diag', 'out', 'prompt-dump-v2.0.32.md')
const INPUT = JSON.parse(fs.readFileSync(INPUT_PATH, 'utf8'))

const CONTEXT = [
  `目标岗位：${INPUT.role}`,
  '',
  '岗位描述（JD）：',
  INPUT.jd,
  '',
  '候选人简历：',
  INPUT.resume
].join('\n')

function readSettings(): { dataDir: string; kbRetrievalEnabled: boolean } {
  const appdata = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  const j = JSON.parse(fs.readFileSync(path.join(appdata, 'interview-assistant-win', 'settings.json'), 'utf8')) as {
    dataDir?: string
    kbRetrievalEnabled?: boolean
  }
  return {
    dataDir: j.dataDir || path.join(os.homedir(), 'Documents', 'InterviewAssistantData'),
    kbRetrievalEnabled: j.kbRetrievalEnabled !== false
  }
}

function loadKnowledgeBases(dataDir: string): KnowledgeBase[] {
  const db = JSON.parse(
    fs.readFileSync(path.join(dataDir, 'interview-assistant.json'), 'utf8')
  ) as { knowledgeBases?: KnowledgeBase[] }
  return (db.knowledgeBases || []).map((kb) => ({
    ...kb,
    entries: (kb.entries || []).filter((e) => e.isEnabled !== false)
  }))
}

const zh = (s: string) => String(s || '').replace(/\s/g, '').length

function prefixLength(prompt: string): number {
  const at = prompt.lastIndexOf(FOLLOW_UP_HANDLING)
  return at < 0 ? 0 : at + FOLLOW_UP_HANDLING.length
}

const settings = readSettings()
const kbs = loadKnowledgeBases(settings.dataDir)
const activeIDs = kbs.map((kb) => kb.id)

const out: string[] = [
  '# 当前提示词全文导出（v2.0.32 · 减法精修后）',
  '',
  `- 输入题目集：\`${path.relative(ROOT, INPUT_PATH).replace(/\\/g, '/')}\`（${INPUT.questions.length} 题）`,
  `- 数据目录：\`${settings.dataDir}\``,
  `- 知识库：${kbs.length} 个 / 启用 ${kbs.reduce((s, kb) => s + kb.entries.length, 0)} 条`,
  `- 上下文：${CONTEXT.length} 字符（岗位 + JD + 简历，与 live 复测同一份）`,
  `- 历史轮次：0；kbRetrievalEnabled 按真实设置 true 跑`,
  '- 分界行 `<<< 动态段从这里开始 >>>` 之上是**冻结静态前缀**（KV Cache 前缀，SHA 由 `tests/prompt-v2027.test.ts` 锁定），之下是每题按轮变化的部分',
  ''
]

const summary: string[] = []
let n = 0

for (const q of INPUT.questions as Array<{ no: number; question: string }>) {
  n += 1
  const question = q.question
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
  const budgetOverride =
    followupDepth > 0 || challenged || registerCap !== undefined ? effectiveCharBudget : undefined

  const prompt = buildSystemPrompt({
    context: CONTEXT,
    knowledgeBases: kbs,
    activeIDs,
    kbPlacement: plan.placement,
    recentTurns: [],
    kbLimits: DEFAULT_KB_LIMITS,
    questionType,
    kbFocus: kbMatch ? { entryTitle: kbMatch.entryTitle, entryChars: kbMatch.entryChars } : undefined,
    charBudgetOverride: budgetOverride
  })

  const prefix = prefixLength(prompt)
  const head = prompt.slice(0, prefix)
  const tail = prompt.slice(prefix)

  out.push(
    `## ${n}. #${q.no} · \`${questionType}\` / ${register} / ${effectiveCharBudget} 字${budgetOverride != null ? '（override）' : ''}`,
    '',
    `> ${question.replace(/\n/g, ' ')}`,
    '',
    `| 项 | 值 |`,
    `|---|---|`,
    `| questionType | \`${questionType}\` |`,
    `| register | \`${register}\`${registerCap !== undefined ? `（cap ${registerCap}）` : ''} |`,
    `| 预算链 | maxChars ${QUESTION_BUDGETS[questionType].maxChars} → raw ${rawBudget} → depth ${followupDepth} / challenged ${challenged} → ${charBudget} → **${effectiveCharBudget}** |`,
    `| charBudgetOverride | ${budgetOverride ?? 'undefined（不进 follow-up 口径）'} |`,
    `| kbMatch | ${kbMatch ? `\`${kbMatch.via}\`/\`${kbMatch.matchSource}\`「${kbMatch.entryTitle}」${kbMatch.entryChars} 字` : '未命中'} |`,
    `| 注入计划 | placement \`${plan.placement}\` / reason \`${plan.reason}\` / selected ${plan.selected.length} |`,
    `| 静态前缀 | ${prefix} 字符（SHA 锁定） |`,
    `| 动态段 | ${zh(tail)} 字 |`,
    `| 整包 | ${zh(prompt)} 字 |`,
    '',
    '```text',
    head.trimEnd(),
    '',
    '<<< 动态段从这里开始（每题随题变化，不参与 KV Cache 前缀） >>>',
    '',
    tail.trim()
      ? tail.trim()
      : '（本题动态段为空）',
    '```',
    ''
  )

  summary.push(
    `| #${q.no} | \`${questionType}\` | ${register} | ${effectiveCharBudget} | ${prefix} | ${zh(tail)} | ${zh(prompt)} | ${kbMatch ? kbMatch.entryTitle : '—'} |`
  )
}

const head2 = [
  '## 一览',
  '',
  '| 题号 | questionType | register | 实际预算 | 静态前缀 | 动态段 | 整包 | kbFocus |',
  '|---|---|---|---|---|---|---|---|',
  ...summary,
  ''
]

const final = [...out.slice(0, 9), ...head2, ...out.slice(9)].join('\n')
fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true })
fs.writeFileSync(OUT_PATH, final, 'utf8')
console.log(`[DUMP] 已写出 ${OUT_PATH}`)
console.log(`[DUMP] ${INPUT.questions.length} 题，总 ${zh(final)} 字`)