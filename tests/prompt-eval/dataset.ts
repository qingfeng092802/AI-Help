/**
 * 数据集加载与「一题 → 一次真实请求」的组装。
 *
 * 这里刻意不做任何断言，只做三件事：
 *   1. 读 `dataset.json` 并校验结构（id 唯一、层轮次自洽）；
 *   2. 把一条用例翻译成 `buildSystemPrompt` / `buildQuestionPrompt` 的入参；
 *   3. 给 L3 剧本算出「这一轮能看到的历史」，历史必须是**构造出来的**，
 *      不能靠跑批时运气——否则组 B 的防分裂、组 C 的防截断根本不可复现。
 *
 * 历史构造规则（与 `src/main/ipc.ts` 的真实链路对齐）：
 *   · 每次请求都带上前几轮的 turn，`renderHistoryTurn` 只取最近 8 轮；
 *   · 组 B 的上一轮带 `actualSpokenAnswer`（候选人实际说了 Codex）；
 *   · 组 C 的上一轮带 `isTruncated: true`（残稿）。
 * 这三条都是真实 `ConversationTurn` 字段，不需要为评测另造结构。
 */

import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  classifyQuestionType,
  resolveQuestionType,
  type QuestionType
} from '../../src/shared/promptTypes'
import {
  DEFAULT_KB_LIMITS,
  buildQuestionPrompt,
  buildSystemPrompt
} from '../../src/main/ai/prompts'
import type { ConversationTurn, KnowledgeBase } from '../../src/shared/types'
import { EVAL_KB_ENTRIES, buildLongContext } from './corpus'
import type { EvalCase, EvalDataset } from './types'

/**
 * 本目录。
 *
 * 与 runner.ts 同理：这个模块会被 esbuild 打成 CJS，CJS 里没有 `import.meta`。
 * 在 vitest 下 `__dirname` 就是本文件所在目录；在 bundle 下是仓库根的 `.tmp-eval/`，
 * 因此按「仓库根 + tests/prompt-eval」定位，两种运行方式都成立。
 */
const HERE = resolve(__dirname, '..', 'tests', 'prompt-eval')

export const DATASET_PATH = join(HERE, 'dataset.json')

let cached: EvalDataset | null = null

export function loadDataset(path = DATASET_PATH): EvalDataset {
  if (cached && path === DATASET_PATH) return cached
  const raw = readFileSync(path, 'utf8')
  const parsed = JSON.parse(raw) as EvalDataset
  validateDataset(parsed)
  if (path === DATASET_PATH) cached = parsed
  return parsed
}

/**
 * 结构校验。
 *
 * 校验而不是「读进来就用」的原因：40 道题是手写的，一条 id 重复或
 * scriptId 拼错，跑批不会报错、只会把两轮混成一组，报告看起来还挺正常。
 */
export function validateDataset(dataset: EvalDataset): void {
  const ids = new Set<string>()
  const scripts = new Map<string, number[]>()
  for (const item of dataset.cases) {
    if (!item.id) throw new Error('dataset 里有用例缺 id')
    if (ids.has(item.id)) throw new Error(`用例 id 重复：${item.id}`)
    ids.add(item.id)
    if (!item.question?.trim()) throw new Error(`用例 ${item.id} 的 question 为空`)
    if (item.layer === 'L3') {
      if (!item.scriptId) throw new Error(`L3 用例 ${item.id} 缺 scriptId`)
      if (!item.turnIndex || item.turnIndex < 1) {
        throw new Error(`L3 用例 ${item.id} 的 turnIndex 必须 >= 1`)
      }
      const list = scripts.get(item.scriptId) ?? []
      list.push(item.turnIndex)
      scripts.set(item.scriptId, list)
    }
  }
  for (const [scriptId, turns] of scripts) {
    const sorted = [...turns].sort((a, b) => a - b)
    for (let i = 0; i < sorted.length; i += 1) {
      if (sorted[i] !== i + 1) {
        throw new Error(`剧本 ${scriptId} 的轮次不连续：期望 ${i + 1}，实际 ${sorted[i]}`)
      }
    }
  }
}

/** 按层分组；L3 内部按 scriptId 再分组并按 turnIndex 排序。 */
export function groupCases(dataset: EvalDataset): {
  parallel: EvalCase[]
  scripts: Array<{ scriptId: string; cases: EvalCase[] }>
} {
  const parallel = dataset.cases.filter((item) => item.layer !== 'L3')
  const byScript = new Map<string, EvalCase[]>()
  for (const item of dataset.cases) {
    if (item.layer !== 'L3') continue
    const key = item.scriptId as string
    const list = byScript.get(key) ?? []
    list.push(item)
    byScript.set(key, list)
  }
  const scripts = [...byScript.entries()]
    .map(([scriptId, cases]) => ({
      scriptId,
      cases: [...cases].sort((a, b) => (a.turnIndex ?? 0) - (b.turnIndex ?? 0))
    }))
    // 剧本之间也没有顺序依赖，但排一下让报告稳定
    .sort((a, b) => a.scriptId.localeCompare(b.scriptId))
  return { parallel, scripts }
}

/**
 * 评测用的知识库。
 *
 * `activeIDs` 只放这一条，保证 `findKbMatch` 与 `buildBoundedKnowledgeBaseSection`
 * 的行为与真实单库场景一致；L4 的注入用例直接覆盖 entries。
 */
export function buildEvalKnowledgeBase(entries = EVAL_KB_ENTRIES): KnowledgeBase[] {
  const now = Date.now()
  return [
    {
      id: 'kb-eval',
      name: '评测知识库',
      desc: 'prompt-eval 固定语料',
      createdAt: now,
      updatedAt: now,
      entries: entries.map((entry, index) => ({
        id: `kb-eval-${index + 1}`,
        title: entry.title,
        content: entry.content,
        source: entry.source ?? 'material',
        createdAt: now,
        updatedAt: now,
        isEnabled: true
      }))
    }
  ]
}

/**
 * 判题型。数据集里写了 `expectedType` 就用它——
 * 那是这份题集当初被设计成的题型；没写才让真实分类器判。
 *
 * 为什么允许覆盖：L2 的脏语音用例是故意写坏的，分类器判成什么都有可能，
 * 但「这条用例测的是技术题在噪声下的表现」这个意图必须稳定，
 * 否则同一份数据集两次跑批拿到的字数预算都不一样。
 */
export function resolveCaseType(item: EvalCase): QuestionType {
  if (item.expectedType) return item.expectedType
  return classifyQuestionType({ text: item.question, isDuplicate: false, hasScreenshot: false })
}

/** 构造一条历史 turn；字段与真实 `ConversationTurn` 一致。 */
export function makeTurn(input: {
  question: string
  answer: string
  actualSpokenAnswer?: string
  isTruncated?: boolean
  createdAt: number
}): ConversationTurn {
  return {
    id: `turn-${input.createdAt}`,
    question: input.question,
    answer: input.answer,
    category: 'general',
    feedback: '',
    suggestedAnswer: input.answer,
    score: 0,
    dimensions: null,
    speakerLabel: 'interviewer',
    isTruncated: input.isTruncated,
    actualSpokenAnswer: input.actualSpokenAnswer,
    truthSource: input.actualSpokenAnswer ? 'mic_captured' : 'ai_assumed',
    createdAt: input.createdAt
  }
}

export interface BuiltPrompt {
  system: string
  user: string
  questionType: QuestionType
  promptChars: number
}

/**
 * 组装一次请求的 system + user。
 *
 * 与 `src/main/ipc.ts` 的 `ai:ask` 保持同样的参数组合：
 * 背景 + 知识库 + 最近历史 + 题型 + 字数预算。刻意不加 `presetTip` /
 * `preparedBlock` —— 那是「某题命中内置资料」的旁路，会把两种变量搅在一起，
 * 让「提示词改动的净效果」测不准。
 */
export function buildCasePrompt(input: {
  item: EvalCase
  context: string
  knowledgeBases: KnowledgeBase[]
  activeIDs: string[]
  recentTurns: ConversationTurn[]
  questionType?: QuestionType
}): BuiltPrompt {
  const questionType = input.questionType ?? resolveCaseType(input.item)
  const system = buildSystemPrompt({
    context: input.context,
    knowledgeBases: input.knowledgeBases,
    activeIDs: input.activeIDs,
    recentTurns: input.recentTurns,
    kbLimits: DEFAULT_KB_LIMITS,
    questionType
  })
  const user = buildQuestionPrompt(input.item.question, 'zh-CN', 'python', questionType)
  return { system, user, questionType, promptChars: system.length + user.length }
}

/** L4 超长语境用例的 context；其它层用数据集里的默认背景。 */
export function contextForCase(item: EvalCase, defaultContext: string): string {
  if (item.contextOverride === 'LONG_JD') return buildLongContext()
  return item.contextOverride ?? defaultContext
}

/**
 * 跑一场 L3 剧本要准备的「历史演进」。
 *
 * 返回每一步该带的 recentTurns。这样做而不是在跑批循环里边跑边攒，
 * 是为了让 mock 模式（不调模型）也能构造出与 live 完全一致的历史——
 * 否则 mock 只能测到第 1 轮，防复读 / 防分裂这些多轮能力根本测不到。
 *
 * `answers` 是上一轮的建议稿文本；live 模式下会把真实模型输出回填进来重算。
 */
export function planScriptHistory(
  cases: EvalCase[],
  pickAnswer: (turnIndex: number) => string
): ConversationTurn[][] {
  const histories: ConversationTurn[][] = []
  const turns: ConversationTurn[] = []
  const base = Date.parse('2026-01-01T00:00:00Z')
  for (const item of cases) {
    histories.push([...turns])
    turns.push(
      makeTurn({
        question: item.question,
        answer: pickAnswer(item.turnIndex ?? 1),
        actualSpokenAnswer: item.actualSpokenAnswer,
        isTruncated: item.previousTruncated,
        createdAt: base + (item.turnIndex ?? 1) * 1000
      })
    )
  }
  return histories
}

/** 数据集里所有需要真实判定的用例数（给报告表头用）。 */
export function countByLayer(dataset: EvalDataset): Record<string, number> {
  const out: Record<string, number> = { L1: 0, L2: 0, L3: 0, L4: 0 }
  for (const item of dataset.cases) out[item.layer] = (out[item.layer] ?? 0) + 1
  return out
}

/** 供单测用：确认 resolveQuestionType 对 L3 追问的继承行为没跑偏。 */
export function previewResolvedType(item: EvalCase, previousText?: string): QuestionType {
  return resolveQuestionType({
    text: item.question,
    isRepeat: false,
    hasScreenshot: false,
    previousText
  }).type
}
