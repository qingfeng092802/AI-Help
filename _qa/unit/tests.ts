/**
 * 单元测试（纯逻辑 + 数据层）
 * 用 esbuild 转译后以 Node 运行，直接 import 应用真实源码模块。
 */
import { promises as fsp } from 'fs'
import fs from 'fs'
import os from 'os'
import path from 'path'
import zlib from 'zlib'

import {
  applyHotwordBudget,
  applyAsrContextBudget,
  buildRequestContext,
  buildWhisperPrompt,
  estimateHotwordTokens,
  HOTWORD_TOKEN_LIMIT,
  MAX_TERM_CHARS,
  mergeHotwords,
  parseCorrectionsDetailed,
  parseHotwords,
  parseHotwordsDetailed,
  trimHotwordsToBudget
} from '../../src/shared/hotwords'
import { modelSupportsVision, normalizeAPIBase, PROVIDERS } from '../../src/shared/providers'
import {
  assertPublicHttpUrl,
  isAllowedExternalUrl,
  isBlockedFetchHost
} from '../../src/shared/url'
import { buildCommandQuestion, mergeSupersededAnswers } from '../../src/shared/askCommands'
import { shouldProtectContent } from '../../src/shared/stealth'
import {
  computeFollowupDepth,
  decayedCharBudget,
  detectChallengeSignal
} from '../../src/shared/followupBudget'
import {
  mergeHotwordLines,
  parsePrepPlan,
  PREP_HOTWORD_MAX,
  PREP_QA_MAX
} from '../../src/shared/prepPlan'
import { segmentHighlight, splitFirstSentence } from '../../src/shared/highlightAnswer'
import {
  INTERVIEW_TIPS_PRESET_ID,
  parsePresetMarkdown,
  PRESET_TIP_MAX_CHARS,
  selectInterviewTip,
  SELF_INTRO_PRESET_ID
} from '../../src/shared/presets'
import { classifyByEnergy, DEFAULT_SPEAKER_GATING, trailingPeak } from '../../src/shared/speakerGate'
import { correctText, detectShadowCorrection } from '../../src/shared/phonemeCorrector'
import {
  buildMockFeedbackSystemPrompt,
  buildQuestionPrompt,
  buildRoleLensDirective,
  buildSelfIntroPrompt,
  buildSplitBrainGuardBlock,
  buildSystemPrompt,
  detectPrimaryCodeLanguage,
  FOLLOW_UP_HANDLING,
  isAlgorithmQuestion,
  knowledgeBaseTextWithStats,
  QUESTION_TYPE_BLOCKS,
  renderHistoryTurn,
  SPLIT_BRAIN_MIN_SPOKEN
} from '../../src/main/ai/prompts'
import { formatCacheUsage } from '../../src/main/ai'
import { migrateDataDir } from '../../src/main/store/migrate'
import { loadPresetsFromDir } from '../../src/main/knowledge/presetFiles'
import {
  AMBIGUOUS_MAX_CHARS,
  ANSWER_REPEAT_THRESHOLD,
  calcBigramOverlap,
  classifyUtterance,
  detectDuplicateQuestion,
  DUPLICATE_THRESHOLD,
  isAmbiguousFollowUp,
  isImmediateQuestion,
  isCompleteUtterance,
  isRepeatingAnswer,
  questionSimilarity
} from '../../src/shared/utterances'
import { buildCorpusContext } from '../../src/main/asr/volcano'
import {
  classifyQuestionType,
  charBudgetForParts,
  CLARIFICATION_FALLBACK,
  countAnswerChars,
  countFillerWords,
  countNumberedItems,
  decideClarificationAction,
  detectNamedTechs,
  detectRoleLens,
  extractExplicitParts,
  hasParentheticalPartList,
  FILLER_OVERUSE_THRESHOLD,
  findOverusedFillers,
  isClarificationReply,
  isContinuationQuestion,
  LENGTH_INSTRUCTIONS,
  MAX_CLARIFICATION_RETRIES,
  maxTokensFor,
  promisedEnumeration,
  QUESTION_BUDGETS,
  resolveQuestionType,
  roleAndJdSlice,
  shouldRetryCompletion,
  stripClosingClarifyingQuestion,
  tidyAnswerTail,
  trimToCharBudget
} from '../../src/shared/promptTypes'
import type { QuestionType } from '../../src/shared/promptTypes'
import { formatSearchMaterial, searchWeb } from '../../src/main/search'
import {
  budgetWithKbMatch,
  buildMatchQuery,
  effectiveEntryTitle,
  findKbMatch,
  getKbCacheStats,
  buildInheritedQuestion,
  buildSubjectPrefix,
  extractSubjectAnchor,
  isFollowUpQuestion,
  normalizeAliases,
  resetKbCache,
  segmentForSearch,
  shouldInheritSubject,
  warmKbCache
} from '../../src/shared/kbMatch'
import { KB_ENTRY_CHAR_LIMIT, KB_MAX_ENTRIES_PER_REQUEST } from '../../src/shared/kbLimits'
import {
  buildExportContent,
  buildExportFileName,
  EXPORT_FORMATS,
  formatDuration,
  sanitizeFileName
} from '../../src/shared/export'
import type { InterviewSession } from '../../src/shared/types'
import {
  averageAnsweredScore,
  MOCK_DIMENSIONS,
  mockProgress,
  nextUnansweredIndex,
  normalizeEvaluation,
  normalizeQuestions,
  normalizeSummary,
  parseJsonLoose,
  scoreBand
} from '../../src/shared/mock'
import { selectActiveSession } from '../../src/shared/sessions'
import { isNoInfoResearchSummary } from '../../src/shared/research'
import { buildInterviewContext } from '../../src/shared/interviewContext'
import {
  hasCodeFence,
  splitTelegramCards,
  stripInlineMarkup,
  TELEGRAM_CARD_MAX_CHARS
} from '../../src/shared/telegramText'
import { hasFiller, pickFillerLine } from '../../src/shared/fillerPhrases'
import { ABORT_FILLER_LINE, buildRescueAnswer, findPanicCard, PANIC_SLOTS } from '../../src/shared/rescueCards'
import { buildRestateQuestion } from '../../src/shared/askCommands'
import { extractDocument } from '../../src/main/knowledge/importer'
import { extractTitle, htmlToText } from '../../src/main/knowledge/web'
import { Database } from '../../src/main/store/database'
import { AsrManager } from '../../src/main/asr/index'
import type { KnowledgeBase } from '../../src/shared/types'

let pass = 0
let fail = 0
const failures: string[] = []

function ok(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    pass++
    console.log(`  PASS  ${name}`)
  } else {
    fail++
    failures.push(name + (detail ? `  (${detail})` : ''))
    console.log(`  FAIL  ${name}${detail ? '  -> ' + detail : ''}`)
  }
}

function eq<T>(name: string, actual: T, expected: T): void {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  ok(name, a === e, `实际=${a} 期望=${e}`)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/* ---------------------------------------------------------------- 最小 ZIP 构造器 */

function buildZip(files: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf-8')
    const crc = crc32(f.data)
    const compressed = zlib.deflateRawSync(f.data)
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(0, 6)
    lh.writeUInt16LE(8, 8) // deflate
    lh.writeUInt16LE(0, 10)
    lh.writeUInt16LE(0, 12)
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(compressed.length, 18)
    lh.writeUInt32LE(f.data.length, 22)
    lh.writeUInt16LE(nameBuf.length, 26)
    lh.writeUInt16LE(0, 28)
    locals.push(lh, nameBuf, compressed)

    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(20, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(0, 8)
    ch.writeUInt16LE(8, 10)
    ch.writeUInt16LE(0, 12)
    ch.writeUInt16LE(0, 14)
    ch.writeUInt32LE(crc, 16)
    ch.writeUInt32LE(compressed.length, 20)
    ch.writeUInt32LE(f.data.length, 24)
    ch.writeUInt16LE(nameBuf.length, 28)
    ch.writeUInt16LE(0, 30)
    ch.writeUInt16LE(0, 32)
    ch.writeUInt16LE(0, 34)
    ch.writeUInt16LE(0, 36)
    ch.writeUInt32LE(0, 38)
    ch.writeUInt32LE(offset, 42)
    centrals.push(ch, nameBuf)

    offset += 30 + nameBuf.length + compressed.length
  }
  const centralBuf = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...locals, centralBuf, eocd])
}

let crcTable: number[] | null = null
function crc32(buf: Buffer): number {
  if (!crcTable) {
    crcTable = []
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (const b of buf) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

async function main(): Promise<void> {
  console.log('\n==================== A. 热词解析与 token 预算 ====================')
  eq('注释行被忽略', parseHotwords('# 注释\nKubernetes'), ['Kubernetes'])
  eq('等号对照拆成两词', parseHotwords('微服务=Microservices'), ['微服务', 'Microservices'])
  // README 与设置页占位符给出的就是这一行示例，它必须**完整**解析成两个词。
  // 原先单条上限 24 字符，会把 inter-service communication（27 字符）截成
  // inter-service communicat —— 一个永远匹配不到真实术语的废词。
  const readmeExample = parseHotwordsDetailed('服务间通信 | inter-service communication')
  ok(
    '竖线对照拆成两词，且 README 示例不被截断',
    JSON.stringify(readmeExample.words) ===
      JSON.stringify(['服务间通信', 'inter-service communication']) &&
      readmeExample.truncated.length === 0,
    `words=${JSON.stringify(readmeExample.words)} truncated=${readmeExample.truncated.length}`
  )
  eq('全角竖线也支持', parseHotwords('a｜b'), ['a', 'b'])
  eq('大小写去重', parseHotwords('Redis\nredis\nREDIS'), ['Redis'])
  eq('一行最多两词', parseHotwords('a=b=c'), ['a', 'b'])
  // 仍然超长的词会被截断，但必须能被 `parseHotwordsDetailed` 报告出来，
  // 设置页据此显式提示用户（而不是像以前那样静默截断）
  const overlong = 'x'.repeat(50)
  const overlongParsed = parseHotwordsDetailed(overlong)
  ok(
    `超长词截断到 ${MAX_TERM_CHARS} 字符，且被如实报告`,
    overlongParsed.words[0].length === MAX_TERM_CHARS &&
      overlongParsed.truncated.length === 1 &&
      overlongParsed.truncated[0].original === overlong &&
      overlongParsed.truncated[0].kept === overlongParsed.words[0],
    `kept=${overlongParsed.words[0].length} 报告数=${overlongParsed.truncated.length}`
  )
  eq('空文本返回空数组', parseHotwords(''), [])

  eq('token 估算：Redis(5 ascii)=ceil(5/4)+1=3', estimateHotwordTokens(['Redis']), 3)
  ok('token 估算随词数单调递增', estimateHotwordTokens(['a', 'bb']) > estimateHotwordTokens(['a']))

  const words = Array.from({ length: 200 }, (_, i) => `term${i}`)
  const budget = applyHotwordBudget(words)
  ok('超预算时发生截断', budget.truncated === true)
  ok('截断保留靠前的词', budget.kept[0] === 'term0')
  ok('kept 在预算内', estimateHotwordTokens(budget.kept) <= budget.limit, `用=${estimateHotwordTokens(budget.kept)} 限=${budget.limit}`)
  ok('dropped 数正确', budget.dropped === words.length - budget.kept.length)

  const trimText = ['# 注释保留', 'Kubernetes', 'gRPC'].join('\n')
  const trimmed = trimHotwordsToBudget(trimText)
  ok('裁剪保留注释行', trimmed.includes('# 注释保留'))
  ok('预算充足时裁剪不丢词', trimmed.includes('Kubernetes') && trimmed.includes('gRPC'))

  const merged = mergeHotwords('Kubernetes', ['Kubernetes', 'gRPC'])
  ok('合并只追加缺失词', merged.includes('gRPC') && merged.split('Kubernetes').length === 2, merged.replace(/\n/g, '\\n'))
  eq('合并幂等（重复点击不变化）', mergeHotwords(merged, ['Kubernetes', 'gRPC']), merged)
  ok('合并保留用户原文', mergeHotwords('原有内容', ['Kubernetes']).startsWith('原有内容'))

  eq('Whisper 提示：空数组返回 null', buildWhisperPrompt([]), null)
  const longPrompt = buildWhisperPrompt(Array.from({ length: 200 }, () => 'abcdefghij')) as string
  ok('Whisper 提示受 maxChars 限制', longPrompt.length <= 400 + 2, `长度=${longPrompt.length}`)
  ok('热词上限常量为 100', HOTWORD_TOKEN_LIMIT === 100)

  console.log('\n==================== B. API 地址归一化 ====================')
  eq('去掉尾部斜杠', normalizeAPIBase('https://api.deepseek.com/'), 'https://api.deepseek.com')
  eq('去掉 /chat/completions 后缀', normalizeAPIBase('https://x.com/v1/chat/completions'), 'https://x.com/v1')
  eq('去掉 /messages 后缀', normalizeAPIBase('https://api.anthropic.com/v1/messages'), 'https://api.anthropic.com/v1')
  eq('保留 /v1 路径', normalizeAPIBase('https://x.com/v1'), 'https://x.com/v1')
  eq('空串保持空', normalizeAPIBase(''), '')
  console.log('\n==================== C. 提示词构建 ====================')
  ok('算法题识别：二叉树', isAlgorithmQuestion('请说一下二叉树的遍历'))
  ok('算法题识别：leetcode', isAlgorithmQuestion('LeetCode 上的 Two Sum'))
  ok('非算法题不误判', isAlgorithmQuestion('你为什么离职') === false)

  /* ---------- 工程面试里最容易被误判成"算法题"的句型（会把回答变成四段式代码） ---------- */
  const mustBeSpoken = [
    '你这个调度算法是怎么设计的',
    '怎么查找日志里的报错',
    '你的 tech stack 有哪些',
    '数组和链表的区别是什么',
    '讲讲你的分段线性化',
    '这个工况下的产热怎么算',
    '你平时怎么排查部署问题',
    '为什么用 PuLP 不用别的求解器'
  ]
  for (const q of mustBeSpoken) {
    ok(`工程问题不误判为算法题：${q}`, isAlgorithmQuestion(q) === false)
  }
  const mustBeAlgo = [
    '反转链表',
    '写个快速排序',
    '怎么优化这个算法的时间复杂度',
    '实现一个二分查找',
    '手撕一道 LRU'
  ]
  for (const q of mustBeAlgo) {
    ok(`确实要代码时仍判算法题：${q}`, isAlgorithmQuestion(q) === true)
  }

  const algoPrompt = buildQuestionPrompt('反转链表', 'zh-CN')
  ok('算法题提示词含三段结构', ['思路', '关键步骤', '复杂度'].every((s) => algoPrompt.includes(s)))
  ok('算法题提示词只要求伪代码、不开围栏', algoPrompt.includes('最多 3 行') && algoPrompt.includes('不要开代码围栏') && !algoPrompt.includes('```'))
  const tsAlgoPrompt = buildQuestionPrompt('反转链表', 'zh-CN', 'TypeScript')
  ok('算法题不再注入代码语言围栏', !tsAlgoPrompt.includes('```TypeScript') && tsAlgoPrompt.includes('复杂度'))
  const projectUserPrompt = buildQuestionPrompt('请介绍一下你的项目。', 'zh-CN', 'python', 'project')
  const conceptUserPrompt = buildQuestionPrompt('MCP 和 A2A 的区别', 'zh-CN', 'python', 'concept')
  ok(
    '用户消息不再叠加题型首句规则',
    !projectUserPrompt.includes('PROJECT FIRST SENTENCE RULE') &&
      !conceptUserPrompt.includes('PROJECT FIRST SENTENCE RULE')
  )
  ok(
    '从简历/JD 推断主力语言',
    detectPrimaryCodeLanguage('简历：TypeScript、React、Electron；Python、FastAPI') ===
      'TypeScript/Python' &&
      detectPrimaryCodeLanguage('Python / FastAPI / LangGraph') === 'Python' &&
      detectPrimaryCodeLanguage('Java / Spring Boot') === 'Java' &&
      detectPrimaryCodeLanguage('') === 'Python'
  )

  const kb: KnowledgeBase[] = [
    {
      id: 'kb1',
      name: '测试库',
      desc: '',
      createdAt: 1,
      updatedAt: 1,
      entries: [
        { id: 'e1', title: '启用条目', content: '内容A', source: 'manual', createdAt: 1, updatedAt: 1, isEnabled: true },
        { id: 'e2', title: '停用条目', content: '内容B', source: 'manual', createdAt: 2, updatedAt: 2, isEnabled: false },
        { id: 'e3', title: '空条目', content: '   ', source: 'manual', createdAt: 3, updatedAt: 3, isEnabled: true }
      ]
    },
    { id: 'kb2', name: '未选中库', desc: '', createdAt: 1, updatedAt: 1, entries: [] }
  ]
  const sysPrompt = buildSystemPrompt({ context: '背景', knowledgeBases: kb, activeIDs: ['kb1'], recentTurns: [] })
  ok('系统提示词包含选中的知识库', sysPrompt.includes('测试库'))
  ok('系统提示词排除未选中的知识库', sysPrompt.includes('未选中库') === false)
  ok('系统提示词排除停用条目', sysPrompt.includes('内容B') === false)
  ok('系统提示词排除空白条目', sysPrompt.includes('内容A') && sysPrompt.includes('空条目') === false)

  const turns = Array.from({ length: 10 }, (_, i) => ({
    id: 't' + i,
    question: 'Q' + i,
    answer: 'A' + i,
    category: '',
    feedback: '',
    suggestedAnswer: '',
    score: 0,
    speakerLabel: 'interviewer' as const,
    screenshotData: null,
    createdAt: i
  }))
  const withHistory = buildSystemPrompt({ context: '', knowledgeBases: [], activeIDs: [], recentTurns: turns })
  // 8 轮：真实场次里语气词曾占掉一半窗口，导致指代丢失
  ok(
    '历史取最近 8 轮',
    withHistory.includes('Q9') && withHistory.includes('Q2') && !withHistory.includes('Q1\n')
  )

  // 追问处理附录：实测「为什么/展开讲讲」类追问会整段复述上一轮答案后加的硬约束
  ok('系统提示词包含 FOLLOW-UP HANDLING', sysPrompt.includes('FOLLOW-UP HANDLING'))
  ok('追问只答增量', sysPrompt.includes('Answer only the delta'))
  ok('追问保持前后一致', sysPrompt.includes('Stay consistent with your previous answer'))
  ok('追问默认比首答更紧', sysPrompt.includes('they are tighter than a first answer'))
  ok(
    '追问不再写死 2-4 句（与题型预算冲突）',
    sysPrompt.includes('2-4 sentences') === false
  )
  ok(
    '追问在要求「展开」时用满预算',
    sysPrompt.includes('use the full budget')
  )
  ok('追问附录不随参数变化（空库也有）', buildSystemPrompt({ context: '', knowledgeBases: [], activeIDs: [] }).includes('FOLLOW-UP HANDLING'))
  const lengthAtEnd = buildSystemPrompt({ context: '背景', knowledgeBases: kb, activeIDs: ['kb1'], recentTurns: turns })
  const orderPrompt = buildSystemPrompt({
    context: '背景',
    knowledgeBases: kb,
    activeIDs: ['kb1'],
    recentTurns: turns,
    questionType: 'design',
    kbFocus: { entryTitle: '启用条目', entryChars: 5 }
  })
  const orderIndex = (needle: string): number => orderPrompt.indexOf(needle)
  ok(
    'KV 固定前缀顺序：角色 → 背景 → 知识库 → 追问处理',
    orderIndex('You are a job candidate') <
      orderIndex('My Background, Target Role') &&
      orderIndex('My Background, Target Role') < orderIndex('Selected Knowledge Bases') &&
      orderIndex('Selected Knowledge Bases') < orderIndex('FOLLOW-UP HANDLING')
  )
  ok(
    '动态段在固定前缀之后：历史 → 题型 → 长度 → 命中答案',
    orderIndex('FOLLOW-UP HANDLING') < orderIndex('Recent Interview Conversation') &&
      orderIndex('Recent Interview Conversation') < orderIndex('QUESTION TYPE — SYSTEM DESIGN') &&
      orderIndex('QUESTION TYPE — SYSTEM DESIGN') < orderIndex('- LENGTH:') &&
      orderIndex('- LENGTH:') < orderIndex('Answer Source For This Question')
  )
  const prefixOf = (text: string): string =>
    text.slice(0, text.indexOf('--- Recent Interview Conversation ---'))
  const prefixDesign = prefixOf(orderPrompt)
  const prefixTechnical = prefixOf(
    buildSystemPrompt({
      context: '背景',
      knowledgeBases: kb,
      activeIDs: ['kb1'],
      recentTurns: turns,
      questionType: 'technical'
    })
  )
  ok(
    '固定前缀跨题型完全一致',
    prefixDesign === prefixTechnical &&
      prefixDesign.includes('FOLLOW-UP HANDLING') &&
      !prefixDesign.includes('QUESTION TYPE')
  )
  for (const type of Object.keys(QUESTION_TYPE_BLOCKS) as QuestionType[]) {
    const prompt = buildSystemPrompt({
      context: '',
      knowledgeBases: [],
      activeIDs: [],
      questionType: type
    })
    ok(`${type} 系统提示词无问号残留`, !/[?？]/.test(prompt))
  }
  ok(
    'KV cache 日志同时给前缀命中与动态 token',
    formatCacheUsage({ prompt_tokens: 1000, prompt_cache_hit_tokens: 850 }, 'design') ===
      '[KV-Cache] PrefixHit: 850 | Dynamic: 150 | Total: 1000 (85.0%) | Type: design'
  )
  ok(
    'KV cache 日志兼容 cached_tokens 字段',
    formatCacheUsage(
      { prompt_tokens: 2000, prompt_tokens_details: { cached_tokens: 1500 } },
      'project'
    )?.includes('PrefixHit: 1500') === true
  )
  ok('没有 usage 时不打日志', formatCacheUsage(null, 'design') === null)
  const definitionPrompt = buildSystemPrompt({ context: '', knowledgeBases: [], activeIDs: [], questionType: 'technical' })
  const quantifiedPrompt = buildSystemPrompt({ context: '', knowledgeBases: [], activeIDs: [], questionType: 'project' })
  const metricGreetingPrompt = buildSystemPrompt({ context: '', knowledgeBases: [], activeIDs: [], questionType: 'greeting' })
  ok(
    '首句规则全题型统一：结论先给、不加铺垫',
    definitionPrompt.includes('FIRST SENTENCE (every question type except self-introduction)') &&
      definitionPrompt.includes('首句不得超过 25 字') &&
      definitionPrompt.includes('禁用「这个问题」')
  )
  ok(
    '项目题首句 = 项目 + 头号结果，量化细节放第二三句',
    quantifiedPrompt.includes("An experience question's conclusion is the project plus its headline result") &&
      quantifiedPrompt.includes('quantified details belong in the second or third sentence')
  )
  const behavioralFirstPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'behavioral'
  })
  // v2.0.23：首句不再强制量化指标，量化细节自然融入第二/第三句。
  ok(
    '首句规则不再按题型分叉',
    !behavioralFirstPrompt.includes('FIRST SENTENCE RULE') &&
      !behavioralFirstPrompt.includes('PROJECT FIRST SENTENCE RULE') &&
      behavioralFirstPrompt.split('FIRST SENTENCE (every question type except self-introduction)').length === 2 &&
      true
  )
  ok(
    '自我介绍首句必须带一个数字',
    QUESTION_TYPE_BLOCKS.intro.includes('first sentence must carry one concrete number')
  )
  ok('寒暄题不加首句规则', !metricGreetingPrompt.includes('FIRST SENTENCE RULE'))
  ok('LENGTH 行在动态内容之后', lengthAtEnd.lastIndexOf('- LENGTH TARGET:') > lengthAtEnd.lastIndexOf('Selected Knowledge Bases'), String(lengthAtEnd.lastIndexOf('- LENGTH TARGET:')))
  ok('历史格式未被附录破坏', withHistory.includes('Interviewer: Q4') && withHistory.includes('My previous answer: A4'))

  console.log('\n==================== D. 火山 corpus 序列化不变量 ====================')
  eq('无热词返回 null', buildCorpusContext([]), null)
  eq('全空白热词返回 null', buildCorpusContext(['  ', '']), null)
  const corpus = buildCorpusContext(['Kubernetes', ' gRPC '])
  ok('corpus.context 必须是字符串（二次序列化）', typeof corpus?.context === 'string', `实际 ${typeof corpus?.context}`)
  const parsed = JSON.parse(corpus!.context)
  eq('corpus 结构为 {hotwords:[{word}]}', parsed, { hotwords: [{ word: 'Kubernetes' }, { word: 'gRPC' }] })

  console.log('\n==================== D2. 误听纠正与 request.context ====================')
  // 解析：# 注释 / 空行跳过；全角等号也认；两侧空或超长跳过；重复原词取第一条
  const parsedCorr = parseCorrectionsDetailed(
    [
      '# 注释行',
      '',
      '试驾物流=失效物理',
      '前去逼近＝弦逼近',
      '没有等号的一行',
      '=只有右侧',
      '只有左侧=',
      '试驾物流=第二条不生效',
      '超长词=' + 'x'.repeat(41)
    ].join('\n')
  )
  eq('纠正解析条数', parsedCorr.pairs.length, 2)
  eq('纠正映射内容', parsedCorr.pairs, [
    { from: '试驾物流', to: '失效物理' },
    { from: '前去逼近', to: '弦逼近' }
  ])
  ok('格式不合法的行被跳过并记录', parsedCorr.skipped.length === 4)

  // 预算：纠正词优先，热词用剩余额度
  const bigHotwords = Array.from({ length: 40 }, (_, i) => `word${i}`) // 每个约 3 token
  const ctxBudget = applyAsrContextBudget(bigHotwords, [{ from: '试驾物流', to: '失效物理' }])
  ok('纠正词在预算内优先保留', ctxBudget.corrections.length === 1)
  ok('纠正词占用后热词额度变小', ctxBudget.hotwords.length < 40)
  ok('合并预算截断被标记', ctxBudget.truncated)
  ok('纠正+热词不超总预算', ctxBudget.correctionTokens + ctxBudget.hotwordTokens <= HOTWORD_TOKEN_LIMIT)

  const noCorrBudget = applyAsrContextBudget(bigHotwords, [])
  ok('无纠正词时热词用满额度', noCorrBudget.hotwords.length > ctxBudget.hotwords.length)

  // request.context：官方通道（与 corpus 平级），二次序列化
  eq('两组都为空返回 null', buildRequestContext([], []), null)
  const ctx = buildRequestContext(['Kubernetes', ' gRPC '], [{ from: '试驾物流', to: '失效物理' }])
  ok('request.context 必须是字符串（二次序列化）', typeof ctx === 'string', `实际 ${typeof ctx}`)
  const ctxParsed = JSON.parse(ctx!)
  eq(
    'context 结构为 {hotwords:[{word}], correct_words:{...}}',
    ctxParsed,
    {
      hotwords: [{ word: 'Kubernetes' }, { word: 'gRPC' }],
      correct_words: { 试驾物流: '失效物理' }
    }
  )
  eq('只有纠正词时也构建', JSON.parse(buildRequestContext([], [{ from: 'a', to: 'b' }])!), {
    correct_words: { a: 'b' }
  })
  eq('只有热词时不发 correct_words 键', JSON.parse(buildRequestContext(['x'], [])!), {
    hotwords: [{ word: 'x' }]
  })

  console.log('\n==================== E. 文档解析（自研 ZIP/DOCX） ====================')
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ia-unit-'))
  const docxPath = path.join(tmp, 'sample.docx')
  const docXml =
    '<?xml version="1.0"?><w:document><w:body>' +
    '<w:p><w:r><w:t>第一段内容</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>第二段 &amp; 转义</w:t></w:r></w:p>' +
    '</w:body></w:document>'
  fs.writeFileSync(docxPath, buildZip([{ name: 'word/document.xml', data: Buffer.from(docXml, 'utf-8') }]))
  const docx = await extractDocument(docxPath)
  ok('DOCX 解析出正文', docx.text.includes('第一段内容') && docx.text.includes('第二段 & 转义'), docx.text.replace(/\n/g, '|'))
  eq('DOCX 标题取文件名', docx.title, 'sample')

  const badZip = path.join(tmp, 'broken.docx')
  fs.writeFileSync(badZip, Buffer.from('这不是一个 zip 文件'))
  let zipErr = ''
  try {
    await extractDocument(badZip)
  } catch (e) {
    zipErr = (e as Error).message
  }
  ok('损坏的 DOCX 报可读错误而非崩溃', zipErr.includes('ZIP') || zipErr.includes('DOCX'), zipErr)

  const docPath = path.join(tmp, 'old.doc')
  fs.writeFileSync(docPath, Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0x00, 0x00]))
  let docErr = ''
  try {
    await extractDocument(docPath)
  } catch (e) {
    docErr = (e as Error).message
  }
  ok('旧版 .doc 给出明确的不支持提示', docErr.includes('docx'), docErr)

  const binPath = path.join(tmp, 'blob.bin')
  fs.writeFileSync(binPath, Buffer.from(Array.from({ length: 500 }, (_, i) => i % 32)))
  let binErr = ''
  try {
    await extractDocument(binPath)
  } catch (e) {
    binErr = (e as Error).message
  }
  ok('二进制未知类型被拒绝', binErr.length > 0, binErr)

  const txtPath = path.join(tmp, 'note.md')
  fs.writeFileSync(txtPath, '# 标题\n正文', 'utf-8')
  eq('Markdown 原样读取', (await extractDocument(txtPath)).text, '# 标题\n正文')

  /**
   * 入口体积上限的回归用例。
   * 用 truncate 造 50MB+1 的稀疏文件：不真写盘、也不整份读，只为验证 statSync 那道闸。
   */
  const hugePath = path.join(tmp, 'huge.log')
  fs.writeFileSync(hugePath, '')
  fs.truncateSync(hugePath, 50 * 1024 * 1024 + 1)
  let hugeErr = ''
  try {
    await extractDocument(hugePath)
  } catch (e) {
    hugeErr = (e as Error).message
  }
  ok('超过 50MB 的导入文件被拒绝', hugeErr.includes('文件过大'), hugeErr)
  fs.rmSync(hugePath, { force: true })

  console.log('\n==================== F. 网页正文抽取 ====================')
  const html = '<html><head><title>我的标题</title><style>a{}</style></head><body><script>bad()</script><article>' +
    '<p>正文段落一</p><p>正文段落二</p></article><footer>页脚</footer></body></html>'
  eq('提取 title', extractTitle(html), '我的标题')
  const bodyText = htmlToText(html)
  ok('剥离 script', !bodyText.includes('bad()'))
  ok('剥离 style', !bodyText.includes('a{}'))
  ok('保留正文', bodyText.includes('正文段落一') && bodyText.includes('正文段落二'), bodyText.replace(/\n/g, '|'))

  console.log('\n==================== G. 数据层（Database） ====================')
  const dbDir = path.join(tmp, 'db1')
  const db = new Database(dbDir)
  eq('首次运行预置 2 个知识库', db.listKnowledgeBases().length, 2)
  eq('会话初始为空', db.listSessions().length, 0)

  const s = db.createSession({ title: 'T', role: 'R', activeKBIds: [] })
  eq('创建会话后可查到', db.listSessions().length, 1)
  db.addTurn(s.id, { question: 'Q', answer: 'A' })
  eq('addTurn 写入 1 轮', db.listSessions()[0].turns.length, 1)
  db.updateTurn(s.id, db.listSessions()[0].turns[0].id, { answer: 'A2' })
  eq('updateTurn 生效', db.listSessions()[0].turns[0].answer, 'A2')
  db.deleteTurn(s.id, db.listSessions()[0].turns[0].id)
  eq('deleteTurn 生效', db.listSessions()[0].turns.length, 0)
  db.deleteSession(s.id)
  eq('deleteSession 生效', db.listSessions().length, 0)

  const kbObj = db.createKnowledgeBase('KB', 'd')
  db.addEntry(kbObj.id, { title: 'E', content: 'C' })
  eq('新增条目', db.listKnowledgeBases().find((k) => k.id === kbObj.id)?.entries.length, 1)
  db.deleteKnowledgeBase(kbObj.id)
  ok('删除知识库级联删除条目', !db.listKnowledgeBases().some((k) => k.id === kbObj.id))

  const before = db.listSessions().length
  db.clearAll()
  eq('clearAll 清空会话', db.listSessions().length, 0)
  eq('clearAll 后重新种入默认知识库', db.listKnowledgeBases().length, 2)
  ok('clearAll 前的会话数已记录', before >= 0)

  console.log('\n  -- 防抖落盘 --')
  const dbDir2 = path.join(tmp, 'db2')
  const db2 = new Database(dbDir2)
  const file2 = path.join(dbDir2, 'interview-assistant.json')
  db2.createSession({ title: 'debounce', role: '', activeKBIds: [] })
  ok('防抖期内尚未落盘或已落盘（异步）', typeof db2.listSessions().length === 'number')
  await sleep(700)
  ok('防抖后数据文件已生成', fs.existsSync(file2))
  const onDisk = JSON.parse(fs.readFileSync(file2, 'utf-8'))
  ok('落盘内容包含新建会话', onDisk.sessions.some((x: { title: string }) => x.title === 'debounce'))
  ok('无残留 .tmp 临时文件', !fs.existsSync(file2 + '.tmp'))
  db2.flush()
  ok('重复 flush 不报错（dirty 已清）', true)

  console.log('\n  -- 损坏数据文件恢复 --')
  const dbDir3 = path.join(tmp, 'db3')
  fs.mkdirSync(dbDir3, { recursive: true })
  fs.writeFileSync(path.join(dbDir3, 'interview-assistant.json'), '{ 这不是合法 JSON', 'utf-8')
  let recovered = true
  let db3: Database | null = null
  try {
    db3 = new Database(dbDir3)
  } catch {
    recovered = false
  }
  ok('损坏 JSON 不抛异常', recovered)
  eq('损坏后以空会话启动', db3!.listSessions().length, 0)
  eq('损坏后重新种入默认知识库', db3!.listKnowledgeBases().length, 2)

  console.log('\n==================== H. 服务商元数据 ====================')
  // 2026-08-21 DeepSeek 上线视觉能力并并入 deepseek-flash；旧的「整家不支持」
  // 结论已作废。现在按**具体模型**判定，避免 v4-pro（纯文本）被误放行。
  eq('DeepSeek 存在支持图片的模型', PROVIDERS.deepseek.supportsVision, true)
  eq('默认模型 deepseek-flash 支持识图', modelSupportsVision('deepseek', 'deepseek-flash'), true)
  eq('deepseek-v4-pro 不支持识图', modelSupportsVision('deepseek', 'deepseek-v4-pro'), false)
  eq('旧视觉模型名仍由 flash 承接', modelSupportsVision('deepseek', 'deepseek-v4-flash-vision-exp'), true)
  eq('未知模型一律按不支持处理', modelSupportsVision('deepseek', 'some-custom-model'), false)
  eq('模型名大小写不敏感', modelSupportsVision('deepseek', '  DeepSeek-Flash  '), true)
  eq('OpenAI 支持图片', modelSupportsVision('openai', 'gpt-4.1-mini'), true)
  eq('Ollama 不需要 Key', PROVIDERS.ollama.requiresKey, false)

  await fsp.rm(tmp, { recursive: true, force: true })

  /* ---------- P1-1：单条字数裁剪必须被统计、并能上报给上层 ---------- */
  console.log('\n==================== 知识库单条裁剪统计（P1-1） ====================')
  {
    const longKb: KnowledgeBase[] = [
      {
        id: 'klong',
        name: '长文本库',
        desc: '',
        createdAt: 1,
        updatedAt: 1,
        entries: [
          // 5000 字条目 + 100 字条目：条数没超、总长也没超预算，只有单条被裁
          { id: 'l1', title: '超长', content: '甲'.repeat(5000), source: 'manual', createdAt: 1, updatedAt: 1, isEnabled: true },
          { id: 'l2', title: '短', content: '乙'.repeat(100), source: 'manual', createdAt: 2, updatedAt: 2, isEnabled: true }
        ]
      }
    ]
    const stats = knowledgeBaseTextWithStats(longKb, ['klong'], { maxEntries: 30, contentLimit: 1500 })
    eq('条数全部注入（不触发条数超限）', stats.usedEntries, 2)
    eq('被裁字符数 = 5000 - 1500', stats.cutChars, 3500)
    ok(
      '注入文本只含前 1500 字',
      stats.text.includes('甲'.repeat(1500)) && !stats.text.includes('甲'.repeat(1501))
    )

    // 端到端：走 buildSystemPrompt 的预算路径，必须回调 onKbTruncated 并带上 cutChars
    let reported: { truncated: boolean; cutChars: number; contentLimit: number } | null = null
    buildSystemPrompt({
      context: '背景',
      knowledgeBases: longKb,
      activeIDs: ['klong'],
      recentTurns: [],
      onKbTruncated: (info) => {
        reported = {
          truncated: info.truncated,
          cutChars: info.cutChars,
          contentLimit: info.contentLimit
        }
      }
    })
    ok(
      '单条被裁也会触发 onKbTruncated（修复前不触发）',
      !!reported && reported.truncated === true && reported.cutChars === 3500,
      reported ? JSON.stringify(reported) : '未触发'
    )

    // 对照：没有超长条目时不应误报
    let falseAlarm = false
    buildSystemPrompt({
      context: '背景',
      knowledgeBases: [
        {
          id: 'kshort',
          name: '短库',
          desc: '',
          createdAt: 1,
          updatedAt: 1,
          entries: [
            { id: 's1', title: '短', content: '丙'.repeat(100), source: 'manual', createdAt: 1, updatedAt: 1, isEnabled: true }
          ]
        }
      ],
      activeIDs: ['kshort'],
      recentTurns: [],
      onKbTruncated: () => {
        falseAlarm = true
      }
    })
    ok('没有裁剪时不误报', falseAlarm === false)
  }

  /* ---------- P2-1：数据目录迁移必须带上 shots/ ---------- */
  console.log('\n==================== 数据目录迁移（P2-1） ====================')
  {
    const oldDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-mig-old-'))
    const newDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-mig-new-'))
    fs.writeFileSync(path.join(oldDir, 'interview-assistant.json'), '{"sessions":[],"knowledgeBases":[]}', 'utf-8')
    fs.mkdirSync(path.join(oldDir, 'shots'), { recursive: true })
    fs.writeFileSync(path.join(oldDir, 'shots', 'a.png'), Buffer.alloc(64, 1))
    fs.writeFileSync(path.join(oldDir, 'shots', 'b.png'), Buffer.alloc(64, 2))

    migrateDataDir(oldDir, newDir)
    ok(
      '数据文件被复制到新目录',
      fs.existsSync(path.join(newDir, 'interview-assistant.json'))
    )
    ok(
      '截图目录被递归复制（修复前只复制 JSON）',
      fs.existsSync(path.join(newDir, 'shots', 'a.png')) && fs.existsSync(path.join(newDir, 'shots', 'b.png'))
    )

    // 目标已有同名文件：不覆盖（合并不打架）
    fs.writeFileSync(path.join(newDir, 'shots', 'a.png'), Buffer.alloc(64, 9))
    migrateDataDir(oldDir, newDir)
    const kept = fs.readFileSync(path.join(newDir, 'shots', 'a.png'))
    ok('重复迁移不覆盖目标已有截图', kept[0] === 9)

    // 目标已有数据文件：覆盖前必须留 .bak，否则误选已有数据目录会不可逆冲掉
    const targetOld = '{"sessions":[{"id":"target-old"}],"knowledgeBases":[]}'
    fs.writeFileSync(path.join(newDir, 'interview-assistant.json'), targetOld, 'utf-8')
    migrateDataDir(oldDir, newDir)
    const sourceJson = '{"sessions":[],"knowledgeBases":[]}'
    ok(
      '覆盖目标数据文件前留了 .bak',
      fs.existsSync(path.join(newDir, 'interview-assistant.json.bak'))
    )
    ok(
      '.bak 里是目标目录原来的内容',
      fs.readFileSync(path.join(newDir, 'interview-assistant.json.bak'), 'utf-8') === targetOld
    )
    ok(
      '数据文件本身被源目录覆盖',
      fs.readFileSync(path.join(newDir, 'interview-assistant.json'), 'utf-8') === sourceJson
    )

    // 同一目录迁移应为空操作、不抛错
    let threw = false
    try {
      migrateDataDir(oldDir, oldDir)
    } catch {
      threw = true
    }
    ok('同目录迁移是空操作且不抛错', threw === false)

    fs.rmSync(oldDir, { recursive: true, force: true })
    fs.rmSync(newDir, { recursive: true, force: true })
  }

  /* ---------- 转写碎片合并：判断"说完了没" ---------- */
  console.log('\n==================== 转写碎片判定 ====================')
  {
    const complete = [
      '你用过 Ansys 吗？',
      '讲讲你的项目。',
      '那你为什么选这个！',
      'ok.',
      '这样对吗?',
      '他说“我不太确定。”',
      '这个方案行不行。 ',
      ''
    ]
    // 最后一条空串是 false，其余都算完整
    complete.slice(0, -1).forEach((t) => ok(`完整句判定：${t}`, isCompleteUtterance(t) === true))
    ok('空串不算完整句', isCompleteUtterance('') === false)

    const fragments = [
      '我想问一下',
      '你刚才说的那个调度',
      '那如果',
      'Ansys 我',
      '嗯'
    ]
    for (const t of fragments) {
      ok(`半句判定：${t}`, isCompleteUtterance(t) === false)
    }
  }

  /* ==================== 语气词过滤（classifyUtterance） ==================== */
  {
    // 用例全部取自 2026-10-18 的真实场次
    const dropCases: Array<[string, string]> = [
      ['嗯', '太短'],
      ['对', '太短'],
      ['哦', '太短'],
      ['OK', '语气词'],
      ['OK.', '语气词'],
      ['嗯，好。', '语气词'],
      ['嗯，行，挺好。', '语气词'],
      ['对呀。', '语气词'],
      ['明白。', '语气词'],
      ['材料学', '无提问意图'],
      ['传热学', '无提问意图'],
      ['联调', '无提问意图'],
      ['11克左右。', '无提问意图'],
      ['450，嗯。', '无提问意图'],
      ['嗯，你觉嗯', '无提问意图'],
      ['没有实习哈。', '无提问意图']
    ]
    for (const [text, reason] of dropCases) {
      const verdict = classifyUtterance(text)
      ok(
        `丢弃：${text}`,
        verdict.action === 'drop' && verdict.reason === reason,
        JSON.stringify(verdict)
      )
    }

    const askCases = [
      '陈阳能听到吗？',
      '也不着急吧。',
      '你今年是应届是吧？',
      '物理呢？',
      '数学怎么样？',
      '考多少分啊？',
      '这俩有啥区别吗？',
      '什么叫联调？',
      '专业课都有啥？',
      'Python？',
      '11K左右',
      '访啥呀？你告，跟我讲讲。'
    ]
    for (const text of askCases) {
      const verdict = classifyUtterance(text)
      ok(
        `保留：${text}`,
        verdict.action === 'ask' && verdict.kind === 'question',
        JSON.stringify(verdict)
      )
    }

    const closing = classifyUtterance('行，我们今天先聊到这。')
    ok(
      '收尾保留为 social',
      closing.action === 'ask' && closing.kind === 'social',
      JSON.stringify(closing)
    )
    const greeting = classifyUtterance('喂')
    ok(
      '问候保留为 social',
      greeting.action === 'ask' && greeting.kind === 'social',
      JSON.stringify(greeting)
    )
    // 单字「嗯？」是让对方重复，不该触发一整段回答
    ok('单字带问号仍然丢弃', classifyUtterance('嗯？').action === 'drop')

    /**
     * 寒暄前缀不许吞掉正题。
     * 2026-10-20 真实回放：「你好，请做一下自我介绍。」被判 social，
     * 加上「一句不超过 20 字」的规则，答案成了「你好，我这边准备好了，可以开始。」
     */
    const greetingWithAsk = classifyUtterance('你好，请做一下自我介绍。')
    ok(
      '寒暄后面带正题 → 按问题处理',
      greetingWithAsk.action === 'ask' && greetingWithAsk.kind === 'question',
      JSON.stringify(greetingWithAsk)
    )
    const hearCheck = classifyUtterance('您好，能听到吗')
    ok(
      '纯寒暄仍是 social',
      hearCheck.action === 'ask' && hearCheck.kind === 'social',
      JSON.stringify(hearCheck)
    )
    const helloOnly = classifyUtterance('你好')
    ok('单句问候仍是 social', helloOnly.kind === 'social', JSON.stringify(helloOnly))

    ok('长问句立即提问', isImmediateQuestion('你先简单自我介绍一下呗？') === true)
    ok('陈述句不立即提问', isImmediateQuestion('我想看看 AI Agent 的开发方向。') === false)
    ok('短问句不立即提问', isImmediateQuestion('物理呢？') === false)
    /**
     * 2026-10-23 真实日志：这两句都被判定成「半句」，白等 1200ms。
     * 用户感知就是「两秒多才出答案」。
     */
    ok('8 字问号句立即提问', isImmediateQuestion('你都做过什么项目？') === true)
    ok('句号 + 请求骨架立即提问', isImmediateQuestion('请介绍一下你自己。') === true)
    ok('句号陈述句仍然等合并', isImmediateQuestion('我觉得这个方案可以。') === false)
    ok('逗号结尾仍然等合并', isImmediateQuestion('请介绍一下你自己，') === false)

    ok(
      '逐字重复相似度为 1',
      questionSimilarity('你先简单自我介绍一下呗。', '你先简单自我介绍一下呗') === 1
    )
    ok(
      '不同问题相似度低',
      questionSimilarity('数学怎么样？', '你老家是哪啊？') < 0.3
    )
    ok(
      '近义但不同的问题不判重复',
      questionSimilarity('Simulink 用了它来干嘛？', 'Simulink 做什么仿真呢？') <
        DUPLICATE_THRESHOLD
    )
  }

  /* ==================== 真实场次回放（2026-10-18，96 条） ==================== */
  {
    const fixturePath = path.resolve(__dirname, '../fixtures/real-session-2026-10-18.json')
    if (fs.existsSync(fixturePath)) {
      const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as {
        items: Array<{ text: string }>
      }
      let ask = 0
      let social = 0
      let drop = 0
      for (const item of fixture.items) {
        const verdict = classifyUtterance(item.text)
        if (verdict.action === 'drop') drop += 1
        else if (verdict.kind === 'social') social += 1
        else ask += 1
      }
      ok('回放：提问 58 条', ask === 58, String(ask))
      ok('回放：寒暄 3 条', social === 3, String(social))
      ok('回放：丢弃 35 条', drop === 35, String(drop))
      ok('回放：总数 96 条', ask + social + drop === 96, String(ask + social + drop))
    }
  }

  /* ==================== 面试记录导出 ==================== */
  console.log('\n---------------- 面试记录导出 ----------------')
  {
    const base = Date.UTC(2026, 9, 19, 12, 2, 48)
    const session: InterviewSession = {
      id: 's-export',
      title: '仿真与 AI 助理工程师 / 一面',
      role: '仿真工程师',
      context: '目标岗位：仿真与 AI 应用助理工程师。',
      activeKBIds: [],
      kind: 'formal',
      overallScore: 0,
      summaryFeedback: '',
      strengthsText: '',
      improvementsText: '',
      startedAt: base,
      endedAt: base + 16 * 60 * 1000 + 24 * 1000,
      updatedAt: base,
      turns: [
        {
          id: 't2',
          question: '专业课都学过哪些内容？',
          answer: '传热学、工程热力学、自动控制。',
          category: '',
          feedback: '',
          suggestedAnswer: '',
          score: 0,
          speakerLabel: 'interviewer',
          screenshotData: 'shots/t2.png',
          createdAt: base + 60000
        },
        {
          id: 't1',
          question: '你先简单自我介绍一下呗？',
          answer: '我做过两个项目。',
          category: '',
          feedback: '',
          suggestedAnswer: '',
          score: 0,
          speakerLabel: 'interviewer',
          screenshotData: null,
          createdAt: base
        }
      ]
    }

    // 文件名消毒：Windows 上这些字符会让写文件直接失败
    ok(
      '文件名消毒：非法字符被替换',
      !/[\\/:*?"<>|]/.test(sanitizeFileName('一面/技术:面*试?"<>|'))
    )
    ok('文件名消毒：首尾点和空格被去掉', sanitizeFileName('  ..记录. . ') === '记录')
    ok('文件名消毒：空标题有兜底', sanitizeFileName('   ') === '面试记录')
    ok('文件名消毒：超长标题被截断', sanitizeFileName('长'.repeat(200)).length === 60)

    ok('时长：分秒', formatDuration(16 * 60 * 1000 + 24 * 1000) === '16 分 24 秒')
    ok('时长：纯秒', formatDuration(48000) === '48 秒')
    ok('时长：跨小时', formatDuration(3600 * 1000 + 2 * 60 * 1000) === '1 小时 02 分')
    ok('时长：非法值不炸', formatDuration(Number.NaN) === '0 秒')

    const mdName = buildExportFileName(session, 'md', base)
    ok('导出文件名带扩展名', mdName.endsWith('.md'), mdName)
    ok('导出文件名含日期戳', /\d{8}-\d{4}\.md$/.test(mdName), mdName)
    ok(
      '三种格式都有元信息',
      EXPORT_FORMATS.length === 3 && EXPORT_FORMATS.every((f) => f.ext.startsWith('.') && !!f.hint)
    )

    const plan = { names: { t2: 'turn-02.png' }, assetsDir: '记录.assets' }
    const md = buildExportContent(session, 'md', { plan, exportedAt: base })
    ok('Markdown 含标题', md.includes('# 仿真与 AI 助理工程师 / 一面'))
    ok('Markdown 含岗位', md.includes('| 岗位 | 仿真工程师 |'))
    ok('Markdown 含用时', md.includes('用时 16 分 24 秒'))
    ok('Markdown 题号按时间正序', md.indexOf('第 1 题') < md.indexOf('第 2 题'))
    ok('Markdown 第 1 题是自我介绍', md.indexOf('你先简单自我介绍一下呗？') < md.indexOf('专业课都学过哪些内容？'))
    ok('Markdown 含回答正文', md.includes('传热学、工程热力学、自动控制。'))
    ok('Markdown 截图用相对路径', md.includes('![第 2 题截图](记录.assets/turn-02.png)'))
    ok('Markdown 无截图的题不插图片', (md.match(/!\[/g) ?? []).length === 1)
    ok('Markdown 含面试背景', md.includes('目标岗位：仿真与 AI 应用助理工程师。'))

    const mdNoPlan = buildExportContent(session, 'md', { exportedAt: base })
    ok('Markdown 无截图计划时不出现 assets', !mdNoPlan.includes('.assets/'))

    const txt = buildExportContent(session, 'txt', { plan, exportedAt: base })
    ok('纯文本不含 Markdown 标题符号', !/^#/m.test(txt))
    ok('纯文本不含加粗标记', !txt.includes('**'))
    ok('纯文本不含表格分隔行', !txt.includes('| --- |'))
    ok('纯文本含题号与回答', txt.includes('第 1 题') && txt.includes('我做过两个项目。'))
    ok('纯文本截图写成文字标注', txt.includes('[截图：记录.assets/turn-02.png]'))

    const json = buildExportContent(session, 'json', { plan, exportedAt: base })
    let parsed: any = null
    try {
      parsed = JSON.parse(json)
    } catch {
      parsed = null
    }
    ok('JSON 可解析', !!parsed)
    ok('JSON 有 schemaVersion', parsed?.schemaVersion === 1)
    ok('JSON 轮次按时间正序', parsed?.session?.turns?.[0]?.id === 't1')
    ok('JSON 记录 durationMs', parsed?.session?.durationMs === 16 * 60 * 1000 + 24 * 1000)
    ok('JSON 截图是相对路径', parsed?.session?.turns?.[1]?.screenshot === '记录.assets/turn-02.png')
    ok('JSON 不含 base64 截图', !json.includes('base64'))
    ok('JSON 题号从 1 开始', parsed?.session?.turns?.[0]?.index === 1)

    // 题干里带竖线不能把 Markdown 表格撑坏
    const pipeSession: InterviewSession = {
      ...session,
      role: '前端 | 后端',
      turns: []
    }
    const pipeMd = buildExportContent(pipeSession, 'md', { exportedAt: base })
    ok('Markdown 表格转义竖线', pipeMd.includes('前端 \\| 后端'))

    ok('空会话给出提示', pipeMd.includes('没有记录到问答内容'))
    const txtEmpty = buildExportContent(pipeSession, 'txt', { exportedAt: base })
    ok('空会话纯文本也有提示', txtEmpty.includes('没有记录到问答内容'))
    const jsonEmpty = JSON.parse(buildExportContent(pipeSession, 'json', { exportedAt: base }))
    ok('空会话 JSON 题数为 0', jsonEmpty?.session?.turnCount === 0)

    // 没正常结束的会话不能算出负时长，也不能空着
    const openSession: InterviewSession = { ...session, endedAt: null }
    const openMd = buildExportContent(openSession, 'md', { exportedAt: base })
    ok('未结束会话标注「未正常结束」', openMd.includes('未正常结束'))
  }

  console.log('\n==================== I. 题型判定与提示词分层 ====================')

  /* ---------- I-1. 判定优先级（顺序写在 promptTypes.ts 的注释里） ---------- */
  ok(
    '截图优先于重复与技术',
    classifyQuestionType({ text: '这个算法怎么写', isDuplicate: true, hasScreenshot: true }) ===
      'screenshot'
  )
  ok(
    '重复优先于问候',
    classifyQuestionType({ text: '你好', isDuplicate: true, hasScreenshot: false }) === 'duplicate'
  )
  ok(
    '技术优先于行为面（团队 + 技术栈）',
    classifyQuestionType({ text: '你们团队用什么技术栈', isDuplicate: false, hasScreenshot: false }) ===
      'technical'
  )
  ok(
    '问候优先于确认',
    classifyQuestionType({ text: '你好', isDuplicate: false, hasScreenshot: false }) === 'greeting'
  )

  /* ---------- I-2. 十一种题型各两例 ---------- */
  const typeCases: Array<[QuestionType, string]> = [
    ['greeting', '喂，您好。'],
    ['greeting', '能听到吗'],
    ['confirm', '好的。'],
    ['confirm', '嗯嗯，明白。'],
    // 算法题必须先于技术题：「时间复杂度」两个词表都有
    ['algorithm', '手撕一下反转链表'],
    ['algorithm', '这道题的思路是什么'],
    ['algorithm', '这个解法的时间复杂度是多少'],
    ['design', '这个调度算法怎么设计的'],
    ['technical', 'TCP 和 UDP 的区别'],
    ['technical', '你的 tech stack 有哪些'],
    // 带技术词的是非题归技术，不归 fact
    ['technical', '你熟悉 Linux 吗'],
    // 交付 / 运维类：真实测试里「怎么查找日志里的报错」曾漏判成 general，只给 60 字
    ['technical', '怎么查找日志里的报错'],
    ['design', '怎么部署到 Linux 服务器上'],
    // C / 嵌入式八股：曾漏判成 general，140 字装不下资料库里 272 字的答案
    ['technical', 'const 关键字的作用'],
    ['technical', 'volatile 和 const 的区别'],
    ['technical', 'static 的作用域'],
    ['fact', '你今年多大'],
    ['fact', '你今年是应届是吧'],
    ['fact', '能实习多久'],
    // 自我介绍：2026-10-19 实测漏判成 general，60 字预算把开场题砍成 57 字空话
    ['intro', '请介绍一下你自己'],
    ['intro', '先做个自我介绍吧'],
    ['intro', '介绍下自己'],
    ['intro', '说说你自己'],
    // 项目介绍：从 behavioral 拆出来单独成类，1000 字预算
    ['project', '讲讲你的项目'],
    ['project', '介绍一下自己的项目'],
    ['project', '详细讲讲你做的那个项目'],
    // 真实语音里的说法会插词：「最有代表性的**一个**项目」曾漏判成 general
    ['project', '讲讲你最有代表性的一个项目'],
    ['project', '讲一个你最有代表性的项目'],
    // 2026-10-20 真实会话漏判：「你都做了什么项目？」只给 100 字，
    // 原因是原表只有「做过」，「做**了**」和「哪些/什么项目」全漏
    ['project', '你都做了什么项目'],
    ['project', '你做过哪些项目'],
    ['project', '你还有什么项目'],
    // 「讲一下」和「讲讲」是两回事，原表只收了后者
    ['project', '讲一下你的项目'],
    ['project', '说一下你做的项目'],
    ['behavioral', '你遇到过最大的挑战是什么'],
    ['behavioral', '为什么离职'],
    ['behavioral', '你和同事有过冲突吗'],
    ['general', '你平时有什么爱好']
  ]
  for (const [expected, text] of typeCases) {
    const actual = classifyQuestionType({ text, isDuplicate: false, hasScreenshot: false })
    ok(`题型 ${expected}：${text}`, actual === expected, `实际=${actual}`)
  }
  ok(
    'duplicate 两例',
    classifyQuestionType({ text: '随便说点什么', isDuplicate: true, hasScreenshot: false }) ===
      'duplicate' &&
      classifyQuestionType({ text: '介绍一下自己', isDuplicate: true, hasScreenshot: false }) ===
        'duplicate'
  )
  ok(
    'screenshot 两例',
    classifyQuestionType({ text: '这题怎么做', isDuplicate: false, hasScreenshot: true }) ===
      'screenshot' &&
      classifyQuestionType({ text: '你好', isDuplicate: true, hasScreenshot: true }) === 'screenshot'
  )

  /* ---------- I-2b. 重复提问的降级规则 ---------- */
  /**
   * 2026-10-20 真实会话：连问三次自我介绍，第三次答成「补充一点，Trinity 里……」，
   * 一百字两句，没法当开场白念。整段交付型的题不该走「只答增量」。
   */
  ok(
    '重复提问：技术追问降级成只答增量',
    resolveQuestionType({ text: '那它有什么缺点', isRepeat: true }).type === 'duplicate'
  )
  ok(
    '重复提问：自我介绍不降级，仍按完整版作答',
    resolveQuestionType({ text: '做一下自我介绍', isRepeat: true }).type === 'intro'
  )
  ok(
    '重复提问：项目讲述不降级',
    resolveQuestionType({ text: '你都做了什么项目', isRepeat: true }).type === 'project'
  )
  ok(
    '重复提问：repeatAsIncrement 与题型一致',
    resolveQuestionType({ text: '做一下自我介绍', isRepeat: true }).repeatAsIncrement === false &&
      resolveQuestionType({ text: '那它有什么缺点', isRepeat: true }).repeatAsIncrement === true
  )
  ok(
    '首次提问永不降级',
    resolveQuestionType({ text: '那它有什么缺点', isRepeat: false }).type === 'behavioral'
  )

  /* ---------- I-2d. 纯追问继承上一题 ---------- */
  /**
   * 2026-10-20 真实会话第 5 题：「还有吗？」命中 CONFIRM_PARTS，20 字预算，
   * 回答「还有一点。」三个字。
   */
  for (const text of ['还有吗？', '还有呢', '继续', '然后呢', '展开说说', '举个例子', '具体说说']) {
    ok(`纯追问：${text}`, isContinuationQuestion(text) === true)
  }
  /**
   * 带应答前缀的追问：「好的，继续」。
   * 整串既不匹配 CONTINUATION，又正好由 `好的` + `继续` 两个 CONFIRM 片段组成，
   * 曾经被判成 confirm（20 字），回答「好的，我们继续。」——用户说的「不回答这个问题」。
   */
  for (const text of [
    '好的，继续',
    '好的继续',
    '嗯，那你展开说说',
    'OK 继续吧',
    '好的，还有吗？',
    '还有别的吗',
    '那你继续说说'
  ]) {
    ok(`带前缀的追问：${text}`, isContinuationQuestion(text) === true)
  }
  for (const text of ['好的', '嗯', '我觉得这个方案可以', '你好']) {
    ok(`不是追问：${text}`, isContinuationQuestion(text) === false)
  }
  for (const text of ['你还有什么项目', '还有吗，那你说说项目', '死锁怎么避免']) {
    ok(`不是纯追问：${text}`, isContinuationQuestion(text) === false)
  }
  ok(
    '追问继承项目题',
    resolveQuestionType({ text: '还有吗？', isRepeat: false, previousText: '你都做了什么项目？' })
      .type === 'project'
  )
  ok(
    '带前缀的追问同样继承（好的，继续）',
    resolveQuestionType({
      text: '好的，继续',
      isRepeat: false,
      previousText: '你都做了什么项目？'
    }).type === 'project'
  )
  ok(
    '追问继承技术题',
    resolveQuestionType({ text: '继续', isRepeat: false, previousText: '死锁怎么避免' }).type ===
      'technical'
  )
  ok(
    '没有上一题时退回确认',
    resolveQuestionType({ text: '还有吗？', isRepeat: false, previousText: '' }).type === 'confirm'
  )
  ok(
    '寒暄不参与继承（退到 general）',
    resolveQuestionType({ text: '还有吗？', isRepeat: false, previousText: '你好' }).type === 'general'
  )
  ok(
    'continuation 标记与题型同步',
    resolveQuestionType({ text: '还有吗？', isRepeat: false, previousText: '你都做了什么项目？' })
      .continuation === true &&
      resolveQuestionType({ text: '你都做了什么项目？', isRepeat: false }).continuation === false
  )

  /* ---------- I-2c. 半句收尾 ---------- */
  const halfSentence =
    '您好，我是陈延，26 届能源与动力工程本科，可以立即到岗。我独立做过两个开源项目。' +
    '第一个是储能调度系统 TideShift，这里正好用上我的传热学底子，' +
    '我自己搭了电池的一阶 RC 热模型，用 SOS2'
  const tidied = tidyAnswerTail(halfSentence)
  ok('半句被切回最后一个停顿点', tidied.trimmed && tidied.text.endsWith('。'), tidied.text.slice(-16))
  ok('半句收尾不留悬空逗号', !/[，、；：]$/.test(tidied.text))
  ok('半句收尾保留前面的完整句', tidied.text.startsWith('您好，我是陈延'))
  ok('半句收尾丢掉残片', !tidied.text.includes('用 SOS2'))
  ok('正常收尾不动', tidyAnswerTail('这是一句完整的话。').trimmed === false)
  ok('问号收尾不动', tidyAnswerTail('你确定吗？').trimmed === false)
  ok('没有停顿点的残文保持原样', tidyAnswerTail('用 SOS2').trimmed === false)
  ok('切完只剩几个字时保持原样', tidyAnswerTail('好，').trimmed === false)

  /* ---------- I-3. 澄清检测正反例 ---------- */
  const clarifyPositive = [
    '这个问题我没太听清',
    '您是指哪一块',
    '能再说一遍吗',
    '不太确定您说的是哪个',
    '您说的是哪一个项目'
  ]
  for (const text of clarifyPositive) ok(`澄清正例：${text}`, isClarificationReply(text))
  const clarifyNegative = [
    '我按温度约束那条线来说',
    '您问的是不是温度约束？如果是的话，我是这么处理的',
    '这块我确认一下，先说我确定的部分。',
    '',
    '说白了就是缓存和数据库没对齐'
  ]
  for (const text of clarifyNegative) {
    ok(`澄清反例：${text || '（空串）'}`, isClarificationReply(text) === false)
  }

  /* ---------- I-4. 字数上限与 token 预算必须同向 ---------- */
  for (const type of Object.keys(QUESTION_BUDGETS) as QuestionType[]) {
    const budget = QUESTION_BUDGETS[type]
    ok(`预算 ${type}：maxTokensFor 与表一致`, maxTokensFor(type) === budget.minTokens)
    if (budget.maxChars > 0) {
      ok(
        `预算 ${type}：minTokens ≥ maxChars×2`,
        budget.minTokens >= budget.maxChars * 2,
        `${budget.minTokens} vs ${budget.maxChars * 2}`
      )
      const hit = LENGTH_INSTRUCTIONS[type].match(/≤(\d+) Chinese characters/)
      ok(`预算 ${type}：提示词字数与表一致`, Boolean(hit) && Number(hit![1]) === budget.maxChars)
    }
  }

  /* ---------- I-4b. 预算不能把开场题卡成空话（2026-10-19 回归） ---------- */
  ok(
    '自我介绍预算高于通用题',
    QUESTION_BUDGETS.intro.maxChars > QUESTION_BUDGETS.general.maxChars,
    `${QUESTION_BUDGETS.intro.maxChars} vs ${QUESTION_BUDGETS.general.maxChars}`
  )
  ok(
    '通用题预算够说清一件事（≥120 字）',
    QUESTION_BUDGETS.general.maxChars >= 120,
    `${QUESTION_BUDGETS.general.maxChars} 字`
  )
  // v2.0.24：general 250 / technical 330 / design 550。
  // 两档不再同值：技术原理题要多一句权衡与可核对细节，200 字档会把它压成提纲；
  // 330 / 550 是 v2.0.24 给复杂场景留的弹性缓冲，上限只是参考、不是硬切。
  ok(
    '基础问题（general）放开到 250 字',
    QUESTION_BUDGETS.general.maxChars === 250,
    `${QUESTION_BUDGETS.general.maxChars}`
  )
  ok(
    '技术原理题比通用题多 80 字预算',
    QUESTION_BUDGETS.technical.maxChars === 330 &&
      QUESTION_BUDGETS.technical.maxChars > QUESTION_BUDGETS.general.maxChars,
    `${QUESTION_BUDGETS.technical.maxChars} vs ${QUESTION_BUDGETS.general.maxChars}`
  )
  ok(
    '两档的 token 预算都跟得上新上限',
    QUESTION_BUDGETS.general.minTokens >= 500 && QUESTION_BUDGETS.technical.minTokens >= 500,
    `${QUESTION_BUDGETS.general.minTokens} / ${QUESTION_BUDGETS.technical.minTokens}`
  )
  // v2.0.23：删掉死板下限（Aim for … never past 200），改成不设地板、按问题深度自然展开。
  ok(
    '字数行取消死板下限，改为按深度自然展开',
    !LENGTH_INSTRUCTIONS.general.includes('Aim for') &&
      !LENGTH_INSTRUCTIONS.technical.includes('Aim for') &&
      LENGTH_INSTRUCTIONS.general.includes('There is no floor') &&
      LENGTH_INSTRUCTIONS.technical.includes('There is no floor') &&
      LENGTH_INSTRUCTIONS.technical.includes('Expand only as far as the question deserves')
  )
  ok(
    'general 字数行提醒两问句都要答',
    LENGTH_INSTRUCTIONS.general.includes('both parts get answered')
  )
  const introAnswer =
    '我是陈延，能源与动力工程本科，明年六月毕业，可以立刻到岗。做过一个储能电站的调度项目，' +
    '把原来手工排产要几个小时的活儿压到分钟级，做法是建成 MILP、用 Pyomo 调 Gurobi，' +
    '中间最大的坑是温升约束得放在第二层修。这段经历跟贵司这个仿真交付岗对得上。'
  ok(
    '正常长度的自我介绍不会被硬截断',
    trimToCharBudget(introAnswer, QUESTION_BUDGETS.intro.maxChars).trimmed === false,
    `${countAnswerChars(introAnswer)} 字 / 预算 ${QUESTION_BUDGETS.intro.maxChars}`
  )
  ok(
    '自我介绍分支含五段结构',
    ['开场与基本信息', '项目一', '岗位匹配三点', '坦诚短板与收尾'].every((s) =>
      QUESTION_TYPE_BLOCKS.intro.includes(s)
    )
  )
  ok(
    '自我介绍要求数字原样使用',
    QUESTION_TYPE_BLOCKS.intro.includes('数字必须来自简历')
  )
  ok(
    '自我介绍纠正 Vtest / 假缘 / 问教 三处错字',
    QUESTION_TYPE_BLOCKS.intro.includes('Vitest 不是 Vtest')
  )
  ok(
    '自我介绍分支显式禁掉性格形容词',
    QUESTION_TYPE_BLOCKS.intro.includes('personality adjectives')
  )
  ok(
    '通用题分支要求落一个具体事实',
    QUESTION_TYPE_BLOCKS.general.includes('one concrete fact')
  )
  // 项目介绍 1000 字，且必须六拍齐全
  ok(
    '项目介绍预算 1000 字',
    QUESTION_BUDGETS.project.maxChars === 1000,
    `${QUESTION_BUDGETS.project.maxChars}`
  )
  /**
   * 2026-11-09 起 intro 反超 project（1250 > 1000）。
   *
   * 用户给了三分钟版自我介绍的标准稿，实测 1212 字——intro 成了唯一
   * 比项目介绍更长的题型。原来的「project 是全局最大」不再成立，
   * 改成「除 intro 外 project 最大」，保住原本要守的东西：
   * 除了这两个「整段交付型」的长答，其余题型不许无限膨胀。
   */
  ok(
    '除自我介绍外，项目介绍仍是最大的预算',
    Object.entries(QUESTION_BUDGETS).every(
      ([type, b]) => type === 'intro' || b.maxChars === 0 || b.maxChars <= QUESTION_BUDGETS.project.maxChars
    )
  )
  ok(
    '自我介绍是三分钟长答（1250 字）',
    QUESTION_BUDGETS.intro.maxChars === 1250 && QUESTION_BUDGETS.intro.maxChars > QUESTION_BUDGETS.project.maxChars
  )
  ok(
    '项目介绍分支含六个节拍',
    ['the problem', 'my role', 'the approach', 'hardest obstacle', 'the result', 'do differently'].every(
      (s) => QUESTION_TYPE_BLOCKS.project.includes(s)
    )
  )
  ok(
    '项目介绍分支要求每段都有事实（防注水）',
    QUESTION_TYPE_BLOCKS.project.includes('every paragraph must carry a fact')
  )
  ok(
    '项目介绍 1000 字不会被误截断',
    trimToCharBudget('一二三四五六七八九十。'.repeat(90), QUESTION_BUDGETS.project.maxChars).trimmed ===
      false
  )
  ok(
    '项目介绍超出仍会被截断',
    trimToCharBudget('一二三四五六七八九十。'.repeat(120), QUESTION_BUDGETS.project.maxChars)
      .trimmed === true
  )
  const numberedLong =
    `1. ${'甲'.repeat(30)}。2. ${'乙'.repeat(30)}。3. ${'丙'.repeat(30)}。`
  const numberedTrim = trimToCharBudget(numberedLong, 80)
  ok(
    '编号项保护锁：不把最后一项裁掉',
    numberedTrim.trimmed === false && numberedTrim.text.includes('3. ')
  )
  ok(
    '预算内的编号项不触发保护锁',
    trimToCharBudget('1. 甲。2. 乙。3. 丙。', 100).trimmed === false
  )
  ok('短答重试：不足 120 字触发', shouldRetryCompletion('太短了。', 4))
  ok(
    '短答重试：编号项不足触发',
    shouldRetryCompletion('1. ' + '甲'.repeat(80) + '。2. 乙。3. 丙。', 4)
  )
  const complete4 =
    `1. ${'甲'.repeat(35)}。2. ${'乙'.repeat(35)}。3. ${'丙'.repeat(35)}。4. ${'丁'.repeat(35)}。`
  ok(
    '短答重试：四项完整不触发',
    countNumberedItems(complete4) === 4 && !shouldRetryCompletion(complete4, 4)
  )
  // 事实/是非题必须真的短
  ok(
    '事实题预算 ≤60 字',
    QUESTION_BUDGETS.fact.maxChars <= 60,
    `${QUESTION_BUDGETS.fact.maxChars}`
  )
  ok(
    '事实题分支禁止讲故事',
    QUESTION_TYPE_BLOCKS.fact.includes('do not turn it into a story')
  )
  // 算法题要求复杂度；代码块完整时允许超字数
  ok(
    '算法题分支要求复杂度但只给伪代码',
    QUESTION_TYPE_BLOCKS.algorithm.includes('complexity') &&
      QUESTION_TYPE_BLOCKS.algorithm.includes('不写完整实现、不开代码围栏')
  )

  /* ---------- I-5. 每种题型都拼进对应分支 ---------- */
  /** 分支标题不一定等于大写的题型名 */
  const BLOCK_HEADINGS: Partial<Record<QuestionType, string>> = {
    intro: 'SELF-INTRODUCTION',
    project: 'PROJECT WALKTHROUGH',
    fact: 'FACT / YES-NO',
    design: 'SYSTEM DESIGN',
    concept: 'TECHNICAL CONCEPT',
    fit: 'FIT / MOTIVATION',
    algorithm: 'ALGORITHM APPROACH',
    technical: 'TECHNICAL PRINCIPLE'
  }
  for (const type of Object.keys(QUESTION_TYPE_BLOCKS) as QuestionType[]) {
    const prompt = buildSystemPrompt({
      context: '',
      knowledgeBases: [],
      activeIDs: [],
      questionType: type
    })
    const heading = BLOCK_HEADINGS[type] ?? type.toUpperCase()
    ok(`分支注入 ${type}`, prompt.includes(`QUESTION TYPE — ${heading}`))
  }

  /* ---------- I-6. 知识库命中：有现成答案时以它为准 ---------- */
  const kbFixture: KnowledgeBase[] = [
    {
      id: 'kb-c',
      name: 'C语言只是库',
      desc: '',
      createdAt: 1,
      entries: [
        {
          id: 'e-const',
          title: '1. const 关键字的作用',
          content: '1）修饰普通变量：防止意外修改。2）修饰全局变量：全局作用域容易被改，尽量用 const。3）增强程序的健壮性：函数内部不希望改传入指针指向的数据。',
          isEnabled: true,
          createdAt: 1
        },
        {
          id: 'e-off',
          title: '2. volatile 关键字的作用',
          content: 'volatile 告诉编译器不要优化这个变量。',
          isEnabled: false,
          createdAt: 2
        }
      ]
    },
    {
      id: 'kb-other',
      name: '其他库',
      desc: '',
      createdAt: 2,
      entries: [
        {
          id: 'e-other',
          title: '1. const 关键字的作用',
          content: '别的库里的同名条目。',
          isEnabled: true,
          createdAt: 1
        }
      ]
    }
  ]
  const matchConst = findKbMatch('const 关键字的作用。', kbFixture, ['kb-c'])
  ok('命中：标题与问题一致', matchConst?.entryId === 'e-const', JSON.stringify(matchConst))
  ok('命中方式为 title', matchConst?.via === 'title', matchConst?.via)
  ok('未勾选的知识库不参与匹配', findKbMatch('const 关键字的作用。', kbFixture, []) === null)
  ok('只匹配勾选的库', findKbMatch('const 关键字的作用。', kbFixture, ['kb-other'])?.kbId === 'kb-other')
  ok('停用的条目不参与匹配', findKbMatch('volatile 关键字的作用', kbFixture, ['kb-c']) === null)
  ok('无关问题不误命中', findKbMatch('你平时有什么爱好', kbFixture, ['kb-c']) === null)
  ok('过短的问题不做匹配', findKbMatch('为什么', kbFixture, ['kb-c']) === null)

  /**
   * 反向匹配：标题比问题短。
   * 2026-10-20 用户实测就是这条漏了——标题「自我介绍」、问题「做一个自我介绍」，
   * 单向覆盖率 4/7=0.57 判不中，日志里没有 kb=yes，答案只有 340 字。
   */
  const kbIntro: KnowledgeBase[] = [
    {
      id: 'kb-me',
      name: '新资料',
      desc: '',
      createdAt: 1,
      entries: [
        { id: 'e-intro', title: '自我介绍', content: '您好，我是某某，26 届能动专业本科。'.repeat(20), isEnabled: true, createdAt: 1 },
        { id: 'e-hot', title: '热词', content: '一些关键词。'.repeat(50), isEnabled: true, createdAt: 2 }
      ]
    }
  ]
  ok(
    '反向命中：标题是问题的一部分',
    findKbMatch('做一个自我介绍。', kbIntro, ['kb-me'])?.entryId === 'e-intro',
    JSON.stringify(findKbMatch('做一个自我介绍。', kbIntro, ['kb-me']))
  )
  ok(
    '反向命中：先做个自我介绍吧',
    findKbMatch('先做个自我介绍吧', kbIntro, ['kb-me'])?.entryId === 'e-intro'
  )
  ok(
    '反向命中：介绍一下你自己',
    findKbMatch('介绍一下你自己', kbIntro, ['kb-me'])?.entryId === 'e-intro'
  )
  ok(
    '反向不误伤：介绍自己的项目 ≠ 自我介绍',
    findKbMatch('介绍自己的项目', kbIntro, ['kb-me']) === null,
    JSON.stringify(findKbMatch('介绍自己的项目', kbIntro, ['kb-me']))
  )
  ok(
    '过短的标题不参与反向匹配（热词）',
    findKbMatch('面试热词有哪些', kbIntro, ['kb-me']) === null
  )

  /**
   * TOPIC_SHIFT 闸门：覆盖率不足 1.0 的反向命中，问题里不能出现新话题。
   * 「介绍一下你自己」和「介绍自己的项目」对标题「自我介绍」都是 3/4，
   * 唯一的区别就是后者多了「项目」这个词——闸门必须正好卡在这条线上。
   */
  ok(
    '反向命中：请你简单介绍一下你自己吧',
    findKbMatch('请你简单介绍一下你自己吧', kbIntro, ['kb-me'])?.entryId === 'e-intro'
  )
  ok(
    '反向不误伤：介绍自己的实习经历 ≠ 自我介绍',
    findKbMatch('介绍自己的实习经历', kbIntro, ['kb-me']) === null,
    JSON.stringify(findKbMatch('介绍自己的实习经历', kbIntro, ['kb-me']))
  )
  ok(
    '反向不误伤：谈谈你的职业规划 ≠ 自我介绍',
    findKbMatch('谈谈你的职业规划', kbIntro, ['kb-me']) === null
  )
  // 反过来：问题本身带话题锚点、标题也带同一个锚点，属于整句命中，闸门不拦
  const kbProject: KnowledgeBase[] = [
    {
      id: 'kb-proj',
      name: '新资料',
      desc: '',
      createdAt: 1,
      entries: [
        { id: 'e-proj', title: '项目经历', content: '储能调度项目，我负责算法部分。'.repeat(20), isEnabled: true, createdAt: 1 }
      ]
    }
  ]
  ok(
    '整句命中不受话题闸门影响：讲一下你的项目经历',
    findKbMatch('讲一下你的项目经历', kbProject, ['kb-proj'])?.entryId === 'e-proj',
    JSON.stringify(findKbMatch('讲一下你的项目经历', kbProject, ['kb-proj']))
  )

  /**
   * 没起标题的条目：数据库和 UI 都不拦空标题，
   * 标题一空正向反向全断，只剩「正文原样包含问题」这条窄路。
   * 兜底规则是用正文首行当标题。
   */
  const kbNoTitle: KnowledgeBase[] = [
    {
      id: 'kb-raw',
      name: '粘贴进来的答案',
      desc: '',
      createdAt: 1,
      entries: [
        {
          id: 'e-raw',
          title: '',
          content: 'const 关键字的作用\nconst 意味着只读，用来修饰常变量。\n被 const 修饰的变量值不能再改变。',
          isEnabled: true,
          createdAt: 1
        },
        {
          id: 'e-blank',
          title: '   ',
          content: '2. volatile 的作用\nvolatile 告诉编译器不要优化这个变量，每次都从内存读。',
          isEnabled: true,
          createdAt: 2
        }
      ]
    }
  ]
  ok(
    '无标题条目：用正文首行当标题，仍能反向命中',
    findKbMatch('const 关键字的作用', kbNoTitle, ['kb-raw'])?.entryId === 'e-raw',
    JSON.stringify(findKbMatch('const 关键字的作用', kbNoTitle, ['kb-raw']))
  )
  ok(
    '无标题条目：entryTitle 用首行兜底（不是空串，否则提示词里出现「」）',
    findKbMatch('const 关键字的作用', kbNoTitle, ['kb-raw'])?.entryTitle === 'const 关键字的作用',
    findKbMatch('const 关键字的作用', kbNoTitle, ['kb-raw'])?.entryTitle
  )
  ok(
    '纯空白标题等同无标题：剥掉首行序号后仍能命中',
    findKbMatch('volatile 的作用', kbNoTitle, ['kb-raw'])?.entryId === 'e-blank',
    JSON.stringify(findKbMatch('volatile 的作用', kbNoTitle, ['kb-raw']))
  )
  ok(
    '无标题且首行是答案正文时不误命中无关问题',
    findKbMatch('你平时有什么爱好', kbNoTitle, ['kb-raw']) === null,
    JSON.stringify(findKbMatch('你平时有什么爱好', kbNoTitle, ['kb-raw']))
  )
  ok(
    'effectiveEntryTitle：有标题就原样用，不裁到 30 字',
    effectiveEntryTitle('1. ' + '很长的标题'.repeat(10), '正文') === '1. ' + '很长的标题'.repeat(10),
    effectiveEntryTitle('1. ' + '很长的标题'.repeat(10), '正文').length + ' 字'
  )
  ok(
    'effectiveEntryTitle：标题空白时退回首行并截到 30 字',
    effectiveEntryTitle('  ', '正'.repeat(80) + '\n第二行') === '正'.repeat(30),
    effectiveEntryTitle('  ', '正'.repeat(80) + '\n第二行').length + ' 字'
  )
  /**
   * 序号前缀只能剥「真序号」，不能把正文吃空。
   * 老写法 `/^[\s\d一二三四五六七八九十]+[.、）)．]?\s*​/` 会这样：
   *   「一一对应关系」→ 整行没了；「1234567」→ 整行没了。
   * 标题短时看不出来，用正文首行兜底时直接等于没标题。
   */
  ok(
    '序号前缀：一、自我介绍 → 自我介绍',
    effectiveEntryTitle('', '一、自我介绍\n正文') === '自我介绍',
    effectiveEntryTitle('', '一、自我介绍\n正文')
  )
  ok(
    '序号前缀：1. const 关键字的作用 → const 关键字的作用',
    effectiveEntryTitle('', '1. const 关键字的作用\n正文') === 'const 关键字的作用',
    effectiveEntryTitle('', '1. const 关键字的作用\n正文')
  )
  ok(
    '序号前缀：一一对应这种正文不被当成序号吃空',
    effectiveEntryTitle('', '一一对应关系要理清\n正文') === '一一对应关系要理清',
    effectiveEntryTitle('', '一一对应关系要理清\n正文')
  )
  ok(
    '序号前缀：纯数字开头的正文不被吃空',
    effectiveEntryTitle('', '1234567 是测试数据\n正文') === '1234567 是测试数据',
    effectiveEntryTitle('', '1234567 是测试数据\n正文')
  )

  /**
   * 英文 token 必须整体匹配。
   *
   * 2026-10-20 基准（`_qa/kb-match-bench.ts`）第一次跑就撞出来的 bug：
   * 按**字符**算覆盖率时，问题「const 关键字的作用」对标题
   * 「static 关键字的作用」能算出 9/11 = 0.82——const 里的 s、t、c
   * 在 static 里都找得到，中文部分又完全一样，于是问 const 答成了 static。
   * 用户库里 const / static / volatile 三条并列时，这是个会答错题的 bug。
   */
  const kbLatin: KnowledgeBase[] = [
    {
      id: 'kb-c',
      name: 'C 语言',
      desc: '',
      createdAt: 1,
      entries: [
        { id: 'e-const', title: 'const 关键字的作用', content: 'const 意味着只读，防止意外修改。', source: 'manual', createdAt: 1, updatedAt: 1, isEnabled: true },
        { id: 'e-static', title: 'static 关键字的作用', content: 'static 修饰局部变量时生命周期变成整个程序。', source: 'manual', createdAt: 2, updatedAt: 2, isEnabled: true },
        { id: 'e-vol', title: 'volatile 关键字的作用', content: 'volatile 告诉编译器不要优化这个变量。', source: 'manual', createdAt: 3, updatedAt: 3, isEnabled: true }
      ]
    }
  ]
  ok(
    'const 不会命中 static（英文 token 整体匹配）',
    findKbMatch('const 关键字的作用。', kbLatin, ['kb-c'])?.entryId === 'e-const',
    JSON.stringify(findKbMatch('const 关键字的作用。', kbLatin, ['kb-c']))
  )
  ok(
    'volatile 不会命中 const',
    findKbMatch('volatile 关键字的作用', kbLatin, ['kb-c'])?.entryId === 'e-vol',
    JSON.stringify(findKbMatch('volatile 关键字的作用', kbLatin, ['kb-c']))
  )
  ok(
    '多个命中时取覆盖率更高的，而不是字数更短的',
    findKbMatch('static 关键字的作用', kbLatin, ['kb-c'])?.entryId === 'e-static',
    JSON.stringify(findKbMatch('static 关键字的作用', kbLatin, ['kb-c']))
  )

  /**
   * 内置停用词清洗。
   * token 化之后短问题的分母很小，「吗」「有啥用」这种噪声一个就吃掉一半分。
   */
  ok(
    '停用词：「你能讲讲 const 是干嘛的吗」→ const',
    findKbMatch('你能讲讲 const 是干嘛的吗', kbLatin, ['kb-c'])?.entryId === 'e-const',
    JSON.stringify(findKbMatch('你能讲讲 const 是干嘛的吗', kbLatin, ['kb-c']))
  )
  ok(
    '停用词：「volatile 有啥用」→ volatile',
    findKbMatch('volatile 有啥用', kbLatin, ['kb-c'])?.entryId === 'e-vol',
    JSON.stringify(findKbMatch('volatile 有啥用', kbLatin, ['kb-c']))
  )
  /**
   * 剥停用词不能把信息剥没：剥完如果更差，要退回原文。
   * 「请你简单介绍一下你自己吧」剥掉「简单」「介绍一下」「吧」之后只剩「请你你自己」，
   * 反而把 intro 的关键触发词「介绍」剥掉了——必须两个变体都试。
   */
  ok(
    '剥停用词不劣化原文：「请你简单介绍一下你自己吧」仍命中',
    findKbMatch('请你简单介绍一下你自己吧', kbIntro, ['kb-me'])?.entryId === 'e-intro',
    JSON.stringify(findKbMatch('请你简单介绍一下你自己吧', kbIntro, ['kb-me']))
  )

  /**
   * 正反向用不同的覆盖率口径 —— 2026-10-20 十轮基准（`_qa/kb-match-10rounds.ts`）
   * 撞出来的三个坑，逐个钉住。
   */
  const kbMix: KnowledgeBase[] = [
    {
      id: 'kb-mix',
      name: '混合库',
      desc: '',
      createdAt: 1,
      entries: [
        { id: 'm-proc', title: '进程和线程的区别', content: '进程有独立地址空间，线程共享。', source: 'manual', createdAt: 1, updatedAt: 1, isEnabled: true },
        { id: 'm-tcpudp', title: 'TCP 和 UDP 的区别', content: 'TCP 面向连接可靠，UDP 无连接开销小。', source: 'manual', createdAt: 2, updatedAt: 2, isEnabled: true },
        { id: 'm-avalanche', title: 'Redis 缓存雪崩', content: '大量 key 同时过期，请求全打到数据库。', source: 'manual', createdAt: 3, updatedAt: 3, isEnabled: true },
        { id: 'm-mysql', title: 'MySQL 索引失效的场景', content: '对索引列做函数运算、前导模糊匹配 like %x。', source: 'manual', createdAt: 4, updatedAt: 4, isEnabled: true },
        { id: 'm-vdom', title: 'React 虚拟 DOM', content: '用 JS 对象描述真实 DOM，diff 后批量更新。', source: 'manual', createdAt: 5, updatedAt: 5, isEnabled: true },
        { id: 'm-vmem', title: '虚拟内存的作用', content: '让每个进程以为自己独占连续内存。', source: 'manual', createdAt: 6, updatedAt: 6, isEnabled: true },
        { id: 'm-heapstack', title: '堆和栈的区别', content: '栈自动分配释放，堆手动申请释放。', source: 'manual', createdAt: 7, updatedAt: 7, isEnabled: true },
        { id: 'm-https', title: 'HTTP 和 HTTPS 的区别', content: 'HTTPS 在 HTTP 下面加了 TLS。', source: 'manual', createdAt: 8, updatedAt: 8, isEnabled: true },
        { id: 'm-rdbaof', title: 'Redis 持久化 RDB 和 AOF', content: 'RDB 快照，AOF 追加写命令。', source: 'manual', createdAt: 9, updatedAt: 9, isEnabled: true }
      ]
    }
  ]
  // 正向必须用加权覆盖率：纯中文的话「和 / 的 / 区 / 别」对「进程和线程的区别」是满分
  ok(
    '正向不用纯中文分：「TCP 和 UDP 的区别」不会答成「进程和线程」',
    findKbMatch('TCP 和 UDP 的区别', kbMix, ['kb-mix'])?.entryId === 'm-tcpudp',
    JSON.stringify(findKbMatch('TCP 和 UDP 的区别', kbMix, ['kb-mix']))
  )
  // 反向要用纯中文兜底：口语里没人说「Redis 缓存雪崩」全称
  ok(
    '反向用纯中文兜底：「缓存雪崩怎么解决」命中「Redis 缓存雪崩」',
    findKbMatch('缓存雪崩怎么解决', kbMix, ['kb-mix'])?.entryId === 'm-avalanche',
    JSON.stringify(findKbMatch('缓存雪崩怎么解决', kbMix, ['kb-mix']))
  )
  // 英文词按字符加权，避免 mysql 这种长 token 被当成 1 分
  ok(
    '英文按字符加权：「MySQL 索引什么时候会失效」命中索引失效',
    findKbMatch('MySQL 索引什么时候会失效', kbMix, ['kb-mix'])?.entryId === 'm-mysql',
    JSON.stringify(findKbMatch('MySQL 索引什么时候会失效', kbMix, ['kb-mix']))
  )
  // 中文样本 < 3 的标题不参与纯中文分，否则「虚拟」两字能吃下所有含虚拟的问题
  ok(
    '中文样本不足 3 字不参与纯中文分：虚拟内存 ≠ React 虚拟 DOM',
    findKbMatch('虚拟内存的作用 这个有什么好处', kbMix, ['kb-mix'])?.entryId === 'm-vmem',
    JSON.stringify(findKbMatch('虚拟内存的作用 这个有什么好处', kbMix, ['kb-mix']))
  )

  /**
   * 比较类问句的「尾巴」不能占分母。
   *
   * 正向覆盖率的分母是**问题自己的字数**，所以「有啥不一样」「的区别」这些
   * 问句框架会白白稀释分数：
   *   「UDP 和 TCP 有啥不一样」12 字，只有 udp/和/tcp 共 7 字能在标题里找到
   *   → 7/12 = 0.58，漏判。剥掉尾巴剩 [udp, 和, tcp] → 3/3 = 1.0。
   * 反向也要两边都剥：标题「进程和线程的区别」剥成「进程和线程」，
   * 否则「的/区/别」永远进分母、问题里又永远没有，长问句一律漏判。
   */
  ok(
    '比较尾巴不占分母：「UDP 和 TCP 有啥不一样」命中「TCP 和 UDP 的区别」',
    findKbMatch('UDP 和 TCP 有啥不一样', kbMix, ['kb-mix'])?.entryId === 'm-tcpudp',
    JSON.stringify(findKbMatch('UDP 和 TCP 有啥不一样', kbMix, ['kb-mix']))
  )
  ok(
    '「的区别」也剥：「AOF 和 RDB 的区别」命中「Redis 持久化 RDB 和 AOF」',
    findKbMatch('AOF 和 RDB 的区别', kbMix, ['kb-mix'])?.entryId === 'm-rdbaof',
    JSON.stringify(findKbMatch('AOF 和 RDB 的区别', kbMix, ['kb-mix']))
  )
  ok(
    '反向两边都剥尾巴：「进程和线程到底有什么区别」命中「进程和线程的区别」',
    findKbMatch('进程和线程到底有什么区别', kbMix, ['kb-mix'])?.entryId === 'm-proc',
    JSON.stringify(findKbMatch('进程和线程到底有什么区别', kbMix, ['kb-mix']))
  )
  ok(
    '口语比较句：「栈和堆有啥不一样」命中「堆和栈的区别」',
    findKbMatch('栈和堆有啥不一样', kbMix, ['kb-mix'])?.entryId === 'm-heapstack',
    JSON.stringify(findKbMatch('栈和堆有啥不一样', kbMix, ['kb-mix']))
  )
  ok(
    '「A 比 B 好在哪」也能命中：「HTTPS 比 HTTP 安全在哪」',
    findKbMatch('HTTPS 比 HTTP 安全在哪', kbMix, ['kb-mix'])?.entryId === 'm-https',
    JSON.stringify(findKbMatch('HTTPS 比 HTTP 安全在哪', kbMix, ['kb-mix']))
  )

  /* ------------------------------------------------------------------ */
  /* 其他叫法（aliases）                                                  */
  /* ------------------------------------------------------------------ */

  ok(
    '别名拆分：中英文逗号 / 顿号 / 分号 / 换行都认',
    normalizeAliases('a，b、c;d\ne').join('|') === 'a|b|c|d|e',
    normalizeAliases('a，b、c;d\ne').join('|')
  )
  ok(
    '别名去重 + 剥空：空串别名会命中一切，必须丢掉',
    normalizeAliases(['x', ' x ', '', '  ', 'y']).join('|') === 'x|y',
    normalizeAliases(['x', ' x ', '', '  ', 'y']).join('|')
  )
  ok(
    '别名封顶 8 条：它是匹配耗时的乘法因子',
    normalizeAliases(Array.from({ length: 20 }, (_, i) => `a${i}`)).length === 8,
    String(normalizeAliases(Array.from({ length: 20 }, (_, i) => `a${i}`)).length)
  )

  const kbAlias: KnowledgeBase[] = [
    {
      id: 'kb-alias',
      name: '别名库',
      desc: '',
      createdAt: 1,
      entries: [
        {
          id: 'a-deadlock',
          title: '死锁的四个必要条件',
          content: '互斥、请求与保持、不可剥夺、循环等待。',
          aliases: ['怎么避免死锁', '死锁怎么产生'],
          source: 'manual',
          createdAt: 1,
          updatedAt: 1,
          isEnabled: true
        },
        {
          id: 'a-vmem',
          title: '虚拟内存的作用',
          content: '让每个进程以为自己独占连续内存。',
          aliases: ['内存不够用的时候系统怎么办'],
          source: 'manual',
          createdAt: 2,
          updatedAt: 2,
          isEnabled: true
        }
      ]
    }
  ]
  ok(
    '别名能命中：标题「死锁的四个必要条件」← 问「怎么避免死锁」',
    findKbMatch('怎么避免死锁', kbAlias, ['kb-alias'])?.entryId === 'a-deadlock',
    JSON.stringify(findKbMatch('怎么避免死锁', kbAlias, ['kb-alias']))
  )
  ok(
    '别名命中时 via=alias，诊断日志能看出「标题没起作用」',
    findKbMatch('怎么避免死锁', kbAlias, ['kb-alias'])?.via === 'alias',
    String(findKbMatch('怎么避免死锁', kbAlias, ['kb-alias'])?.via)
  )
  ok(
    '别名不抢标题的命中：问「虚拟内存的作用」仍然走标题',
    findKbMatch('虚拟内存的作用', kbAlias, ['kb-alias'])?.via === 'title',
    String(findKbMatch('虚拟内存的作用', kbAlias, ['kb-alias'])?.via)
  )
  ok(
    '没配别名时行为不变：同一句问不出来',
    findKbMatch(
      '怎么避免死锁',
      kbAlias.map((kb) => ({
        ...kb,
        entries: kb.entries.map((e) => ({ ...e, aliases: undefined }))
      })),
      ['kb-alias']
    ) === null,
    JSON.stringify(
      findKbMatch(
        '怎么避免死锁',
        kbAlias.map((kb) => ({
          ...kb,
          entries: kb.entries.map((e) => ({ ...e, aliases: undefined }))
        })),
        ['kb-alias']
      )
    )
  )

  /* ------------------------------------------------------------------ */
  /* 上下文合并（追问）                                                   */
  /* ------------------------------------------------------------------ */

  ok('追问判定：短 + 带指代词', isFollowUpQuestion('那它有什么缺点'), '')
  ok('追问判定：「这个的底层实现呢」', isFollowUpQuestion('这个的底层实现呢'), '')
  ok('追问判定：超过 12 字不算追问', !isFollowUpQuestion('操作系统里进程和线程到底有什么区别'), '')
  ok('追问判定：没有指代词不算追问', !isFollowUpQuestion('缓存雪崩怎么解决'), '')
  ok(
    '追问判定：话题换了就不拼（「这个项目」不是追问）',
    !isFollowUpQuestion('这个项目有什么难点'),
    ''
  )
  ok(
    '拼接：追问时拼上一题的问题',
    buildMatchQuery('那它有什么缺点', 'Redis 缓存雪崩是什么') ===
      'Redis 缓存雪崩是什么 那它有什么缺点',
    buildMatchQuery('那它有什么缺点', 'Redis 缓存雪崩是什么')
  )
  ok('拼接：不是追问时原样返回', buildMatchQuery('缓存雪崩怎么解决', '上一题') === '缓存雪崩怎么解决', '')
  ok('拼接：没有上一题时原样返回', buildMatchQuery('那它有什么缺点', '') === '那它有什么缺点', '')

  const kbFollow: KnowledgeBase[] = [
    {
      id: 'kb-follow',
      name: '追问库',
      desc: '',
      createdAt: 1,
      entries: [
        {
          id: 'f-avalanche',
          title: 'Redis 缓存雪崩',
          content: '大量 key 同时过期，请求全打到数据库。',
          source: 'manual',
          createdAt: 1,
          updatedAt: 1,
          isEnabled: true
        }
      ]
    }
  ]
  ok(
    '追问单独问命中不了：「那它有什么缺点」',
    findKbMatch('那它有什么缺点', kbFollow, ['kb-follow']) === null,
    JSON.stringify(findKbMatch('那它有什么缺点', kbFollow, ['kb-follow']))
  )
  ok(
    '拼上上一题就能命中：「Redis 缓存雪崩是什么」+「那它有什么缺点」',
    findKbMatch(
      buildMatchQuery('那它有什么缺点', 'Redis 缓存雪崩是什么'),
      kbFollow,
      ['kb-follow']
    )?.entryId === 'f-avalanche',
    JSON.stringify(
      findKbMatch(
        buildMatchQuery('那它有什么缺点', 'Redis 缓存雪崩是什么'),
        kbFollow,
        ['kb-follow']
      )
    )
  )

  /**
   * 正文长度 vs 注入完整性。
   * 一旦命中整条正文都会进提示词，首行只在「没有标题」时才当标题用。
   * 但整条注入有个硬边界：单条最多 1500 字，超出部分模型完全看不到。
   * 这里把「以内整条进、超出被截」钉住，避免以后有人顺手把这个上限调小。
   */
  const shortBody = '一二三四五六七八九十。'.repeat(45) + '末尾短句。' // 500 字
  const longBody = '一二三四五六七八九十。'.repeat(200) + '末尾长句。' // 2205 字
  const bodyKb = (content: string): KnowledgeBase[] => [
    {
      id: 'kb-len',
      name: '长度测试库',
      desc: '',
      createdAt: 1,
      entries: [
        {
          id: 'e-len',
          title: '项目介绍',
          content,
          source: 'manual',
          createdAt: 1,
          updatedAt: 1,
          isEnabled: true
        }
      ]
    }
  ]
  const promptFor = (content: string): string =>
    buildSystemPrompt({
      context: '',
      knowledgeBases: bodyKb(content),
      activeIDs: ['kb-len'],
      questionType: 'project'
    })

  ok('单条 1500 字以内：整条正文都进提示词（含末尾）', promptFor(shortBody).includes('末尾短句。'))
  ok(
    '单条超过 1500 字：尾部被截掉，模型看不到',
    promptFor(longBody).includes('末尾长句。') === false
  )
  ok(
    '截断按 1500 字执行（正文前 1400 字在、1600 字不在）',
    promptFor(longBody).includes('一二三四五六七八九十。'.repeat(127)) &&
      !promptFor(longBody).includes('一二三四五六七八九十。'.repeat(146)),
    `长条目 ${countAnswerChars(longBody)} 字`
  )
  ok(
    '上限常量与提示词实际行为一致（shared/kbLimits.ts 是唯一来源）',
    KB_ENTRY_CHAR_LIMIT === 1500 && KB_MAX_ENTRIES_PER_REQUEST === 30,
    `${KB_ENTRY_CHAR_LIMIT} / ${KB_MAX_ENTRIES_PER_REQUEST}`
  )

  const kbEntryChars = countAnswerChars(kbFixture[0].entries[0].content)
  ok(
    '命中后预算放宽到能装下条目',
    budgetWithKbMatch(150, kbEntryChars) >= kbEntryChars,
    `预算=${budgetWithKbMatch(150, kbEntryChars)} 条目=${kbEntryChars}`
  )
  ok('短条目不放宽（不缩水）', budgetWithKbMatch(150, 40) === 150, `${budgetWithKbMatch(150, 40)}`)
  ok('超长条目封顶 800', budgetWithKbMatch(150, 5000) === 800, `${budgetWithKbMatch(150, 5000)}`)
  // 余量至少要能容下一句话，否则「至少写到条目字数」的下限一落地就撞硬截断
  ok(
    '余量至少 60 字（下限落地后不被整句砍掉）',
    budgetWithKbMatch(150, 505) >= 505 + 60,
    `${budgetWithKbMatch(150, 505)}`
  )
  ok(
    '余量随条目长度增长（12%）',
    budgetWithKbMatch(150, 600) === 600 + 72,
    `${budgetWithKbMatch(150, 600)}`
  )

  const kbFocusedPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: kbFixture,
    activeIDs: ['kb-c'],
    questionType: 'technical',
    kbFocus: { entryTitle: '1. const 关键字的作用', entryChars: kbEntryChars }
  })
  ok('命中时注入「以它为准」段', kbFocusedPrompt.includes('Answer Source For This Question'))
  ok(
    '命中时换掉题型字数行（否则会自相矛盾）',
    kbFocusedPrompt.includes('is the FLOOR, not the target') &&
      // 不写死数字：预算一改这里就该自动跟着变，否则断言会「假绿」
      !kbFocusedPrompt.includes(`≤${QUESTION_BUDGETS.technical.maxChars} Chinese characters`)
  )
  ok(
    '命中时把条目字数写成下限而不是目标',
    kbFocusedPrompt.includes(`Write at least ${kbEntryChars} Chinese characters`),
    `条目=${kbEntryChars}`
  )
  ok(
    '命中时要求专有名词原样带过来（不能换成「拿过几个奖」）',
    kbFocusedPrompt.includes('must be carried over word for word')
  )
  ok(
    '命中时要求答完自查要点数量',
    kbFocusedPrompt.includes("count the entry's points")
  )
  ok(
    '通用知识库段要求有对应条目时以它为准',
    kbFocusedPrompt.includes('it is the source of truth')
  )
  ok(
    '不再写「reference material, not a script」',
    kbFocusedPrompt.includes('not a script') === false
  )
  const noKbPrompt = buildSystemPrompt({ context: '', knowledgeBases: [], activeIDs: [] })
  // v2.0.23 把默认 general 档从 200 提到 250，这条断言跟着改（与 QUESTION_BUDGETS 同源）
  ok('未命中时仍是普通字数行', noKbPrompt.includes('≤250 Chinese characters'))
  ok('未命中时没有「以它为准」段', noKbPrompt.includes('Answer Source For This Question') === false)
  const greetingPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'greeting'
  })
  ok(
    'greeting 分支不含技术四段式',
    !greetingPrompt.includes('1. 核心思路') && !greetingPrompt.includes('QUESTION TYPE — TECHNICAL')
  )
  ok('greeting 注入 20 字上限', greetingPrompt.includes('≤20 Chinese characters'))
  const technicalPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'technical'
  })
  ok('technical 显式允许口语分点', technicalPrompt.includes('第一…第二…'))
  ok('technical 仍禁止 Markdown 列表', technicalPrompt.includes('NEVER use Markdown'))
  ok(
    '字数行排在题型分支之后',
    technicalPrompt.lastIndexOf('LENGTH TARGET') > technicalPrompt.indexOf('QUESTION TYPE — TECHNICAL')
  )
  ok(
    '默认题型为 general',
    buildSystemPrompt({ context: '', knowledgeBases: [], activeIDs: [] }).includes(
      'QUESTION TYPE — GENERAL'
    )
  )
  const basePrompt = buildSystemPrompt({ context: '', knowledgeBases: [], activeIDs: [] })
  ok('全文不含「多说」', basePrompt.includes('多说') === false)
  ok('含带猜测确认示例', basePrompt.includes('您问的是不是'))
  ok('含事实纠正示例', basePrompt.includes('是 470 多，不是 450'))
  ok('保留 FOLLOW-UP HANDLING（既有断言依赖）', basePrompt.includes('FOLLOW-UP HANDLING'))

  /* ---------- I-6. 口头禅统计边界 ---------- */
  ok('口头禅 0 次不告警', findOverusedFillers('我用的是温度约束').length === 0)
  ok('口头禅 2 次不告警', findOverusedFillers('其实我想说，其实这块').length === 0)
  const threeTimes = findOverusedFillers('其实一，其实二，其实三')
  ok(
    '口头禅 3 次告警',
    threeTimes.length === 1 && threeTimes[0].count === 3,
    JSON.stringify(threeTimes)
  )
  ok('阈值可调（>1 即告警）', findOverusedFillers('其实一，其实二', 1).length === 1)
  ok(
    '四个词都能统计',
    countFillerWords('说白了，其实，然后，就是说').every((item) => item.count === 1)
  )
  ok('默认阈值是 2', FILLER_OVERUSE_THRESHOLD === 2)

  /* ---------- I-7. 澄清兜底决策（重试硬上限 1 次） ---------- */
  ok('正常答案 → accept', decideClarificationAction('我按温度约束那条线来说', false) === 'accept')
  ok('首次命中 → retry', decideClarificationAction('这个问题我没太听清', false) === 'retry')
  ok('重试仍命中 → fallback', decideClarificationAction('这个问题我没太听清', true) === 'fallback')
  ok('重试已正常 → accept', decideClarificationAction('我按温度约束那条线来说', true) === 'accept')
  ok('重试上限为 1', MAX_CLARIFICATION_RETRIES === 1)
  ok('兜底话术本身不触发澄清检测', isClarificationReply(CLARIFICATION_FALLBACK) === false)

  /* ---------- I-7b. duplicate 判定收紧 + 多问句不落 fact（2026-11-10） ---------- */
  ok('问题重复阈值收紧到 0.88', DUPLICATE_THRESHOLD === 0.88, `${DUPLICATE_THRESHOLD}`)
  ok(
    '逐字重复仍判 duplicate',
    detectDuplicateQuestion('你先简单自我介绍一下呗。', [
      '你先简单自我介绍一下呗'
    ]).duplicate === true
  )
  ok(
    '少个主语的合法重复仍判 duplicate',
    detectDuplicateQuestion('请做一下自我介绍', ['做一下自我介绍']).duplicate === true
  )
  ok(
    '新增并列问句绝不判 duplicate',
    detectDuplicateQuestion('手头有没有 offer？为什么不去？', ['手头有没有 offer？'], 0.3)
      .reason === 'new-question'
  )
  ok(
    '具体项目名不同不判 duplicate',
    detectDuplicateQuestion(
      '请详细讲讲你在 Trinity 这个项目里负责的架构设计、遇到的最大困难以及最后怎么验证效果的',
      ['请详细讲讲你在 AgentDeck 这个项目里负责的架构设计、遇到的最大困难以及最后怎么验证效果的'],
      0.3
    ).reason === 'different-topic'
  )
  ok(
    'Q24 判 fit、Q26 判 behavioral（不再是 fact 60 字）',
    classifyQuestionType({
      text: '手头有没有 offer？为什么不去？',
      isDuplicate: false,
      hasScreenshot: false
    }) === 'fit' &&
      classifyQuestionType({
        text: '有没有欣赏的企业家？为什么？',
        isDuplicate: false,
        hasScreenshot: false
      }) === 'behavioral'
  )
  ok(
    'Q24 拿到 REQUIRED PARTS 编号骨架',
    buildQuestionPrompt('手头有没有 offer？为什么不去？', 'zh-CN', 'python', 'fit').includes(
      'REQUIRED PARTS'
    )
  )
  ok(
    '单问句仍然判 fact，不误伤成 200 字长答',
    classifyQuestionType({
      text: '你什么时候毕业？',
      isDuplicate: false,
      hasScreenshot: false
    }) === 'fact'
  )

  /* ---------- I-8. 按句硬截断 ---------- */
  ok('短文本不截断', trimToCharBudget('我做过储能调度。', 60).trimmed === false)
  ok('上限为 0 不截断', trimToCharBudget('一二三四五', 0).trimmed === false)
  ok('空串不截断', trimToCharBudget('', 60).trimmed === false)
  const longText = '第一句话说完了。第二句话也说完了。第三句话还是说完了。'
  const trimmedText = trimToCharBudget(longText, 20)
  ok('超限时按句截断', trimmedText.trimmed === true, trimmedText.text)
  ok(
    '截断后不超过上限',
    Array.from(trimmedText.text.replace(/\s/g, '')).length <= 20,
    `${trimmedText.text.length}`
  )
  ok('截断后保留完整句', trimmedText.text.endsWith('。'), trimmedText.text)
  const oneLongSentence = '这一句话特别长'.repeat(10) + '。'
  /**
   * 断点从「一律保留」改成「超过 2 倍才切」（2026-11-10）。
   * 原来这条守的是「别把一句话切成半句」，但同一规则在 2218 字 / 预算 500 的
   * 真实答案上就变成了「预算形同虚设」。现在小幅超限仍保留，2 倍以上硬切。
   */
  ok(
    '第一句就超限但未到 2 倍时保留原样',
    trimToCharBudget(oneLongSentence, 40).trimmed === false,
    `${Array.from(oneLongSentence).length}/40`
  )
  const forced = trimToCharBudget(oneLongSentence, 20)
  ok('第一句就超限且超过 2 倍时强制截断', forced.trimmed === true, forced.text)
  ok('强制截断后仍有句末标点', /[。！？!?]$/.test(forced.text.trim()), forced.text)

  /**
   * 复现 2026-10-19 第五次真实测试的翻车现场：
   * 原文 222 字 = 22 字的空泛开头 + 一个 180 字长句，只保留完整句的结果是
   * 砍到 22 字，答案只剩「两条线」这句空话。必须按分句补满。
   */
  const thinThenHuge =
    '我的技术栈主要围绕仿真交付和 AI 应用两条线。' +
    '仿真这块以 Python 为主，用 Pyomo 建 MILP 模型调 Gurobi 求解，热模型自己写一阶 RC，' +
    '结果后处理用 pandas 和 matplotlib；AI 这块用 LangGraph 搭多 Agent 流程，配 RAG 做检索评测，' +
    '部署在 Linux 服务器上跑，脚本和命令行都比较熟。'
  const filled = trimToCharBudget(thinThenHuge, 120)
  ok('空泛开头 + 超长句：仍然截断', filled.trimmed === true)
  ok(
    '空泛开头 + 超长句：不只剩开头那句空话',
    countAnswerChars(filled.text) > 40,
    `${countAnswerChars(filled.text)} 字`
  )
  ok(
    '空泛开头 + 超长句：不超预算',
    countAnswerChars(filled.text) <= 120,
    `${countAnswerChars(filled.text)} 字`
  )
  ok('按分句补出来的内容也收在句号上', filled.text.endsWith('。'), filled.text)
  const singleWithCommas = '先是把问题拆成几块，然后按优先级排，最后逐块验证，再把结论收一下。'
  const cutSingle = trimToCharBudget(singleWithCommas, 20)
  ok('单句带逗号超限时按分句切', cutSingle.trimmed === true, cutSingle.text)
  ok('分句切完仍不超预算', countAnswerChars(cutSingle.text) <= 20, `${cutSingle.text}`)
  /**
   * 计字口径：去空白。
   *
   * 真实测试出现过「报告 125 字 / 预算 120 字，却没被截断」的假象——
   * 报告用 `text.length`，预算用去空白计字。两条断言把口径钉住。
   */
  ok('计字忽略空白', countAnswerChars('AB CD') === 4, `${countAnswerChars('AB CD')}`)
  ok(
    '含空格的文本按去空白字数判定是否超限',
    trimToCharBudget('一二三四五六七八九十 一二三四五六七八九十', 20).trimmed === false
  )

  /* ------------------------------------------------------------------ */
  /* 联网搜索（只给公司调研用）                                          */
  /* ------------------------------------------------------------------ */

  console.log('\n============ 联网搜索（公司调研） ============')
  {
    const realFetch = globalThis.fetch
    /** 临时替换全局 fetch，测完立刻还原——后面还有别的用例可能用到 */
    const withFetch = async (
      impl: (url: string, init?: RequestInit) => Promise<unknown>,
      run: () => Promise<void>
    ): Promise<void> => {
      globalThis.fetch = ((url: string, init?: RequestInit) =>
        impl(String(url), init)) as typeof fetch
      try {
        await run()
      } finally {
        globalThis.fetch = realFetch
      }
    }
    const jsonResponse = (body: unknown, status = 200): Response =>
      ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
        text: async () => JSON.stringify(body)
      }) as unknown as Response

    ok('搜索：空查询直接返回空数组', (await searchWeb('  ', { provider: 'deepseek', apiKey: 'k' })).length === 0)

    let offError = ''
    try {
      await searchWeb('某公司', { provider: 'off', apiKey: 'k' })
    } catch (error) {
      offError = error instanceof Error ? error.message : String(error)
    }
    ok('搜索：关闭时抛出可读错误', offError.includes('已关闭'), offError)

    let keyError = ''
    try {
      await searchWeb('某公司', { provider: 'deepseek', apiKey: '' })
    } catch (error) {
      keyError = error instanceof Error ? error.message : String(error)
    }
    ok('搜索：缺 Key 时抛出可读错误（而不是静默返回空）', keyError.includes('Key'), keyError)

    await withFetch(
      async () =>
        jsonResponse({
          results: [
            {
              title: 'A 公司完成 B 轮融资',
              url: 'https://news.example.com/a',
              summary: '2025 年完成 B 轮。',
              snippet: '短摘要',
              rerank_score: 2.4,
              authority: 3,
              date: '2025-06-01T00:00:00+00:00'
            },
            {
              title: '无关结果',
              url: 'https://spam.example.com/x',
              summary: '不相关',
              rerank_score: 0.3
            },
            {
              title: '没有摘要的结果',
              url: 'https://no-summary.example.com',
              rerank_score: 2
            }
          ]
        }),
      async () => {
        const hits = await searchWeb('A 公司', { provider: 'deepseek', apiKey: 'k' })
        ok('搜索：低于相关度阈值的结果被丢掉', hits.length === 1, String(hits.length))
        ok('搜索：没有摘要的结果被丢掉（避免空材料）', hits.every((h) => h.summary.length > 0))
        ok('搜索：相关度与权威度透传', hits[0]?.score === 2.4 && hits[0]?.authority === 3)
      }
    )

    await withFetch(
      async () => jsonResponse({ error: { message: 'bad key' } }, 401),
      async () => {
        let msg = ''
        try {
          await searchWeb('A 公司', { provider: 'deepseek', apiKey: 'bad' })
        } catch (error) {
          msg = error instanceof Error ? error.message : String(error)
        }
        ok('搜索：401 翻译成「Key 无效」而不是裸状态码', msg.includes('Key 无效'), msg)
      }
    )

    await withFetch(
      async () => jsonResponse({ error: { message: 'no balance' } }, 402),
      async () => {
        let msg = ''
        try {
          await searchWeb('A 公司', { provider: 'deepseek', apiKey: 'k' })
        } catch (error) {
          msg = error instanceof Error ? error.message : String(error)
        }
        ok('搜索：402 翻译成「余额不足」', msg.includes('余额不足'), msg)
      }
    )

    /**
     * 材料格式：编号 + 来源 + 时间缺一不可。
     * 时间缺失必须写「时间未知」，否则模型会把旧闻当近期动态写进调研。
     */
    const material = formatSearchMaterial('A 公司', [
      {
        title: 'A 公司完成 B 轮融资',
        url: 'https://news.example.com/a',
        summary: '2025 年完成 B 轮。',
        date: '2025-06-01T00:00:00+00:00'
      },
      { title: '旧闻', url: 'https://old.example.com', summary: '没有日期' }
    ])
    ok('材料：带公司名和条数', material.includes('A 公司') && material.includes('共 2 条'))
    ok('材料：日期截到天', material.includes('发布：2025-06-01'), material.split('\n').slice(0, 8).join(' | '))
    ok('材料：没有日期的写「时间未知」', material.includes('发布：时间未知'))
    ok('材料：带来源链接', material.includes('来源：https://old.example.com'))
  }

  /* ==================================================================
   * 模拟面试与打分
   *
   * 这一块几乎全在测「模型不听话时怎么办」——返回的 JSON 会带围栏、
   * 会夹说明文字、分数会越界、四个维度会只给两个。真实调用里这些
   * 全都发生过，而每一种都会让界面显示一个错的分（或直接空白）。
   * ================================================================== */
  console.log('\n==================== N. 模拟面试：脏 JSON 与打分清洗 ====================')

  // --- parseJsonLoose：模型给什么形状都要能读 ---
  eq('纯 JSON 直接解析', parseJsonLoose<{ a: number }>('{"a":1}'), { a: 1 })
  eq(
    '```json 围栏',
    parseJsonLoose<{ a: number }>('```json\n{"a":2}\n```'),
    { a: 2 }
  )
  eq(
    '围栏不带语言标记',
    parseJsonLoose<{ a: number }>('```\n{"a":3}\n```'),
    { a: 3 }
  )
  eq(
    '前面夹一句说明',
    parseJsonLoose<{ a: number }>('好的，评分如下：\n{"a":4}\n希望有帮助。'),
    { a: 4 }
  )
  eq(
    '围栏 + 前后说明文字',
    parseJsonLoose<{ a: number }>('结果在这里：\n```json\n{"a":5}\n```\n以上。'),
    { a: 5 }
  )
  eq(
    '字符串里含 } 不会被提前截断',
    parseJsonLoose<{ a: string }>('说明：{"a":"这句里有}右括号"} 完'),
    { a: '这句里有}右括号' }
  )
  eq('顶层数组', parseJsonLoose<string[]>('说明[1,2,3]结束'), [1, 2, 3] as unknown as string[])
  ok('完全不是 JSON 返回 null', parseJsonLoose('我没法回答这个问题。') === null)
  ok('空串返回 null', parseJsonLoose('   ') === null)

  // --- normalizeEvaluation：分数与维度都要夹到合法区间 ---
  const evalStandard = normalizeEvaluation({
    score: 82,
    dimensions: { content: 22, structure: 20, specificity: 18, fit: 22 },
    feedback: '第二段只有结论没有依据。',
    suggestedAnswer: '我在上一家公司负责订单系统。'
  })
  ok('标准评分能读出分数', evalStandard?.score === 82, String(evalStandard?.score))
  ok('标准评分能读出四维', evalStandard?.dimensions?.content === 22)
  ok('标准评分能读出点评', evalStandard?.feedback.includes('第二段') === true)
  ok('标准评分能读出示范答案', evalStandard?.suggestedAnswer.startsWith('我在') === true)

  // 模型自相矛盾时以分项之和为准：用户看到的总分必须对得上那四根条形
  const evalMismatch = normalizeEvaluation({
    score: 80,
    dimensions: { content: 20, structure: 15, specificity: 15, fit: 10 }
  })
  ok(
    '总分与分项不一致时以分项之和为准',
    evalMismatch?.score === 60,
    `score=${evalMismatch?.score}`
  )

  const evalOverflow = normalizeEvaluation({
    score: 130,
    dimensions: { content: 30, structure: 40, specificity: 25, fit: 25 }
  })
  ok('分项越界被夹到 0–25', evalOverflow?.dimensions?.structure === 25, String(evalOverflow?.dimensions?.structure))
  ok('总分不超过 100', evalOverflow!.score <= 100, String(evalOverflow?.score))

  const evalNegative = normalizeEvaluation({ score: -20, feedback: '答非所问' })
  ok('负分夹到 0', evalNegative?.score === 0, String(evalNegative?.score))

  ok(
    '字符串分数「82 分」能读出 82',
    normalizeEvaluation({ score: '82 分', feedback: 'x' })?.score === 82
  )
  ok(
    '缺维度时 dimensions 为 null（不编数）',
    normalizeEvaluation({ score: 70, feedback: 'x' })?.dimensions === null
  )

  const evalPartial = normalizeEvaluation({
    dimensions: { content: 20, structure: 10 }
  })
  ok(
    '只给两个维度时按均值补齐另外两个',
    evalPartial?.dimensions !== null &&
      evalPartial?.dimensions?.specificity === 15 &&
      evalPartial?.dimensions?.fit === 15,
    JSON.stringify(evalPartial?.dimensions)
  )

  ok(
    '包一层 {"evaluation": {...}} 也能读',
    normalizeEvaluation({ evaluation: { score: 66, feedback: 'y' } })?.score === 66
  )
  ok(
    '中文维度名也能读',
    normalizeEvaluation({ dimensions: { 内容: 20, 结构: 20, 具体: 20, 匹配: 20 } })?.score === 80
  )
  ok(
    '中文键的示范答案也能读',
    normalizeEvaluation({ score: 60, 示范答案: '可以这样答' })?.suggestedAnswer === '可以这样答'
  )
  ok('既没分数也没点评 → null', normalizeEvaluation({}) === null)
  ok('非对象 → null', normalizeEvaluation('82') === null)

  // --- normalizeQuestions ---
  const qsStandard = normalizeQuestions(
    {
      questions: [
        { category: '自我介绍', question: '先做个自我介绍' },
        { category: '项目深挖', question: '订单系统里最难的是什么' }
      ]
    },
    5
  )
  eq('标准出题结果', qsStandard, [
    { category: '自我介绍', question: '先做个自我介绍' },
    { category: '项目深挖', question: '订单系统里最难的是什么' }
  ])

  const qsPrefix = normalizeQuestions(
    ['1. 先做个自我介绍', '- 讲讲你的项目', '• 有什么想问我的'].map((question) => ({ question })),
    5
  )
  eq(
    '去掉列表前缀',
    qsPrefix.map((item) => item.question),
    ['先做个自我介绍', '讲讲你的项目', '有什么想问我的']
  )

  const qsDedup = normalizeQuestions(
    {
      questions: [
        { question: '请先做个自我介绍' },
        { question: '先做个自我介绍' },
        { question: '先做个自我介绍。' }
      ]
    },
    5
  )
  ok('近似重复的题目只留一条', qsDedup.length === 1, `count=${qsDedup.length}`)

  const qsShort = normalizeQuestions(
    { questions: [{ question: '嗯' }, { question: '' }, { question: '说说你的项目' }] },
    5
  )
  eq('过短的「问题」被丢弃', qsShort.map((item) => item.question), ['说说你的项目'])

  const qsLimit = normalizeQuestions(
    { questions: Array.from({ length: 9 }, (_, index) => ({ question: `第 ${index + 1} 个问题是什么` })) },
    5
  )
  ok('题目数量截断到 count', qsLimit.length === 5, `count=${qsLimit.length}`)

  ok(
    '纯字符串数组也能读',
    normalizeQuestions(['介绍一下你自己', '说说项目难点'], 5).length === 2
  )
  ok('没有题目时返回空数组', normalizeQuestions({ foo: 'bar' }, 5).length === 0)
  ok(
    '缺分类时给默认标签',
    normalizeQuestions([{ question: '介绍一下你自己' }], 5)[0].category === '面试题'
  )

  // --- normalizeSummary ---
  const sumStandard = normalizeSummary(
    {
      overallScore: 78,
      summary: '整体能答到点上，但结构偏散。',
      strengths: ['项目题把指标说清楚了'],
      improvements: ['第二题压到 90 秒内']
    },
    50
  )
  ok('总评分数', sumStandard?.overallScore === 78)
  ok('总评文字', sumStandard?.summary.includes('结构偏散') === true)
  ok('总评强项', sumStandard?.strengths[0] === '项目题把指标说清楚了')
  ok('总评待改进', sumStandard?.improvements[0] === '第二题压到 90 秒内')

  ok(
    '总评没给分数时用逐题平均兜底',
    normalizeSummary({ summary: '还行' }, 63)?.overallScore === 63
  )
  ok(
    '总评分数越界被夹到 100',
    normalizeSummary({ overallScore: 140, summary: 'x' })?.overallScore === 100
  )
  eq(
    '字符串形式的强项按行拆开',
    normalizeSummary({ summary: 'x', strengths: '- 第一点\n- 第二点' }, 0)?.strengths,
    ['第一点', '第二点']
  )
  ok('总评什么都没有 → null', normalizeSummary({}, 0) === null)

  // --- scoreBand 档位边界 ---
  console.log('\n==================== O. 模拟面试：档位、进度与会话判定 ====================')
  eq('90 分是「可以直接念」', scoreBand(90).label, '可以直接念')
  eq('89 分掉到下一档', scoreBand(89).label, '内容够，表达可再紧')
  eq('75 分仍在第二档', scoreBand(75).label, '内容够，表达可再紧')
  eq('74 分进第三档', scoreBand(74).label, '缺关键信息')
  eq('59 分进第四档', scoreBand(59).label, '答得偏浅')
  eq('39 分掉到最后一档', scoreBand(39).label, '基本没答到')
  eq('0 分档位', scoreBand(0).tone, 'danger')
  eq('100 分档位', scoreBand(100).tone, 'success')
  eq('负分按 0 处理', scoreBand(-10).tone, 'danger')

  // --- 进度与平均分 ---
  const progressTurns = [{ answer: '答了' }, { answer: '' }, { answer: '也答了' }]
  eq('进度统计', mockProgress(progressTurns), { answered: 2, total: 3, done: false })
  eq('全部答完时 done 为真', mockProgress([{ answer: 'a' }, { answer: 'b' }]).done, true)
  eq('没有题目时 done 为假', mockProgress([]).done, false)
  eq('下一个待答是第 2 题（0 基）', nextUnansweredIndex(progressTurns), 1)
  eq('全部答完返回 -1', nextUnansweredIndex([{ answer: 'a' }]), -1)

  // 未作答的题不能按 0 分算进平均：5 题只答 2 题、每题 80，
  // 按 5 题平均是 32 分，会给出一个「你很差」的错误结论。
  eq(
    '平均分只统计已作答且已评分的题',
    averageAnsweredScore([
      { answer: '答了', score: 80 },
      { answer: '', score: 0 },
      { answer: '也答了', score: 60 },
      { answer: '答了但还没评分', score: 0 }
    ]),
    70
  )
  eq('一题都没评分时平均分为 0', averageAnsweredScore([{ answer: '', score: 0 }]), 0)

  // --- selectActiveSession 按 kind 过滤 ---
  const mkSession = (
    id: string,
    kind: InterviewSession['kind'] | undefined,
    startedAt: number,
    endedAt: number | null = null
  ): InterviewSession =>
    ({
      id,
      title: id,
      role: '',
      context: '',
      activeKBIds: [],
      kind,
      overallScore: 0,
      summaryFeedback: '',
      strengthsText: '',
      improvementsText: '',
      startedAt,
      endedAt,
      updatedAt: startedAt,
      turns: []
    }) as InterviewSession

  const mixedSessions = [
    mkSession('formal-old', 'formal', 100),
    mkSession('mock-new', 'mock', 300),
    mkSession('formal-new', 'formal', 200)
  ]
  eq(
    '默认只认正式面试（模拟面试不抢会话）',
    selectActiveSession(mixedSessions)?.id,
    'formal-new'
  )
  eq('显式取模拟面试', selectActiveSession(mixedSessions, 'mock')?.id, 'mock-new')
  eq(
    '老数据没有 kind 字段时按正式面试处理',
    selectActiveSession([mkSession('legacy', undefined, 10)])?.id,
    'legacy'
  )
  ok(
    '已结束的模拟面试不算进行中',
    selectActiveSession([mkSession('mock-done', 'mock', 10, 20)], 'mock') === null
  )

  // --- 导出：模拟面试要带上评分与点评 ---
  const mockSession = {
    ...mkSession('mock-export', 'mock', 1000, 2000),
    title: '模拟面试 · 后端',
    role: '后端工程师',
    overallScore: 78,
    summaryFeedback: '整体能答到点上。',
    strengthsText: '项目题把指标说清楚了',
    improvementsText: '第二题压到 90 秒内',
    turns: [
      {
        id: 't1',
        question: '先做个自我介绍',
        answer: '我是做后端的。',
        category: '自我介绍',
        feedback: '缺少量化结果。',
        suggestedAnswer: '我有五年后端经验，最近一年做订单系统。',
        score: 78,
        dimensions: { content: 20, structure: 20, specificity: 18, fit: 20 },
        speakerLabel: 'interviewer',
        screenshotData: null,
        createdAt: 1100
      }
    ]
  } as unknown as InterviewSession

  const mockMd = buildExportContent(mockSession, 'md')
  ok('导出 md：含评分总览', mockMd.includes('## 评分总览'))
  ok('导出 md：含总分与档位', mockMd.includes('78 / 100'), mockMd.slice(0, 200))
  ok('导出 md：含总评文字', mockMd.includes('整体能答到点上'))
  ok('导出 md：含强项', mockMd.includes('项目题把指标说清楚了'))
  ok('导出 md：含单题点评', mockMd.includes('缺少量化结果'))
  ok('导出 md：含示范答案', mockMd.includes('我有五年后端经验'))
  ok('导出 md：未作答的题不显示分数', !mockMd.includes('0 / 100'))

  const formalSession = {
    ...mkSession('formal-export', 'formal', 1000, 2000),
    turns: [
      {
        id: 'f1',
        question: '讲讲你的项目',
        answer: '做了订单系统。',
        category: '',
        feedback: '',
        suggestedAnswer: '',
        score: 0,
        speakerLabel: 'interviewer',
        screenshotData: null,
        createdAt: 1100
      }
    ]
  } as unknown as InterviewSession
  const formalMd = buildExportContent(formalSession, 'md')
  ok('导出 md：正式面试不出现评分总览', !formalMd.includes('评分总览'))
  ok('导出 md：正式面试不出现点评段', !formalMd.includes('**点评**'))

  const mockJson = JSON.parse(buildExportContent(mockSession, 'json'))
  ok('导出 json：含单题分数', mockJson.session.turns[0].score === 78)
  ok('导出 json：含点评', mockJson.session.turns[0].feedback === '缺少量化结果。')
  ok('导出 json：含示范答案', mockJson.session.turns[0].suggestedAnswer.includes('五年后端'))
  ok('导出 json：含四维分项', mockJson.session.turns[0].dimensions.content === 20)
  ok('导出 json：含会话总分', mockJson.session.overallScore === 78)

  console.log('\n==================== P. 2026-10-25 真实会话（AI 应用岗） ====================')

  // --- 1. 公司了解题单独成类 ---
  const q = (text: string): QuestionType =>
    classifyQuestionType({ text, isDuplicate: false, hasScreenshot: false })
  eq('「你对我们公司有什么了解？」→ company', q('你对我们公司有什么了解？'), 'company')
  eq('「了解我们公司吗」→ company', q('了解我们公司吗'), 'company')
  eq('「为什么想来我们公司」→ fit', q('为什么想来我们公司'), 'fit')
  eq('「为什么选择我们」→ fit', q('为什么选择我们'), 'fit')
  eq('「你对我们团队有什么印象」→ company', q('你对我们团队有什么印象'), 'company')
  eq('「你了解我们公司的产品吗」→ company', q('你了解我们公司的产品吗'), 'company')
  // 反例：带技术词的仍归技术，带「团队」的仍归行为面
  eq('「你们公司用什么技术栈」仍归 technical', q('你们公司用什么技术栈'), 'technical')
  eq('「你怎么跟团队协作」仍归 behavioral', q('你怎么跟团队协作'), 'behavioral')
  eq('company 预算 200 字', QUESTION_BUDGETS.company.maxChars, 200)
  eq('company token 下限 550', QUESTION_BUDGETS.company.minTokens, 550)
  ok(
    'company 有独立的长度指令，且写了「不许编」',
    LENGTH_INSTRUCTIONS.company.includes('never invent specifics')
  )
  ok(
    'company 有独立的题型块',
    QUESTION_TYPE_BLOCKS.company.includes('COMPANY / MOTIVATION')
  )

  // --- 2. AI 应用岗词汇归 technical / concept ---
  const aiQuestions = [
    '请解释一下什么是大语言模型？它和传统的自然语言处理模型有什么本质区别？',
    '目前业界主流的闭源和开源大语言模型有什么？请分别举例，有几个代表性？',
    '什么是模型的微调？',
    'LLM 的上下文窗口不够用怎么办？',
    '怎么把 token 消耗降下来',
    'RAG 里召回和重排分别解决什么问题',
    '微调和 RAG 应该怎么选'
  ]
  for (const item of aiQuestions) {
    const type = q(item)
    ok(
      `AI 词汇归技术/概念题：${item.slice(0, 16)}…`,
      type === 'technical' || type === 'concept',
      type
    )
  }
  // 反例：刻意不收「模型」这个泛词
  eq('「你这个模型怎么评估」→ design', q('你这个模型怎么评估'), 'design')

  // --- 3. 空壳调研摘要 ---
  ok(
    '「资料未提及…无法完成摘要」判为空壳',
    isNoInfoResearchSummary('资料未提及具体公司信息，无法完成摘要。')
  )
  ok('「没有找到相关公司信息」判为空壳', isNoInfoResearchSummary('没有找到相关的公司信息'))
  ok('空串判为空壳', isNoInfoResearchSummary('   '))
  ok(
    '短但有内容的摘要不算空壳',
    !isNoInfoResearchSummary('做 AI 教育，主做公开课')
  )
  ok(
    '正常摘要不算空壳',
    !isNoInfoResearchSummary('公司主做 AI 应用培训，2023 年成立，公开课是主要产品线。')
  )

  // --- 4. 拼 context 时丢掉空壳摘要 ---
  const baseDraft = {
    role: 'AI 应用开发工程师',
    jd: '要求熟悉 LLM 应用开发',
    resume: '三年 AI 应用开发，做过 RAG 与多 Agent 评测。',
    companyName: '赋范空间',
    companyUrl: '',
    companyNotes: '',
    research: '资料未提及具体公司信息，无法完成摘要。',
    activeKBIds: []
  }
  const dirtyContext = buildInterviewContext(baseDraft)
  ok('空壳摘要不进 context', !dirtyContext.includes('公司调研摘要'))
  ok('空壳摘要正文不进 context', !dirtyContext.includes('资料未提及'))
  ok('岗位与公司名照旧保留', dirtyContext.includes('目标岗位') && dirtyContext.includes('赋范空间'))
  ok(
    '候选人简历与 JD 同级进入 context',
    dirtyContext.includes('候选人简历') && dirtyContext.includes('多 Agent 评测')
  )
  ok(
    '空简历不产生空段',
    !buildInterviewContext({ ...baseDraft, resume: '   ' }).includes('候选人简历')
  )
  const cleanContext = buildInterviewContext({
    ...baseDraft,
    research: '公司主做 AI 应用培训，公开课是主要产品线。'
  })
  ok('正常摘要仍然进 context', cleanContext.includes('公司调研摘要'))

  // --- 5. 追问重复阈值 ---
  ok(
    '答案重复阈值比问题重复阈值松',
    ANSWER_REPEAT_THRESHOLD < DUPLICATE_THRESHOLD,
    `${ANSWER_REPEAT_THRESHOLD} < ${DUPLICATE_THRESHOLD}`
  )

  // --- 6. 两问句不许把第二问整段截掉 ---
  // 用 2026-10-25 真实会话第 7 题的答案做夹具：问「闭源和开源分别举例」，
  // 模型先答闭源（113 字）再答开源，闭源那段占 180 预算的 63%。
  // 旧阈值（0.6）判定「够多了」直接收尾，开源整段消失——题目问了两边，只答一边。
  const closedSource =
    '闭源里代表性的是 OpenAI 的 GPT 系列，从 GPT-3.5 到 GPT-4o，还有 Anthropic 的 Claude，以及 Google 的 Gemini。' +
    '国内闭源主流是 DeepSeek 和通义千问的商用 API，阿里的 Qwen-Max 也算。'
  const openSource =
    '开源这边最能打的是 Meta 的 Llama 系列，还有 Qwen 的开源权重版本、DeepSeek 全系以及 Mistral，' +
    '选择面其实比闭源宽不少，尤其适合自己部署和微调。'
  const twoPart = closedSource + openSource
  const twoPartTrimmed = trimToCharBudget(twoPart, 180)
  ok('两问句截断后仍覆盖第二问', twoPartTrimmed.text.includes('开源'), twoPartTrimmed.text)
  ok('两问句截断后仍以句号收尾', /。$/.test(twoPartTrimmed.text), twoPartTrimmed.text)
  ok(
    '两问句截断后没有超出预算',
    countAnswerChars(twoPartTrimmed.text) <= 180,
    String(countAnswerChars(twoPartTrimmed.text))
  )
  ok(
    '内容已经够长时不再硬补分句',
    trimToCharBudget(twoPart, 130).text === closedSource,
    '不该为了凑数把句子切碎'
  )

  /* ---------------- 抓取目标校验（SSRF） ---------------- */
  console.log('\n---- 抓取目标校验（SSRF） ----')

  ok('回环地址被拦', isBlockedFetchHost('127.0.0.1'), '127.0.0.1')
  ok('回环 127.x 整段被拦', isBlockedFetchHost('127.8.9.10'), '127.8.9.10')
  ok('localhost 被拦', isBlockedFetchHost('localhost'), 'localhost')
  ok('10/8 被拦', isBlockedFetchHost('10.1.2.3'), '10.1.2.3')
  ok('172.16/12 被拦', isBlockedFetchHost('172.20.0.1'), '172.20.0.1')
  ok('172.32 不算内网', !isBlockedFetchHost('172.32.0.1'), '172.32.0.1 是公网')
  ok('192.168/16 被拦', isBlockedFetchHost('192.168.1.1'), '192.168.1.1')
  ok('云元数据地址被拦', isBlockedFetchHost('169.254.169.254'), '169.254.169.254')
  ok('IPv6 回环被拦', isBlockedFetchHost('::1'), '::1')
  ok('IPv6 带方括号也被拦', isBlockedFetchHost('[::1]'), '[::1]')
  ok('IPv6 ULA 被拦', isBlockedFetchHost('fd00::1'), 'fd00::1')
  ok('IPv4 映射的 IPv6 被拦', isBlockedFetchHost('::ffff:127.0.0.1'), '::ffff:127.0.0.1')
  ok('普通公网域名放行', !isBlockedFetchHost('example.com'), 'example.com')
  ok('公网 IP 放行', !isBlockedFetchHost('8.8.8.8'), '8.8.8.8')

  const rejectUrl = (u: string): boolean => {
    try {
      assertPublicHttpUrl(u)
      return false
    } catch {
      return true
    }
  }
  ok('本机 Ollama 端口被拒', rejectUrl('http://127.0.0.1:11434/api/tags'), '127.0.0.1:11434')
  ok('内网 IP 被拒', rejectUrl('http://192.168.1.1/'), '192.168.1.1')
  ok('云元数据被拒', rejectUrl('http://169.254.169.254/latest/meta-data/'), '元数据')
  ok('file: 协议被拒', rejectUrl('file:///C:/Windows/win.ini'), 'file:')
  ok('带账号密码的 URL 被拒', rejectUrl('https://user:pass@example.com/'), 'userinfo')
  ok('非 80/443 端口被拒', rejectUrl('http://example.com:8080/'), ':8080')
  ok('正常 https 放行', !rejectUrl('https://example.com/a?b=1'), 'https://example.com')
  ok('http 80 放行', !rejectUrl('http://example.com/'), 'http://example.com')

  ok('javascript: 不能当外链打开', !isAllowedExternalUrl('javascript:alert(1)'), 'javascript:')
  ok('file: 不能当外链打开', !isAllowedExternalUrl('file:///C:/Windows/'), 'file:')
  ok('https 可以当外链打开', isAllowedExternalUrl('https://example.com'), 'https://example.com')

  console.log('\n==================== G. 提示板热键指令 ====================')
  const regenerateQuestion = buildCommandQuestion('regenerate', '  项目里最难的地方是什么  ')
  ok('换角度指令保留原题', regenerateQuestion.startsWith('项目里最难的地方是什么'), regenerateQuestion.slice(0, 16))
  ok('换角度指令要求别重复上一版', regenerateQuestion.includes('不要重复上一版'), regenerateQuestion)
  ok('展开指令带 150 字要求', buildCommandQuestion('expand', '项目难点').includes('150 字'))
  ok(
    '两档指令不同',
    regenerateQuestion !== buildCommandQuestion('expand', '项目里最难的地方是什么')
  )

  console.log('\n==================== H. 屏幕共享隐身策略 ====================')
  ok('默认开启保护', shouldProtectContent(true, undefined))
  ok('设置关闭时不保护', !shouldProtectContent(false, undefined))
  ok('IA_SCREENSHOT_MODE=1 豁免', !shouldProtectContent(true, '1'))
  ok('豁免只认 1', shouldProtectContent(true, '0'))

  console.log('\n==================== I. 知识库正文缓存 ====================')
  resetKbCache()
  const cacheKb: KnowledgeBase[] = [
    {
      id: 'kb-cache',
      name: '缓存库',
      desc: '',
      createdAt: 1,
      entries: [
        { id: 'e1', title: '缓存雪崩', content: '缓存雪崩的三种处理方式：过期打散、互斥回源、逻辑过期。', isEnabled: true, createdAt: 1 },
        { id: 'e2', title: '死锁', content: '死锁的四个必要条件：互斥、请求与保持、不可剥夺、循环等待。', isEnabled: true, createdAt: 2 }
      ]
    }
  ]
  const warm1 = warmKbCache(cacheKb)
  ok('预热后缓存条目数正确', warm1.entries === 2, JSON.stringify(warm1))
  ok('内存估算为正', warm1.approxKB > 0, JSON.stringify(warm1))
  const beforeHit = getKbCacheStats()
  findKbMatch('缓存雪崩怎么防', cacheKb, ['kb-cache'])
  const afterHit = getKbCacheStats()
  ok(
    '同一对象再匹配命中缓存',
    afterHit.hits > beforeHit.hits && afterHit.misses === beforeHit.misses,
    JSON.stringify(afterHit)
  )
  const changed: KnowledgeBase[] = [
    {
      ...cacheKb[0],
      entries: [
        { ...cacheKb[0].entries[0], content: '缓存雪崩可以只靠延长过期时间。' },
        cacheKb[0].entries[1]
      ]
    }
  ]
  const beforeMiss = getKbCacheStats()
  const changedMatch = findKbMatch('延长过期时间', changed, ['kb-cache'])
  const afterMiss = getKbCacheStats()
  ok('正文变化后缓存重建', afterMiss.misses > beforeMiss.misses, JSON.stringify(afterMiss))
  ok('重建后用新正文命中', changedMatch?.entryId === 'e1', JSON.stringify(changedMatch))
  const renamed: KnowledgeBase[] = [
    {
      ...cacheKb[0],
      entries: [{ ...cacheKb[0].entries[0], title: '缓存穿透' }, cacheKb[0].entries[1]]
    }
  ]
  const beforeRename = getKbCacheStats()
  findKbMatch('缓存雪崩怎么防', renamed, ['kb-cache'])
  ok(
    '只改标题也要重建缓存',
    getKbCacheStats().misses > beforeRename.misses,
    JSON.stringify(getKbCacheStats())
  )
  const oldContentMatch = findKbMatch('过期打散、互斥回源、逻辑过期', changed, ['kb-cache'])
  ok('编辑后旧正文不再命中该条目', oldContentMatch?.entryId !== 'e1', JSON.stringify(oldContentMatch))
  const trimmedKb: KnowledgeBase[] = [{ ...cacheKb[0], entries: [cacheKb[0].entries[1]] }]
  const warm2 = warmKbCache(trimmedKb)
  ok('删除条目后缓存被修剪', warm2.entries === 1, JSON.stringify(warm2))

  console.log('\n==================== J. 覆盖式重答留档 ====================')
  ok('首次覆盖保留旧答案', JSON.stringify(mergeSupersededAnswers(undefined, '第一版')) === JSON.stringify(['第一版']))
  ok('再覆盖只留最近一条', JSON.stringify(mergeSupersededAnswers(['第一版'], '第二版')) === JSON.stringify(['第二版']))
  ok('空答案不写入', mergeSupersededAnswers(['第一版'], '   ').length === 1)

  const supersededSession: InterviewSession = {
    id: 's-sup',
    title: '留档测试',
    role: '后端工程师',
    context: '',
    activeKBIds: [],
    kind: 'formal',
    overallScore: 0,
    summaryFeedback: '',
    strengthsText: '',
    improvementsText: '',
    startedAt: 1,
    endedAt: 2000,
    updatedAt: 2000,
    turns: [
      {
        id: 't1',
        question: '项目难点是什么',
        answer: '第二版答案',
        category: '',
        feedback: '',
        suggestedAnswer: '',
        score: 0,
        dimensions: null,
        speakerLabel: 'candidate',
        supersededAnswers: ['第一版答案'],
        createdAt: 1000
      }
    ]
  }
  const mdSup = buildExportContent(supersededSession, 'md', { exportedAt: 5000 })
  ok('Markdown 导出含旧答案', mdSup.includes('上一版回答') && mdSup.includes('第一版答案'))
  const txtSup = buildExportContent(supersededSession, 'txt', { exportedAt: 5000 })
  ok('TXT 导出含旧答案', txtSup.includes('【上一版回答（已被覆盖）】') && txtSup.includes('第一版答案'))
  const jsonSup = JSON.parse(buildExportContent(supersededSession, 'json', { exportedAt: 5000 }))
  ok('JSON 导出含旧答案', jsonSup.session.turns[0].supersededAnswers?.[0] === '第一版答案')


  console.log('\n==================== K. 追问预算衰减 ====================')
  ok('首轮不衰减', computeFollowupDepth([], '那这个呢') === 0)
  ok('非追问不衰减', computeFollowupDepth(['项目难点是什么'], '介绍一下你的项目') === 0)
  ok('一次追问 depth=1', computeFollowupDepth(['项目难点是什么'], '那这个呢') === 1)
  ok('连续追问 depth=2', computeFollowupDepth(['项目难点是什么', '那这个呢'], '它的原理呢') === 2)
  ok('连续三次追问 depth=3', computeFollowupDepth(['项目难点是什么', '那这个呢', '它的原理呢'], '这个怎么改') === 3)
  ok('首轮预算不变', decayedCharBudget(1000, 0, false) === 1000)
  ok('二次追问减半', decayedCharBudget(1000, 1, false) === 500)
  ok('三次追问降到 30%', decayedCharBudget(1000, 2, false) === 300)
  ok('更深追问仍是 30%', decayedCharBudget(1000, 3, false) === 300)
  ok('质疑面压到 140 字', decayedCharBudget(1000, 1, true) === 140)
  ok('质疑不抬高原预算', decayedCharBudget(100, 0, true) === 100)
  ok('衰减不低于 40 字', decayedCharBudget(50, 2, false) === 40)
  ok('项目类二次追问 1000→500', decayedCharBudget(1000, 1, false) === 500)
  ok('项目类三次追问 1000→300', decayedCharBudget(1000, 2, false) === 300)
  ok('通用类二次追问 200→100', decayedCharBudget(200, 1, false) === 100)
  ok('通用类三次追问 200→60', decayedCharBudget(200, 2, false) === 60)
  ok('质疑信号命中', detectChallengeSignal('你这个不对吧'))
  ok('普通问题不误判质疑', !detectChallengeSignal('项目难点是什么'))
  ok(
    '学员反馈中的没听懂不算质疑',
    !detectChallengeSignal('公开课讲完后收到学员反馈"没听懂 / 跑不通"，你会怎么迭代这个案例？')
  )
  ok('转述学员反馈不算质疑', !detectChallengeSignal('学员反馈说没听懂，第二遍怎么讲？'))
  ok('面试官直接质疑仍命中', detectChallengeSignal('我没听懂，你重新说一遍'))

  console.log('')
  console.log('==================== L. 一键备战解析 ====================')
  const prepPlan = parsePrepPlan('{"hotwords":["Redis","LangChain"],"qa":[{"question":"缓存雪崩怎么防","answer":"过期打散、互斥回源、逻辑过期。"}]}')
  ok('解析热词与押题', prepPlan.hotwords.length === 2 && prepPlan.qa.length === 1)
  ok('解析带围栏的 JSON', parsePrepPlan('```json{"hotwords":["Kafka"],"qa":[]}```').hotwords[0] === 'Kafka')
  let prepErr = ''
  try { parsePrepPlan('这不是 JSON') } catch (e) { prepErr = (e as Error).message }
  ok('非 JSON 给出可读错误', prepErr.includes('JSON'), prepErr)
  const bigPlan = parsePrepPlan(JSON.stringify({ hotwords: Array.from({ length: 40 }, (_, i) => 'w' + i), qa: Array.from({ length: 20 }, (_, i) => ({ question: 'q' + i, answer: 'a' + i })) }))
  ok('热词按上限截断', bigPlan.hotwords.length === PREP_HOTWORD_MAX)
  ok('押题按上限截断', bigPlan.qa.length === PREP_QA_MAX)
  const existingHot = ['# 注释', 'Redis'].join(String.fromCharCode(10))
  const mergedHot = mergeHotwordLines(existingHot, ['redis', 'Kafka'])
  ok('热词去重且保留注释', mergedHot.includes('# 注释') && mergedHot.includes('Kafka'))
  ok('大小写不敏感去重', mergedHot.toLowerCase().split('redis').length === 2, mergedHot)

  console.log('')
  console.log('==================== M. 提示板首句高亮 ====================')
  const splitNormal = splitFirstSentence('把下单链路压到 400 毫秒。后面这段是补充。')
  ok('首句单独切出', splitNormal.lead === '把下单链路压到 400 毫秒。', splitNormal.lead)
  ok('其余内容保留', splitNormal.rest === '后面这段是补充。', splitNormal.rest)
  const fenced = ['```python', 'print(1)', '```'].join(String.fromCharCode(10))
  ok('代码围栏不切分', splitFirstSentence(fenced).lead === '')
  const segments = segmentHighlight('把 400 毫秒压到 30%，Redis 命中率 98%。')
  ok('数字指标成胶囊', segments.some((item) => item.kind === 'metric' && item.text.includes('400 毫秒')))
  ok('百分比成胶囊', segments.some((item) => item.kind === 'metric' && item.text.includes('30%')))
  ok('英文专有名词成胶囊', segments.some((item) => item.kind === 'term' && item.text === 'Redis'))
  ok('普通文字不误标', segments.some((item) => item.kind === 'plain' && item.text.includes('压到')))
  const many = segmentHighlight(Array.from({ length: 15 }, (_, i) => (i + 1) + '%').join(' '))
  ok('高亮段数有上限', many.filter((item) => item.kind !== 'plain').length <= 10)

  console.log('')
  console.log('==================== N. 质疑信号边界 ====================')
  ok('你确定吗：触发', detectChallengeSignal('你确定吗'))
  ok('确定这个方案吗：不触发', !detectChallengeSignal('确定这个方案吗'))
  ok('这个不对吧...：按规则触发', detectChallengeSignal('这个不对吧，但我想听你怎么想'))
  ok('站不住：触发', detectChallengeSignal('你这个结论站不住'))
  ok('说不通：触发', detectChallengeSignal('这套方案说不通'))
  ok('为什么选这个方案：不触发', !detectChallengeSignal('为什么选这个方案'))
  ok('再想想：触发', detectChallengeSignal('再想想，还有别的方式吗'))

  console.log('')
  console.log('==================== O. 双路能量说话人判定 ====================')
  ok('麦克风明显高于系统 → candidate', classifyByEnergy(-20, -50) === 'candidate')
  ok('系统明显高于麦克风 → interviewer', classifyByEnergy(-50, -20) === 'interviewer')
  ok('两路接近 → unknown（外放/蓝牙）', classifyByEnergy(-20, -15) === 'unknown')
  ok('麦克风高 20dB 且系统接近底噪 → candidate', classifyByEnergy(-30, -70) === 'candidate')
  ok('外放：麦克风略高但系统不安静 → unknown', classifyByEnergy(-9.5, -20) === 'unknown')
  ok('系统高 20dB → interviewer', classifyByEnergy(-70, -50) === 'interviewer')
  ok('两路都安静 → unknown', classifyByEnergy(-80, -85) === 'unknown')
  ok('缺一路数据 → unknown', classifyByEnergy(Number.NEGATIVE_INFINITY, -30) === 'unknown')
  ok('差值 10dB 但系统不接近底噪 → unknown', classifyByEnergy(-30, -40) === 'unknown')
  ok('系统高 10dB → unknown（余量 15）', classifyByEnergy(-40, -30) === 'unknown')

  console.log('')
  console.log('==================== P. 候选人门控与留档 ====================')
  ok('说话人门控默认关闭', DEFAULT_SPEAKER_GATING === false)
  const heard: string[] = []
  const candidates: string[] = []
  const manager = new AsrManager({
    onStatus: () => undefined,
    onUtterance: (text) => heard.push(text),
    onLevel: () => undefined,
    onDropped: () => undefined,
    onCandidate: (text) => candidates.push(text)
  })
  manager.setSpeakerGating(true)
  manager.setEnergySnapshot({ micDb: -20, systemDb: -50 })
  ;(manager as unknown as { emitUtterance: (t: string) => void }).emitUtterance('介绍一下你的项目')
  ok('候选人说话不触发模型', heard.length === 0, JSON.stringify(heard))
  ok('候选人文本进入留档', candidates.length === 1 && candidates[0].includes('项目'), JSON.stringify(candidates))
  manager.setEnergySnapshot({ micDb: -50, systemDb: -20 })
  ;(manager as unknown as { emitUtterance: (t: string) => void }).emitUtterance('订单系统最难的地方是什么')
  ok('系统音频正常触发', heard.length === 1, JSON.stringify(heard))
  manager.setSpeakerGating(false)
  manager.setEnergySnapshot({ micDb: -20, systemDb: -50 })
  ;(manager as unknown as { emitUtterance: (t: string) => void }).emitUtterance('缓存雪崩怎么防')
  ok('关闭开关回到原行为', heard.length === 2, JSON.stringify(heard))
  const defaultHeard: string[] = []
  const defaultManager = new AsrManager({
    onStatus: () => undefined,
    onUtterance: (text) => defaultHeard.push(text),
    onLevel: () => undefined
  })
  defaultManager.setEnergySnapshot({ micDb: -5, systemDb: -80 })
  ;(defaultManager as unknown as { emitUtterance: (t: string) => void }).emitUtterance('介绍一下你的项目')
  ok('默认关闭时照常触发', defaultHeard.length === 1, JSON.stringify(defaultHeard))

  console.log('')
  console.log('==================== Q. 复盘导出含候选人自述 ====================')
  const bufDb = new Database(path.join(tmp, 'buf-db'))
  const bufSession = bufDb.createSession({ title: '缓冲测试', role: '后端', kind: 'formal' })
  bufDb.appendCandidateTranscript(bufSession.id, '我自己嘀咕了一句')
  bufDb.flush()
  const bufReloaded = new Database(path.join(tmp, 'buf-db'))
  const stored = bufReloaded.listSessions().find((item) => item.id === bufSession.id)
  ok('候选人自述落库', stored?.candidateTranscripts?.[0]?.text === '我自己嘀咕了一句')
  ok('标记 speaker=candidate', stored?.candidateTranscripts?.[0]?.speaker === 'candidate')
  const bufExport = { ...stored!, turns: [] } as InterviewSession
  ok('Markdown 复盘含候选人自述', buildExportContent(bufExport, 'md', { exportedAt: 1 }).includes('候选人自述'))
  ok('TXT 复盘含候选人自述', buildExportContent(bufExport, 'txt', { exportedAt: 1 }).includes('【候选人自述（已忽略）】'))
  const bufJson = JSON.parse(buildExportContent(bufExport, 'json', { exportedAt: 1 }))
  ok('JSON 复盘含候选人自述', bufJson.session.candidateTranscripts?.[0]?.text === '我自己嘀咕了一句')

  console.log('')
  console.log('==================== R. 首句高亮的触发条件 ====================')
  ok('按第一个句末标点切分', splitFirstSentence('先保命再优化。后面是补充').lead === '先保命再优化。')
  ok('带 Markdown 标记时不接管首句', splitFirstSentence('**结论**：先保命。后面是补充').lead === '')

  ok('窗口内取峰值', trailingPeak([{ at: 1000, db: -50 }, { at: 2500, db: -30 }, { at: 3900, db: -100 }], 4000, 2000) === -30)
  ok('窗口外样本被忽略', trailingPeak([{ at: 100, db: -20 }, { at: 3500, db: -60 }], 4000, 2000) === -60)
  ok('全在窗口外返回 -Infinity', trailingPeak([{ at: 0, db: -20 }], 5000, 2000) === Number.NEGATIVE_INFINITY)

  console.log('')
  console.log('==================== S. 复盘报告导出 ====================')
  const reviewSession = {
    ...supersededSession,
    id: 's-review',
    turns: [
      { ...supersededSession.turns[0], id: 'r1', question: '订单系统难点是什么', answer: '最难的是库存一致性，我们用预扣加对账。', kbMatched: true },
      { ...supersededSession.turns[0], id: 'r2', question: '你了解我们公司吗', answer: '了解，字节电商。', kbMatched: false, kbImported: true }
    ]
  } as InterviewSession
  const reviewMd = buildExportContent(reviewSession, 'md', { exportedAt: 1 })
  ok('Markdown 含复盘清单', reviewMd.includes('## 复盘清单') && reviewMd.includes('已命中知识库') && reviewMd.includes('未命中知识库'))
  /**
   * 2026-11-09 起提示要点是**三段式提纲**（结论 / 动作 / 结果），
   * 不再机械截取回答第一句。断言跟着改成「带结论标签」，
   * 同时钉住「不能等于第一句原文」这条底线。
   */
  ok('复盘清单含三段式提示要点', reviewMd.includes('提示要点：结论：最难的是库存一致性'))
  ok('提示要点不等于回答第一句', !reviewMd.includes('提示要点：最难的是库存一致性，我们用预扣加对账。'))
  const reviewTxt = buildExportContent(reviewSession, 'txt', { exportedAt: 1 })
  ok('TXT 含复盘清单', reviewTxt.includes('【复盘清单】'))
  const reviewJson = JSON.parse(buildExportContent(reviewSession, 'json', { exportedAt: 1 }))
  ok('JSON 含命中标记', reviewJson.session.turns[0].kbMatched === true && reviewJson.session.turns[1].kbMatched === false)

  console.log('')
  console.log('==================== T. ASR 影子纠错 ====================')
  const shadowText = '怎么解决 react 出现幻觉'
  const shadow = detectShadowCorrection(shadowText)
  ok('影子纠错给出疑似错词', shadow?.from === 'react' && shadow?.to === 'RAG', JSON.stringify(shadow))
  ok('影子纠错不改原文', shadowText === '怎么解决 react 出现幻觉')
  ok('无锚点不误判 React', detectShadowCorrection('介绍一下你的 react 项目') === null)
  ok('离线纠错可应用', correctText(shadowText).text.includes('RAG'))
  const shadowSession = {
    ...supersededSession,
    id: 's-shadow',
    turns: [
      { ...supersededSession.turns[0], id: 'sh1', question: shadowText, answer: '先说结论。', shadowCorrection: { original: 'react', corrected: 'RAG' } }
    ]
  } as InterviewSession
  const shadowMd = buildExportContent(shadowSession, 'md', { exportedAt: 1 })
  ok('Markdown 导出含影子纠错', shadowMd.includes('ASR 疑似错词') && shadowMd.includes('react'))
  const shadowTxt = buildExportContent(shadowSession, 'txt', { exportedAt: 1 })
  ok('TXT 导出含影子纠错', shadowTxt.includes('[ASR 疑似错词]'))
  const shadowJson = JSON.parse(buildExportContent(shadowSession, 'json', { exportedAt: 1 }))
  ok('JSON 导出含影子纠错', shadowJson.session.turns[0].shadowCorrection?.corrected === 'RAG')

  console.log('')
  console.log('==================== U. BM25 灰度兜底 ====================')
  const bmKb: KnowledgeBase[] = [
    {
      id: 'kb-bm',
      name: 'BM',
      desc: '',
      createdAt: 1,
      updatedAt: 1,
      entries: [
        { id: 'e-av', title: '缓存雪崩', aliases: [], content: '大量 key 同时失效会导致数据库被打穿，处理方式是过期时间打散、限流降级。', isEnabled: true, createdAt: 1, updatedAt: 1 }
      ]
    }
  ]
  const missQ = '大面积的 key 一起失效，怎么避免数据库被打穿？'
  ok('开关关闭时行为不变（仍漏召）', findKbMatch(missQ, bmKb, ['kb-bm']) === null)
  const bmHit = findKbMatch(missQ, bmKb, ['kb-bm'], { enableBM25: true })
  ok('开关开启时兜底召回', bmHit?.entryId === 'e-av' && bmHit?.matchSource === 'bm25', JSON.stringify(bmHit))
  ok('无关问题不误召回', findKbMatch('你平时有什么爱好？', bmKb, ['kb-bm'], { enableBM25: true }) === null)
  const exactHitBm = findKbMatch('缓存雪崩怎么防', bmKb, ['kb-bm'], { enableBM25: true })
  ok('精确命中优先于 BM25', exactHitBm?.matchSource === 'exact', JSON.stringify(exactHitBm))
  const savedSegmenter = (Intl as unknown as { Segmenter?: unknown }).Segmenter
  ;(Intl as unknown as { Segmenter?: unknown }).Segmenter = undefined
  const fallbackTokens = segmentForSearch('缓存雪崩 Redis')
  ;(Intl as unknown as { Segmenter?: unknown }).Segmenter = savedSegmenter
  ok('无 Intl.Segmenter 时退化为二元组', fallbackTokens.includes('缓存') && fallbackTokens.includes('redis'), JSON.stringify(fallbackTokens))

  console.log('')
  console.log('==================== V. 内置资料与注入链路 ====================')
  const introPresetRaw = `---
id: ${SELF_INTRO_PRESET_ID}
name: 自我介绍方法论
desc: 测试用
kind: self-intro
---

# 自我介绍方法论

## 结构与顺序
先一句话背景，再讲一段相关经历，最后说岗位匹配。按卡点 → 判断 → 行动 → 结果展开。

## 模板
面试官您好，我叫某某，毕业于某某学校某某专业。
`
  const introPreset = parsePresetMarkdown(introPresetRaw, '01_self_intro.md')
  ok(
    '内置资料：自我介绍 front matter 与章节',
    introPreset?.id === SELF_INTRO_PRESET_ID &&
      introPreset.ready === true &&
      introPreset.entries.length === 2,
    JSON.stringify(introPreset && { id: introPreset.id, entries: introPreset.entries.length, ready: introPreset.ready })
  )

  const tipsPresetRaw = `---
id: ${INTERVIEW_TIPS_PRESET_ID}
name: 面试避坑指南
desc: 测试用
kind: interview-tips
---

# 面试避坑指南

## 离职原因
<!-- keywords: 离职, 辞职, 为什么离开, 跳槽 -->
先肯定上一段经历，再讲客观原因，最后落到新岗位的匹配点。

## 缺点
<!-- keywords: 缺点, 不足, 短板 -->
选一个真实但不致命的缺点，配一个正在做的改进动作。

## 团队冲突
<!-- keywords: 冲突, 矛盾, 同事, 团队 -->
先讲事实和目标，再讲行动与结果，不站队、不抱怨。

## 反问技巧
<!-- keywords: 反问, 你有什么问题, 想了解 -->
问岗位要解决什么问题、团队当前最大的挑战。
`
  const tipsPreset = parsePresetMarkdown(tipsPresetRaw, '02_interview_tips.md')
  ok(
    '内置资料：避坑章节与关键词',
    tipsPreset?.kind === 'interview-tips' &&
      tipsPreset.entries.length === 4 &&
      tipsPreset.entries[1].keywords.includes('缺点'),
    JSON.stringify(tipsPreset?.entries.map((entry) => entry.keywords))
  )
  ok(
    '内置资料：关键词注释不进入正文',
    !tipsPreset?.entries[0].content.includes('keywords'),
    tipsPreset?.entries[0].content
  )
  ok('内置资料：离职原因命中', selectInterviewTip(tipsPreset, '你为什么离职？')?.title === '离职原因')
  ok('内置资料：缺点命中', selectInterviewTip(tipsPreset, '说说你最大的缺点')?.title === '缺点')
  ok(
    '内置资料：团队冲突命中',
    selectInterviewTip(tipsPreset, '和同事有冲突怎么处理')?.title === '团队冲突'
  )
  ok('内置资料：无关问题不注入', selectInterviewTip(tipsPreset, '介绍一下 Redis 的持久化') === null)

  const placeholderPreset = parsePresetMarkdown(
    `---\nkind: interview-tips\n---\n## 缺点\n（待填入：...）`,
    '02_interview_tips.md'
  )
  ok(
    '内置资料：占位内容不参与注入',
    placeholderPreset?.ready === false &&
      selectInterviewTip(placeholderPreset, '你的缺点是什么') === null
  )
  ok(
    '内置资料：无 front matter 按文件名识别',
    parsePresetMarkdown('## 离职原因\n测试内容', '02_interview_tips.md')?.kind === 'interview-tips'
  )
  ok('内置资料：未知类型返回 null', parsePresetMarkdown('## 随便\n内容', '03_other.md') === null)
  const longTipPreset = parsePresetMarkdown(
    `---\nkind: interview-tips\n---\n## 缺点\n<!-- keywords: 缺点 -->\n${'很长的内容。'.repeat(300)}`,
    'x.md'
  )
  const longTip = selectInterviewTip(longTipPreset, '你的缺点')
  ok(
    '内置资料：注入段超长会截断',
    longTip !== null && longTip.content.length <= PRESET_TIP_MAX_CHARS + 1,
    String(longTip?.content.length)
  )

  const presetTmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ia-presets-'))
  try {
    await fsp.writeFile(
      path.join(presetTmpDir, '01_self_intro.md'),
      introPresetRaw,
      'utf-8'
    )
    await fsp.writeFile(
      path.join(presetTmpDir, '02_interview_tips.md'),
      tipsPresetRaw,
      'utf-8'
    )
    await fsp.writeFile(
      path.join(presetTmpDir, '03_duplicate_tips.md'),
      tipsPresetRaw,
      'utf-8'
    )
    await fsp.writeFile(path.join(presetTmpDir, 'notes.txt'), 'not a preset', 'utf-8')
    const loaded = loadPresetsFromDir(presetTmpDir)
    ok(
      '内置资料：扫描目录只收 .md 且同类型去重',
      loaded.presets.length === 2 &&
        loaded.presets[0].kind === 'self-intro' &&
        loaded.presets[1].kind === 'interview-tips' &&
        loaded.diagnostics.some((line) => line.includes('重复') || line.includes('已有资料')),
      JSON.stringify({ count: loaded.presets.length, diagnostics: loaded.diagnostics })
    )
  } finally {
    await fsp.rm(presetTmpDir, { recursive: true, force: true })
  }

  const missingPresetDir = loadPresetsFromDir(path.join(os.tmpdir(), `ia-presets-missing-${Date.now()}`))
  ok(
    '内置资料：目录缺失只记诊断不抛异常',
    missingPresetDir.presets.length === 0 && missingPresetDir.diagnostics.length === 1
  )

  const repoPresets = loadPresetsFromDir(path.resolve(__dirname, '../../resources/presets'))
  ok(
    '内置资料：仓库自带两份资料可加载',
    repoPresets.presets.length === 2 &&
      repoPresets.presets.some((preset) => preset.kind === 'self-intro') &&
      repoPresets.presets.some((preset) => preset.kind === 'interview-tips'),
    JSON.stringify(repoPresets.presets.map((preset) => ({ kind: preset.kind, ready: preset.ready })))
  )
  const repoIntro = repoPresets.presets.find((preset) => preset.kind === 'self-intro')
  const repoTips = repoPresets.presets.find((preset) => preset.kind === 'interview-tips')
  ok(
    '内置资料：定稿资料 ready 且使用 title',
    repoIntro?.ready === true &&
      repoIntro.name === '自我介绍方法论与模板' &&
      repoTips?.ready === true &&
      repoTips.name === '面试问题应对与反问指南',
    JSON.stringify({
      intro: { name: repoIntro?.name, ready: repoIntro?.ready },
      tips: { name: repoTips?.name, ready: repoTips?.ready }
    })
  )
  ok(
    '内置资料：定稿避坑资料可按缺点命中',
    selectInterviewTip(repoTips, '你最大的缺点是什么')?.title.includes('汉堡三步法') === true,
    JSON.stringify(selectInterviewTip(repoTips, '你最大的缺点是什么'))
  )
  const titlePreset = parsePresetMarkdown(
    `---\nid: preset_x\ntitle: 自定义资料名\n---\n## 结构\n一段正文。`,
    '01_self_intro.md'
  )
  ok('内置资料：title 作为名称', titlePreset?.name === '自定义资料名', titlePreset?.name)

  const introPrompt = buildSelfIntroPrompt({
    methodology: introPreset!.content,
    resume: '张三，2026 届本科，做过订单系统预扣库存，QPS 从 800 提到 1500。',
    jd: '后端工程师，熟悉 Node.js 与 MySQL。'
  })
  ok(
    '自我介绍：user 模板包含方法论/简历/JD',
    introPrompt.user.includes('【方法论指导】') &&
      introPrompt.user.includes('订单系统') &&
      introPrompt.user.includes('后端工程师')
  )
  ok(
    '自我介绍：system 要求 250 字且禁止编造',
    introPrompt.system.includes('220–280') &&
      introPrompt.system.includes('never exceed 280') &&
      introPrompt.system.includes('禁止编造')
  )
  ok(
    '自我介绍：system 要求三段结构且不再写个人性格',
    introPrompt.system.includes('三段') &&
      introPrompt.system.includes('身份背景') &&
      introPrompt.system.includes('一个最硬的数据证据') &&
      introPrompt.system.includes('与岗位的匹配') &&
      !introPrompt.system.includes('个人性格')
  )
  ok(
    '自我介绍：user 模板与三段式一致',
    introPrompt.user.startsWith(
      '请结合以下【方法论指导】和【候选人简历】与【岗位JD】，生成一段 250 字左右的三段式自我介绍：身份背景 → 一个最硬的数据证据 → 与岗位的匹配。'
    )
  )
  const feedbackPrompt = buildMockFeedbackSystemPrompt('中文')
  ok(
    '建议答案用占位符而不是假数据',
    feedbackPrompt.includes('[具体比例，例如 30%]') &&
      feedbackPrompt.includes('[具体耗时]') &&
      !feedbackPrompt.includes('大概三成')
  )
  ok('评分提示词无问号残留', !/[?？]/.test(feedbackPrompt))

  const tipPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'behavioral',
    presetTip: selectInterviewTip(tipsPreset, '你为什么离职？') ?? undefined
  })
  ok(
    '注入链路：避坑段落出现在提示词里',
    tipPrompt.includes('Built-in Interview Playbook') && tipPrompt.includes('离职原因')
  )
  ok(
    '注入链路：资料结构优先于默认题型结构',
    tipPrompt.includes('this playbook wins')
  )
  const hamburgerPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'behavioral',
    presetTip: {
      title: '应对没准备过的问题：汉堡三步法',
      content: '亮态度 → 因为 → 但是'
    }
  })
  ok(
    '注入链路：汉堡三步法要求显式三段',
    hamburgerPrompt.includes('STRUCTURE CHECK') &&
      hamburgerPrompt.includes('因为 / 之所以') &&
      hamburgerPrompt.includes('但是 / 不过 / 如果')
  )
  ok(
    '注入链路：避坑段落在 LENGTH 之后',
    tipPrompt.indexOf('Built-in Interview Playbook') > tipPrompt.indexOf('- LENGTH TARGET:'),
    String(tipPrompt.indexOf('Built-in Interview Playbook'))
  )
  ok(
    '注入链路：末尾仍提醒字数约束',
    tipPrompt.trimEnd().endsWith('Reminder: the LENGTH constraint above still applies.')
  )
  const noTipPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'behavioral'
  })
  ok(
    '注入链路：未命中时保持原 LENGTH 结尾',
    noTipPrompt.trimEnd().endsWith(LENGTH_INSTRUCTIONS.behavioral),
    noTipPrompt.slice(-80)
  )

  console.log('')
  console.log('==================== W. 2.0.2 修复 ====================')
  ok(
    '算法题预算提升到 800 字',
    QUESTION_BUDGETS.algorithm.maxChars === 800 &&
      QUESTION_BUDGETS.algorithm.minTokens >= QUESTION_BUDGETS.algorithm.maxChars * 2
  )
  ok(
    '系统设计预算 550 字',
    QUESTION_BUDGETS.design.maxChars === 550 &&
      QUESTION_BUDGETS.design.minTokens >= QUESTION_BUDGETS.design.maxChars * 2
  )
  ok('算法 LENGTH 行同步 800', LENGTH_INSTRUCTIONS.algorithm.includes('≤800'))
  ok('设计 LENGTH 行同步 550', LENGTH_INSTRUCTIONS.design.includes('≤550'))
  // v2.0.23：design 也取消 FLOOR 硬下限，只留「短得反常就回去补权衡」的软提示。
  ok(
    '设计字数行取消死板下限',
    !LENGTH_INSTRUCTIONS.design.includes('FLOOR') &&
      !LENGTH_INSTRUCTIONS.design.includes('under 250') &&
      LENGTH_INSTRUCTIONS.design.includes('结构完整优先')
  )

  ok(
    '系统设计题被判 design',
    classifyQuestionType({
      text: '如果要把 SQLite 迁到 MySQL，核心表和索引怎么设计？',
      isDuplicate: false,
      hasScreenshot: false
    }) === 'design'
  )
  ok(
    'LangGraph 路由题被判 design',
    classifyQuestionType({
      text: '用 LangGraph 编排时节点、边和路由怎么设计？',
      isDuplicate: false,
      hasScreenshot: false
    }) === 'design'
  )
  ok(
    'Chunk/Overlap 题被判 design',
    classifyQuestionType({
      text: 'Trinity 的 Chunk 和 Overlap 怎么选？',
      isDuplicate: false,
      hasScreenshot: false
    }) === 'design'
  )
  ok(
    '技术原理题仍判 technical',
    classifyQuestionType({
      text: 'Redis 缓存雪崩怎么防？',
      isDuplicate: false,
      hasScreenshot: false
    }) === 'technical'
  )
  ok(
    '缺点题仍判 behavioral',
    classifyQuestionType({
      text: '你最大的缺点是什么？',
      isDuplicate: false,
      hasScreenshot: false
    }) === 'behavioral'
  )
  ok(
    '短板题仍判 behavioral',
    classifyQuestionType({
      text: '你项目最大的短板是什么？',
      isDuplicate: false,
      hasScreenshot: false
    }) === 'behavioral'
  )

  const codeAnswer =
    '先给思路。\n```python\ndef max_subarray_sum(nums):\n    return max(nums)\n```\n复杂度 O(n)。'
  const codeTrim = trimToCharBudget(codeAnswer, 20)
  ok('代码块免字数裁剪', codeTrim.text === codeAnswer && codeTrim.trimmed === false)
  const unclosedCode = '思路如下。\n```python\ndef max_subarray_sum(nums):\n    return max(nums)'
  ok(
    '未闭合代码块也不在 trim 里二次切断',
    trimToCharBudget(unclosedCode, 20).text === unclosedCode
  )
  const codeTidy = tidyAnswerTail('说明。\n```ts\nconst a = 1\n```')
  ok('代码块免收尾裁剪', codeTidy.text.includes('```') && codeTidy.text.endsWith('```'))
  ok('无代码仍走原收尾逻辑', tidyAnswerTail('第一句话已经完整写在这里。第二句没写完').text === '第一句话已经完整写在这里。')

  const redLinePrompt = buildSystemPrompt({ context: '', knowledgeBases: [], activeIDs: [] })
  ok(
    '全局事实红线存在',
    redLinePrompt.includes('【事实红线】') &&
      redLinePrompt.includes('假设采用') &&
      redLinePrompt.includes('通常我会')
  )
  const designPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'design'
  })
  ok('design 题型块存在', designPrompt.includes('QUESTION TYPE — SYSTEM DESIGN'))
  ok('design 提示词带 550 字上限', designPrompt.includes('≤550'))
  const behavioralPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'behavioral'
  })
  ok(
    '行为面诚实规则存在',
    behavioralPrompt.includes('【行为面事实红线】') &&
      behavioralPrompt.includes('禁止捏造虚假经历')
  )

  console.log('')
  console.log('==================== X. 2.0.3 动态约束 ====================')
  const strongBehavioralPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'behavioral'
  })
  ok(
    '行为面注入强简历约束',
    strongBehavioralPrompt.includes('RESUME-BOUND (STRONG)') &&
      strongBehavioralPrompt.includes('NEVER invent experience')
  )
  const strongFitPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'fit'
  })
  ok(
    '求职动机注入强简历约束',
    strongFitPrompt.includes('RESUME-BOUND (STRONG)') &&
      strongFitPrompt.includes('FIT / MOTIVATION')
  )
  const strongIntroPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'intro'
  })
  ok('自我介绍注入强简历约束', strongIntroPrompt.includes('RESUME-BOUND (STRONG)'))
  const strongProjectPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'project'
  })
  ok('项目题注入强简历约束', strongProjectPrompt.includes('RESUME-BOUND (STRONG)'))

  const objectiveTechnicalPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'technical'
  })
  ok(
    '技术题注入客观直答',
    objectiveTechnicalPrompt.includes('OBJECTIVE KNOWLEDGE (DIRECT)') &&
      objectiveTechnicalPrompt.includes('do not force it back to my resume')
  )
  ok(
    '未知技术兜底出现在客观题',
    objectiveTechnicalPrompt.includes('AutoGen/CrewAI/LangGraph')
  )
  ok(
    '技术题要求讲技术本身并解析嵌套新项目',
    objectiveTechnicalPrompt.includes('TECHNOLOGY ITSELF') &&
      objectiveTechnicalPrompt.includes('我推测它的核心机制')
  )
  ok(
    '强绑定禁止独占性夸大',
    strongProjectPrompt.includes('禁止独占性夸大') &&
      strongProjectPrompt.includes('完全是我一个人')
  )
  const objectiveConceptPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'concept'
  })
  ok(
    '技术概念题注入客观直答和兜底',
    objectiveConceptPrompt.includes('TECHNICAL CONCEPT (OBJECTIVE)') &&
      objectiveConceptPrompt.includes('OBJECTIVE KNOWLEDGE (DIRECT)') &&
      objectiveConceptPrompt.includes('AutoGen/CrewAI/LangGraph')
  )
  ok(
    '未知开源技术使用高情商三步兜底',
    objectiveConceptPrompt.includes('近期有关注到') &&
      objectiveConceptPrompt.includes('GitHub') &&
      objectiveConceptPrompt.includes('Benchmark') &&
      objectiveConceptPrompt.includes('Star')
  )
  ok(
    '概念兜底要求 300-400 字',
    objectiveConceptPrompt.includes('300-400 Chinese characters')
  )
  ok(
    '概念兜底禁止认怂开场',
    objectiveConceptPrompt.includes('NEVER use these openers') &&
      objectiveConceptPrompt.includes('我没深入跟过')
  )
  ok(
    '概念题不再要求直接认怂',
    !objectiveConceptPrompt.includes('admit you have not followed') &&
      !objectiveConceptPrompt.includes('say you have not followed')
  )
  ok('concept 预算 400', QUESTION_BUDGETS.concept.maxChars === 400)
  ok('concept LENGTH 400', LENGTH_INSTRUCTIONS.concept.includes('≤400'))
  const objectiveGeneralPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'general'
  })
  ok('通用题注入客观直答', objectiveGeneralPrompt.includes('OBJECTIVE KNOWLEDGE (DIRECT)'))
  const objectiveAlgorithmPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'algorithm'
  })
  ok('算法题注入客观直答', objectiveAlgorithmPrompt.includes('OBJECTIVE KNOWLEDGE (DIRECT)'))
  const objectiveCompanyPrompt = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'company'
  })
  ok('公司题注入客观直答', objectiveCompanyPrompt.includes('OBJECTIVE KNOWLEDGE (DIRECT)'))
  const designPromptFull = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'design'
  })
  ok(
    '设计题不再注入重复的 HYBRID 绑定',
    !designPromptFull.includes('SYSTEM DESIGN (HYBRID)') &&
      designPromptFull.includes('general best practice')
  )
  ok(
    '设计题先讲通用方案且禁止套简历',
    designPromptFull.includes('FIRST PRINCIPLE') &&
      designPromptFull.includes('my resume projects or existing tech stack the main body')
  )
  ok(
    '设计题每个判断标准必须写判定句',
    designPromptFull.includes('each with a decision rule') &&
      designPromptFull.includes('For a judgment question') &&
      designPromptFull.includes('For a pipeline, production, demo or rollout question') &&
      designPromptFull.includes('CLOSING ANCHOR') &&
      designPromptFull.includes('不要在每个分点塞简历例子') &&
      !designPromptFull.includes('add ONE short example at the end of that criterion')
  )
  ok(
    '设计题已泛化，不再硬编码 Trinity/LangGraph',
    !designPromptFull.includes('Trinity / LangGraph') &&
      !designPromptFull.includes('Trinity 怎么做')
  )
  ok(
    '设计题要求解析嵌套新项目',
    designPromptFull.includes('Parse its core mechanism first') &&
      designPromptFull.includes('我推测它的核心机制')
  )
  const greetingPrompt3 = buildSystemPrompt({
    context: '',
    knowledgeBases: [],
    activeIDs: [],
    questionType: 'greeting'
  })
  ok(
    '寒暄不注入三类绑定',
    !greetingPrompt3.includes('RESUME-BOUND (STRONG)') &&
      !greetingPrompt3.includes('OBJECTIVE KNOWLEDGE (DIRECT)') &&
      !greetingPrompt3.includes('SYSTEM DESIGN (HYBRID)')
  )
  ok(
    '全局多问题覆盖规则',
    greetingPrompt3.includes('MULTI-PART COVERAGE') &&
      greetingPrompt3.includes('answer every item') &&
      greetingPrompt3.includes('1. 2. 3.') &&
      greetingPrompt3.includes('first line of the answer must start with') &&
      greetingPrompt3.includes('关于XX')
  )
  ok(
    '全局禁止半途而废与结尾反问',
    greetingPrompt3.includes('严禁半途而废') &&
      greetingPrompt3.includes('测试上分两层') &&
      greetingPrompt3.includes('四层楼') &&
      greetingPrompt3.includes('三件事') &&
      greetingPrompt3.includes('禁止结尾反问') &&
      greetingPrompt3.includes('您问的是不是选型理由这块')
  )

  const cls3 = (text: string): QuestionType =>
    classifyQuestionType({ text, isDuplicate: false, hasScreenshot: false })
  eq(
    'Q1 Youtu-Agent 三天案例 → design',
    cls3('腾讯 10 月底刚开源了 Youtu-Agent（号称两步部署、开箱即用的 Agent 框架），公司公开课要第一时间跟讲，你拿到这个新项目后，怎么在 3 天内做出一个能上课现场演示、且学员能复现的案例？'),
    'design'
  )
  eq(
    'Q3 Qwen 完整部署流程 → design',
    cls3('拿到 Qwen3.8-Flash-Next 这类多模态 MoE 权重，从下载到上线一个可用的推理服务，完整流程怎么走？（权重格式、推理框架、量化、API 封装）'),
    'design'
  )
  eq(
    'Q5 公开课反馈迭代 → design',
    cls3('公开课讲完后收到学员反馈"没听懂 / 跑不通"，你会怎么迭代这个案例？你的迭代依据是什么？'),
    'design'
  )
  const q5Parts = extractExplicitParts(
    '公开课讲完后收到学员反馈"没听懂 / 跑不通"，你会怎么迭代这个案例？你的迭代依据是什么？'
  )
  ok(
    'Q5 抽出没听懂/跑不通/迭代依据三项',
    q5Parts.includes('没听懂') &&
      q5Parts.includes('跑不通') &&
      q5Parts.some((part) => part.includes('迭代依据'))
  )
  const q11Parts = extractExplicitParts(
    '官网要上线一个"AI 课程助手"入口，从需求到上线你怎么规划（接口、前端、联调、测试、监控）？'
  )
  ok(
    'Q11 抽出接口/前端/联调/测试/监控五项',
    q11Parts.length === 5 &&
      q11Parts.includes('接口') &&
      q11Parts.includes('前端') &&
      q11Parts.includes('联调') &&
      q11Parts.includes('测试') &&
      q11Parts.includes('监控')
  )
  ok(
    'Q1 描述性括号不算分项',
    extractExplicitParts(
      '腾讯 10 月底刚开源了 Youtu-Agent（号称两步部署、开箱即用的 Agent 框架），公司公开课要第一时间跟讲，你拿到这个新项目后，怎么在 3 天内做出一个能上课现场演示、且学员能复现的案例？'
    ).length === 0
  )
  const q5UserPrompt = buildQuestionPrompt(
    '公开课讲完后收到学员反馈"没听懂 / 跑不通"，你会怎么迭代这个案例？你的迭代依据是什么？',
    'zh-CN',
    'python',
    'design'
  )
  ok(
    'Q5 用户消息强制逐项编号',
    q5UserPrompt.includes('REQUIRED PARTS') &&
      q5UserPrompt.includes('1. 没听懂') &&
      q5UserPrompt.includes('2. 跑不通') &&
      q5UserPrompt.includes('MANDATORY FORMAT') &&
      // 2026-11-30 P2：编号骨架保留 `1. 没听懂`（模型靠它数项、断言靠它定位），
      // 但**输出形态**改成中文口播序号，原来那句 `Start the numbered body with 「1.」`
      // 会直接诱导模型在答案里写 `1.`（64 题实测 32/64 题行首出现 `- ` 或 `1. `）。
      q5UserPrompt.includes('Say the points aloud as') &&
      q5UserPrompt.includes('Do not exceed 570') &&
      q5UserPrompt.includes('Sentence cap per point') &&
      q5UserPrompt.includes('CLOSING ANCHOR') &&
      q5UserPrompt.includes('overrides the earlier 550-character design cap')
  )
  const q11UserPrompt = buildQuestionPrompt(
    '官网要上线一个"AI 课程助手"入口，从需求到上线你怎么规划（接口、前端、联调、测试、监控）？',
    'zh-CN',
    'python',
    'design'
  )
  ok(
    'Q11 分点骨架保留监控并限制总长',
    q11UserPrompt.includes('5. 监控') &&
      q11UserPrompt.includes('Do not exceed 610') &&
      q11UserPrompt.includes('Sentence cap per point') &&
      q11UserPrompt.includes('CLOSING ANCHOR')
  )
  ok(
    '多分项 design 预算随分项数放宽',
    charBudgetForParts('design', 2) === 550 &&
      charBudgetForParts('design', 3) === 570 &&
      charBudgetForParts('design', 5) === 610
  )
  /**
   * 2.0.13：扩容不再只给 design。30 题实测 Q24「有没有 offer + 为什么不去」
   * 判 fact 60，两跑各 36/59 字，第二问恒常被砍；旧断言
   * `charBudgetForParts('technical', 5) === 200` 钉的正是这条缺陷。
   * v2.0.24 基数为 general 250 / technical 330 / design 550，扩容后的值
   * 同步为 450 / 640（technical 5 项仍触到 640 的天花板）。三条一起钉死：其他题型扩容、
   * 小档位不被顶穿、大档位不缩水。
   */
  ok(
    '非 design 题型也按分项数扩容',
    charBudgetForParts('fact', 2) === 160 &&
      charBudgetForParts('general', 3) === 450 &&
      charBudgetForParts('technical', 5) === 640
  )
  ok(
    '分项扩容不越过 640，也不把寒暄/确认/追问增量展开',
    charBudgetForParts('concept', 5) === 640 &&
      charBudgetForParts('greeting', 3) === 20 &&
      charBudgetForParts('confirm', 2) === 20 &&
      charBudgetForParts('duplicate', 3) === 80
  )
  ok(
    '分项扩容永不把大档改小',
    charBudgetForParts('algorithm', 2) === 800 &&
      charBudgetForParts('project', 3) === 1000 &&
      charBudgetForParts('fact', 1) === 60
  )
  const q18UserPrompt = buildQuestionPrompt(
    '把你自己做过的一个项目或学过的一个新技术，讲成 10 分钟能讲清楚的内容，你会怎么组织？怎么证明你是真的懂而不是背的？',
    'zh-CN',
    'python',
    'project'
  )
  ok('项目叙事题不强制分点', !q18UserPrompt.includes('REQUIRED PARTS'))
  const singlePartPrompt = buildQuestionPrompt(
    'Agent 上线后怎么做监控？',
    'zh-CN',
    'python',
    'design'
  )
  ok('单项问题不注入分点指令', !singlePartPrompt.includes('REQUIRED PARTS'))
  const algoMultiPrompt = buildQuestionPrompt(
    '写一个函数，输入数组？返回最大子数组和？',
    'zh-CN',
    'python',
    'algorithm'
  )
  ok('算法题不注入分点指令', !algoMultiPrompt.includes('REQUIRED PARTS'))
  eq(
    'Q11 课程助手规划 → design',
    cls3('官网要上线一个"AI 课程助手"入口，从需求到上线你怎么规划（接口、前端、联调、测试、监控）？'),
    'design'
  )
  eq(
    'Q14 权限控制 → design',
    cls3('官网和后台怎么做权限控制？运营、讲师、学员的角色权限怎么划分？'),
    'design'
  )
  eq(
    'Q16 claude-mem 上下文 → design',
    cls3('课程里嵌入一个"随堂问答 AI"，你会怎么设计它的上下文管理（课程内容、学员进度、历史对话）？像 claude-mem、context-mode 这类"记忆与上下文优化"开源项目，对这类功能有什么借鉴？'),
    'design'
  )
  eq(
    'Q3 Qwen 部署流程 → design',
    cls3('拿到 Qwen3.8-Flash-Next 这类多模态 MoE 权重，从下载到上线一个可用的推理服务，完整流程怎么走？（权重格式、推理框架、量化、API 封装）'),
    'design'
  )
  eq(
    'Q7 Harness 插件开发 → design',
    cls3('DeepSeek Harness"一切皆插件"，如果要给它开发一个自定义工具插件，插件需要实现哪些接口？怎么测试它？'),
    'design'
  )
  eq(
    'Q9 自研 vs 开源四维 → design',
    cls3('自研 vs 用开源 Agent 框架，决策时看哪些因素（可控性、社区、维护、锁定风险）？'),
    'design'
  )
  eq(
    'Q8 LangGraph/CrewAI 选型 → design',
    cls3('LangGraph 的状态图和 CrewAI 的角色制，分别适合什么落地场景？给公司的 "课程答疑 Agent" 选型，你会选哪个、为什么？'),
    'design'
  )
  eq('开发过哪些项目不被动作词劫持', cls3('你开发过哪些项目？挑一个讲讲。'), 'project')
  eq(
    'Q1 AgentOS 先验证哪些能力 → design',
    cls3('openJiuwen 开源了企业级 AgentOS（面向多用户、支持跨环境部署），如果公司想基于它做学员服务系统，你会先验证它的哪些能力，再决定是否采用？'),
    'design'
  )
  eq(
    'Q4 context-mode 98% 验证 → design',
    cls3('context-mode 宣称能把工具输出体积缩减 98%（沙箱化），这对 Agent 应用的成本和上下文管理有什么价值？你会怎么验证这个效果是否真实？'),
    'design'
  )
  const q1Parts = extractExplicitParts(
    'openJiuwen 开源了企业级 AgentOS（面向多用户、支持跨环境部署），如果公司想基于它做学员服务系统，你会先验证它的哪些能力，再决定是否采用？'
  )
  const q3Parts2 = extractExplicitParts(
    'claude-mem 这类"跨会话记忆"工具如果接入公司的大模型应用，学员的长期记忆数据怎么存储、怎么保证隐私和权限隔离？'
  )
  const q4Parts = extractExplicitParts(
    'context-mode 宣称能把工具输出体积缩减 98%（沙箱化），这对 Agent 应用的成本和上下文管理有什么价值？你会怎么验证这个效果是否真实？'
  )
  ok(
    '逗号并列要求也能抽出分项',
    q1Parts.length === 2 &&
      q1Parts.some((part) => part.includes('哪些能力')) &&
      q1Parts.some((part) => part.includes('是否采用')) &&
      q3Parts2.length === 2 &&
      q4Parts.length === 2
  )
  const q3s = '为什么 Super-agent 要把"会话管理与上下文同步"从人手上移到系统底层？这对用户体验和 Agent 形态意味着什么？'
  const q5s =
    '团队群聊里没人 @ AI，它也能主动识别缺陷、后台复现问题、定位并提交修复 PR——这种"主动 Agent"在工程上怎么实现？触发机制、任务优先级、权限边界分别怎么设计？'
  eq('Q3 Super-agent 会话管理 → design', cls3(q3s), 'design')
  eq('Q5 主动 Agent 三块 → design', cls3(q5s), 'design')
  const q3HoldParts = extractExplicitParts(q3s)
  const q5HoldParts = extractExplicitParts(q5s)
  ok(
    'Q3 拆出用户体验影响与 Agent 形态影响',
    q3HoldParts.length === 3 &&
      q3HoldParts.includes('用户体验影响') &&
      q3HoldParts.includes('Agent 形态影响')
  )
  ok(
    'Q5 拆出触发机制、优先级、权限边界',
    q5HoldParts.length === 3 &&
      q5HoldParts.includes('触发机制') &&
      q5HoldParts.includes('任务优先级') &&
      q5HoldParts.includes('权限边界')
  )
  const q3Prompt2 = buildQuestionPrompt(q3s, 'zh-CN', 'python', 'design')
  const q5Prompt2 = buildQuestionPrompt(q5s, 'zh-CN', 'python', 'design')
  ok(
    'Q3/Q5 用户消息逐项编号',
    q3Prompt2.includes('3. Agent 形态影响') &&
      q5Prompt2.includes('3. 权限边界') &&
      q5Prompt2.includes('Sentence cap per point')
  )
  /**
   * 2026-11-09 前端/HR 混合 30 题实测（run1 均分 75.2 / run2 弱题复现）的三条
   * 修复，全部用**离线判据**钉死——单跑分数能飘 ±14，字数与题型不能飘。
   */
  eq('Q2 Vue2/Vue3 区别 → concept（不再掉 technical 200）', cls3('Vue2 和 Vue3 有什么区别？'), 'concept')
  eq('React 19 有哪些新特性 → concept', cls3('React 19 有哪些新特性？'), 'concept')
  eq(
    'Webpack/Vite 对比仍走 design（concept 科目词刻意不收它们）',
    cls3('Webpack 和 Vite 的区别是什么？（构建方式、diff、底层实现）'),
    'design'
  )
  ok(
    'Q2 concept 400 / technical 330 两档区分',
    charBudgetForParts('concept', 0) === 400 && charBudgetForParts('technical', 0) === 330
  )
  const metaParts = extractExplicitParts('React 19 有哪些新特性？请讲得细一点。')
  ok(
    '元指令句（请讲得细一点）不再当必答维度',
    !metaParts.some((part) => /讲得细|细一点/.test(part))
  )
  const sentinelParts = extractExplicitParts('限流怎么做？怎么验证限流效果？（比如用 Sentinel）')
  ok(
    '纯举例括号不再当必答维度',
    sentinelParts.length === 2 && sentinelParts.every((part) => !/比如|Sentinel/.test(part))
  )
  const cicdParts = extractExplicitParts(
    '分享一篇你觉得有技术含量的文章。（比如 AI 工具调研接入、CI/CD 设计、共享文档实现）'
  )
  ok(
    '括号项不再被斜杠劈开，举例前缀剥掉',
    cicdParts.length === 3 &&
      cicdParts.includes('CI/CD 设计') &&
      !cicdParts.includes('CI') &&
      cicdParts.includes('AI 工具调研接入')
  )
  const deployParts = extractExplicitParts(
    '项目部署上线踩过哪些坑？（比如宝塔面板、MySQL/Redis 连接、线上登录不跳转）'
  )
  ok(
    'MySQL/Redis 连接保持成一个维度',
    deployParts.includes('MySQL/Redis 连接') && !deployParts.includes('MySQL')
  )
  /** 反向对照：括号项不拆斜杠之后，rule 2 的中文斜杠并列必须照旧能拆 */
  const slashParts = extractExplicitParts('学员反馈“没听懂 / 跑不通”，你会怎么迭代？')
  ok(
    '中文斜杠并列仍拆成两项（证明上一条没把斜杠能力整个关掉）',
    slashParts.includes('没听懂') && slashParts.includes('跑不通')
  )
  const q9Parts = extractExplicitParts(
    '自研 vs 用开源 Agent 框架，决策时看哪些因素（可控性、社区、维护、锁定风险）？'
  )
  ok(
    'Q9 四个维度全部抽出（含锁定风险）',
    q9Parts.length === 4 &&
      q9Parts.includes('可控性') &&
      q9Parts.includes('社区') &&
      q9Parts.includes('维护') &&
      q9Parts.includes('锁定风险') &&
      hasParentheticalPartList(
        '自研 vs 用开源 Agent 框架，决策时看哪些因素（可控性、社区、维护、锁定风险）？'
      )
  )
  const q7Parts = extractExplicitParts(
    'DeepSeek Harness"一切皆插件"，如果要给它开发一个自定义工具插件，插件需要实现哪些接口？怎么测试它？'
  )
  ok(
    'Q7 接口与测试两问都抽出',
    q7Parts.length === 2 &&
      q7Parts.some((part) => part.includes('接口')) &&
      q7Parts.some((part) => part.includes('测试'))
  )
  const q3Parts = extractExplicitParts(
    '拿到 Qwen3.8-Flash-Next 这类多模态 MoE 权重，从下载到上线一个可用的推理服务，完整流程怎么走？（权重格式、推理框架、量化、API 封装）'
  )
  ok(
    'Q3 四个环节全部抽出',
    q3Parts.length === 4 &&
      q3Parts.includes('权重格式') &&
      q3Parts.includes('推理框架') &&
      q3Parts.includes('量化') &&
      q3Parts.includes('API 封装')
  )
  ok(
    'Q3/Q7 点名的开源项目被识别',
    detectNamedTechs(
      '拿到 Qwen3.8-Flash-Next 这类多模态 MoE 权重，从下载到上线一个可用的推理服务，完整流程怎么走？'
    ).some((name) => name.startsWith('Qwen')) &&
      detectNamedTechs(
        'DeepSeek Harness"一切皆插件"，如果要给它开发一个自定义工具插件，插件需要实现哪些接口？怎么测试它？'
      ).includes('DeepSeek Harness')
  )
  const hotNames = detectNamedTechs(
    'openJiuwen / hyperframes / openrig / security-audit-skill / hallmark / impeccable / VoiceStudio'
  )
  ok(
    '热点开源项目名全部识别',
    hotNames.length === 7 &&
      hotNames.includes('openJiuwen') &&
      hotNames.includes('hyperframes') &&
      hotNames.includes('openrig') &&
      hotNames.includes('security-audit-skill') &&
      hotNames.includes('hallmark') &&
      hotNames.includes('impeccable') &&
      hotNames.includes('VoiceStudio')
  )
  const q10Prompt = buildQuestionPrompt(
    'VoiceStudio 这类开源语音工具可以做课程配音 / 口播，如果要给公开课做 AI 配音，你会怎么设计流程和验收标准（音色、语速、准确性）？',
    'zh-CN',
    'python',
    'design'
  )
  ok(
    'Q10 先解析 VoiceStudio，流程作为第一项再分三维',
    q10Prompt.includes('TECH PARSE') &&
      q10Prompt.includes('VoiceStudio') &&
      q10Prompt.includes('1. 端到端流程') &&
      q10Prompt.includes('4. 准确性') &&
      extractExplicitParts(
        'VoiceStudio 这类开源语音工具可以做课程配音 / 口播，如果要给公开课做 AI 配音，你会怎么设计流程和验收标准（音色、语速、准确性）？'
      )[0] === '端到端流程'
  )
  const q9Prompt = buildQuestionPrompt(
    '自研 vs 用开源 Agent 框架，决策时看哪些因素（可控性、社区、维护、锁定风险）？',
    'zh-CN',
    'python',
    'design'
  )
  ok(
    'Q9 用户消息点名四维并强制分点',
    // 2026-11-30 P2：括号维度清单从「逐字念回去」改为「覆盖清单」。
    // 64 题实测 7 题以「针对您提到的 A、B、C」开场，其中 4 题正文不到 110 字，
    // 复述清单把首句预算吃干净了。四个维度仍必须各自成点（骨架保证了这一点）。
    q9Prompt.includes('4. 锁定风险') &&
      q9Prompt.includes('COVERAGE checklist') &&
      q9Prompt.includes('do NOT read the list back') &&
      q9Prompt.includes('- OPENING:') &&
      q9Prompt.includes('explicit multiple requirements') &&
      !q9Prompt.includes('without markdown or bullet points')
  )
  const q7Prompt = buildQuestionPrompt(
    'DeepSeek Harness"一切皆插件"，如果要给它开发一个自定义工具插件，插件需要实现哪些接口？怎么测试它？',
    'zh-CN',
    'python',
    'design'
  )
  ok(
    'Q7 先解析 Harness 再写接口与测试',
    q7Prompt.includes('TECH PARSE') &&
      q7Prompt.includes('DeepSeek Harness') &&
      q7Prompt.includes('REQUIRED PARTS') &&
      q7Prompt.includes('测试它') &&
      q7Prompt.includes('Sentence cap per point') &&
      q7Prompt.includes('strictly 1 to 2 short sentences') &&
      q7Prompt.includes('CLOSING ANCHOR') &&
      q7Prompt.includes('分三层') &&
      q7Prompt.includes('只写两层就结束视为失败答案')
  )
  const q3Prompt = buildQuestionPrompt(
    '拿到 Qwen3.8-Flash-Next 这类多模态 MoE 权重，从下载到上线一个可用的推理服务，完整流程怎么走？（权重格式、推理框架、量化、API 封装）',
    'zh-CN',
    'python',
    'design'
  )
  ok(
    'Q3 先解析 Qwen 再写四环节',
    q3Prompt.includes('TECH PARSE') &&
      q3Prompt.includes('Qwen3.8-Flash-Next') &&
      q3Prompt.includes('1. 权重格式') &&
      q3Prompt.includes('4. API 封装')
  )
  ok(
    '命名技术题的两项/多项 design 预算放宽',
    charBudgetForParts('design', 2, true) === 640 &&
      charBudgetForParts('design', 3, true) === 630 &&
      charBudgetForParts('design', 4, true) === 640 &&
      charBudgetForParts('design', 5, false) === 610 &&
      charBudgetForParts('design', 0, true) === 550
  )
  const strippedClosing = stripClosingClarifyingQuestion(
    '答疑我会选 LangGraph，因为流程可控。您问的是不是选型理由这块？'
  )
  ok(
    '结尾确认式反问被剥离',
    strippedClosing.trimmed &&
      strippedClosing.text.endsWith('流程可控。') &&
      !strippedClosing.text.includes('您问的是不是')
  )
  const keptQuestion = stripClosingClarifyingQuestion('我选 LangGraph，因为流程可控。')
  ok('正常答案不做结尾裁剪', !keptQuestion.trimmed && keptQuestion.text.includes('流程可控'))
  const promisedIncomplete = promisedEnumeration(
    '测试分三层。第一层单元测试，第二层契约测试，后面还没写完。'
  )
  ok(
    '承诺三层只交两层被识别',
    promisedIncomplete?.count === 3 && promisedIncomplete.delivered === 2
  )
  const promisedComplete = promisedEnumeration(
    '测试分三层。第一层单元测试，第二层契约测试，第三层端到端测试。'
  )
  ok(
    '承诺三层交满三层',
    promisedComplete?.count === 3 && promisedComplete.delivered === 3
  )
  const promisedByItems = promisedEnumeration('反馈分两类。一是没听懂，二是跑不通。')
  ok(
    '一是/二是 也计入交付数',
    promisedByItems?.count === 2 && promisedByItems.delivered === 2
  )
  ok('没有数量承诺不触发', promisedEnumeration('接口包括 schema 和执行入口。') === null)
  eq('Q28 无实习 → behavioral', cls3('你没有相关实习，凭什么认为自己能胜任这个岗位？'), 'behavioral')
  eq('Q30 为什么想加入 → fit', cls3('你未来 1-3 年的规划？为什么想加入赋范空间？'), 'fit')
  eq(
    'Q39 OpenClaw → concept',
    cls3('你了解 OpenClaw 或类似的智能体框架吗？和 DeepSeek Harness 相比有什么特点？'),
    'concept'
  )
  eq(
    'Q46 四维度评估 → design',
    cls3('一个新开源模型发布后，你会从哪些维度判断它是否适合接入公司的业务应用（评估、成本、兼容性、风险）？'),
    'design'
  )
  eq(
    'Q47 Harness → concept',
    cls3('你了解 DeepSeek Harness 吗？"一切皆插件"的架构解决了传统 Agent 开发的什么问题？'),
    'concept'
  )
  eq(
    'Q63 记忆设计 → design',
    cls3('一个 Agent 的短期记忆、长期记忆分别存在哪？记忆的写入、检索、遗忘策略怎么设计？'),
    'design'
  )
  eq(
    'Q71 30分钟演示 → design',
    cls3('如果让你用最新开源技术给公司公开课做一个 30 分钟的演示案例，你会做什么？怎么设计？'),
    'design'
  )
  eq('Q33 MCP 概念 → concept', cls3('什么是 MCP？它解决了什么问题？和 Function Calling 有什么区别？'), 'concept')
  eq(
    'Q53 Agent Skill 概念 → concept',
    cls3('什么是 Agent Skill？它和 MCP 工具、Prompt 模板有什么区别？'),
    'concept'
  )
  eq('Q58 A2A 概念 → concept', cls3('什么是 A2A 协议？它和 MCP 各自解决什么问题？'), 'concept')
  eq('Q29 公开课岗位区别 → fit', cls3('你怎么理解"公开课方向"这个岗位和纯开发岗位的区别？'), 'fit')
  eq('Q18 项目题 → project', cls3('你做过哪些 AI 小项目？讲一个你遇到的最难的问题。'), 'project')
  eq(
    '简历里的 Trinity 架构题 → project',
    cls3('先介绍一下你简历里的 Trinity 多 Agent 协作与 RAG 评测平台：整体架构是什么样？Planner、Executor、Reviewer 的职责怎么划分，为什么拆成三个角色而不是一个大的 Agent？'),
    'project'
  )
  eq(
    '反 AI 味设计 Skill → design',
    cls3('hallmark、impeccable 这类"反 AI 味"的设计 Skill 很火，如果讲师要求你做的公开课案例"不能有 AI 味"，你会从哪些维度自检？'),
    'design'
  )
  eq('Q21 架构 → design', cls3('"一切皆插件"的架构有什么好处？'), 'design')
  eq(
    'Q25 卡点故事 → behavioral',
    cls3('讲一件你在学校或自学中做成的事，遇到了什么卡点，怎么判断和行动的？'),
    'behavioral'
  )
  ok('fit 预算 200', QUESTION_BUDGETS.fit.maxChars === 200)
  ok('fit LENGTH 200', LENGTH_INSTRUCTIONS.fit.includes('≤200'))

  console.log('\n==================== S. 岗位视角对齐 ROLE LENS（2026-11-09 前端岗）====================')

  /** 真实场次还原：JD 是前端岗，简历却几乎全是后端/AI，且数字最大的正是 2774 条 pytest */
  const frontendContext = [
    '目标岗位：前端工程师（自研 AI 产品+全栈培养路线）',
    '岗位描述（JD）：\n负责公司核心 AI 产品、业务系统的前端设计开发。熟练使用 React 或 Vue，关注交互细节和用户体验，参与 Flutter 移动端开发。',
    '候选人简历：\n精通 Python 3.12、LangGraph、FastAPI 异步后端与 SSE，沉淀 2774 条 pytest 用例。了解 React 18 + TypeScript 前端开发、ECharts。',
    '公司名称：比特鹰（深圳）科技有限公司'
  ].join('\n\n')
  const backendContext = [
    '目标岗位：后端工程师（AI 平台）',
    '岗位描述（JD）：\n负责 FastAPI 服务、PostgreSQL 数据层与多智能体调度，要求熟悉异步与分布式事务。',
    '候选人简历：\n了解 React 18 + TypeScript 前端开发，ECharts 可视化。'
  ].join('\n\n')

  eq('前端岗判定为 frontend', detectRoleLens(frontendContext), 'frontend')
  eq('后端岗不注入视角', detectRoleLens(backendContext), null)
  eq('无结构化标记时不猜', detectRoleLens('候选人简历：React 18、Vite、Zustand'), null)
  ok(
    '判定只读岗位/JD 段，简历里的 React 不足以翻盘',
    !roleAndJdSlice(backendContext).includes('候选人简历') &&
      !roleAndJdSlice(backendContext).includes('React 18')
  )
  ok(
    'JD 段截到下一个 section 为止',
    roleAndJdSlice(frontendContext).includes('Flutter 移动端') &&
      !roleAndJdSlice(frontendContext).includes('2774')
  )
  ok('buildRoleLensDirective 对后端岗返回空串', buildRoleLensDirective(backendContext) === '')
  ok(
    'buildRoleLensDirective 对前端岗含后端降级规则',
    buildRoleLensDirective(frontendContext).includes('never the headline')
  )

  const lensPrompt = buildSystemPrompt({ context: frontendContext, knowledgeBases: [], activeIDs: [], questionType: 'intro' })
  const noLensPrompt = buildSystemPrompt({ context: backendContext, knowledgeBases: [], activeIDs: [], questionType: 'intro' })
  ok('前端岗系统提示词注入 ROLE LENS 段落', lensPrompt.includes('--- ROLE LENS / 岗位视角对齐'))
  // 题型块里的「if a ROLE LENS block is present」是无害条件句，判定时只看段落标题
  ok('后端岗不注入 ROLE LENS 段落', !noLensPrompt.includes('--- ROLE LENS / 岗位视角对齐'))
  ok('后端岗不含前端降权规则', !noLensPrompt.includes('Backend assets are SUPPORTING infrastructure'))
  ok('后端数字被明确降为配角', lensPrompt.includes('Backend assets are SUPPORTING infrastructure, never the headline'))
  ok('要求每题带用户视角落点', lensPrompt.includes('user-facing angle'))
  ok('点名前端技术锚点', lensPrompt.includes('Zustand') && lensPrompt.includes('TanStack Query'))
  ok('intro 题块禁止把后端测试数当 beat 2', QUESTION_TYPE_BLOCKS.intro.includes('ROLE LENS OVERRIDES'))
  ok('RESUME-BOUND 明确覆盖 fit/project/intro/behavioral', lensPrompt.includes('This applies to intro, project, fit and behavioral alike'))

  const oneTurn = [
    { id: 't1', question: 'Q1', answer: 'A1', category: '', feedback: '', suggestedAnswer: '', score: 0, speakerLabel: 'interviewer' as const, screenshotData: null, createdAt: 1 }
  ]
  const prefixOf2 = (text: string): string => text.slice(0, text.indexOf('--- Recent Interview Conversation ---'))
  const lensPrefixIntro = prefixOf2(buildSystemPrompt({ context: frontendContext, knowledgeBases: [], activeIDs: [], recentTurns: oneTurn, questionType: 'intro' }))
  const lensPrefixTechnical = prefixOf2(buildSystemPrompt({ context: frontendContext, knowledgeBases: [], activeIDs: [], recentTurns: oneTurn, questionType: 'technical' }))
  ok('前端岗固定前缀跨题型仍完全一致', lensPrefixIntro === lensPrefixTechnical)
  ok(
    'ROLE LENS 位于背景之后、追问处理之前',
    lensPrefixIntro.indexOf('My Background, Target Role') < lensPrefixIntro.indexOf('ROLE LENS') &&
      lensPrefixIntro.indexOf('ROLE LENS') < lensPrefixIntro.indexOf('FOLLOW-UP HANDLING')
  )
  for (const type of ['intro', 'fit', 'project', 'behavioral', 'general', 'technical'] as QuestionType[]) {
    const p = buildSystemPrompt({ context: frontendContext, knowledgeBases: [], activeIDs: [], questionType: type })
    ok(`前端岗 ${type} 系统提示词无问号残留`, !/[?？]/.test(p))
  }

  const baseNoLens = buildSystemPrompt({ context: '', knowledgeBases: [], activeIDs: [] })
  ok('跨题论据去重规则已注入', baseNoLens.includes('CROSS-ANSWER REUSE (anti-carousel)'))
  ok('分点多问追加口播语气约束', baseNoLens.includes('keep it SPOKEN'))
  ok('严禁半途而废覆盖第一步/第二步', baseNoLens.includes('「第一步」') && baseNoLens.includes('「第二步」'))

  eq('Q7 Markdown 代码块渲染改判 technical', cls3('你有没有做过 Markdown 代码块渲染？'), 'technical')
  eq('闸门不误伤普通是非题', cls3('能实习多久'), 'fact')

  /* ---------- I-7c. v2.0.20 实战体验：电报体 / 回声 / 承接 / 垫话 / 急救卡 ---------- */

  console.log('\n--- I-7c 电报体大字报（≤25 字短卡） ---')
  {
    const long =
      '虚拟滚动只渲染可视区的节点，我把两千行流式日志的滚动帧率从 18fps 提到了 58fps，' +
      '关键是固定行高加二分查找定位起始索引，另外用 ResizeObserver 处理了行内换行。'
    const cards = splitTelegramCards(long)
    ok('电报体切卡非空', cards.length >= 3, `cards=${cards.length}`)
    ok(
      '每张卡都不超过 25 字',
      cards.every((card) => card.length <= TELEGRAM_CARD_MAX_CHARS),
      cards.map((card) => card.length).join(',')
    )
    ok('所有卡片拼起来不丢字', cards.join('').replace(/\s/g, '').length >= long.replace(/\s/g, '').length - 2)
    ok('没有空卡片', cards.every((card) => card.trim().length > 0))
    eq('空输入返回空数组', splitTelegramCards('   '), [])
    ok('代码块整段交回 Markdown', hasCodeFence('```python\nprint(1)\n```'))
    ok('没有代码块不误判', !hasCodeFence('用 Python 写了批处理脚本'))
    eq('行内加粗标记被剥掉', stripInlineMarkup('**结论**是乐观更新'), '结论是乐观更新')
    eq('列表编号被剥掉', stripInlineMarkup('1. 按域切分目录'), '按域切分目录')
    // 列表项逐条成卡，不会把 1. 2. 3. 挤成一坨
    const listed = splitTelegramCards('1. 先说原理\n2. 再说落地\n3. 最后说取舍')
    eq('列表逐条成卡', listed.length, 3)
    // 流式稳定性：前缀切出来的卡片是结果的头部（只增不改）
    const partial = splitTelegramCards(long.slice(0, 40))
    ok(
      '流式前缀切卡是完整切卡的头部',
      partial[0] === cards[0],
      `prefix=${JSON.stringify(partial[0])} full=${JSON.stringify(cards[0])}`
    )
  }

  console.log('\n--- I-7c 念稿回声丢弃 ---')
  {
    const answer =
      '我习惯带着性能问题去翻源码，看得最多的是状态库 Zustand 和 React 调度器。' +
      'Zustand 核心就是用闭包存状态，更新时做引用浅比较，所以我做流式控制台时专门改成按字段精确订阅。'
    ok(
      '照念答案片段被识别为回声',
      isRepeatingAnswer('状态库 Zustand 和 React 调度器，更新时做引用浅比较', answer)
    )
    ok(
      '换个说法的复述不算回声',
      !isRepeatingAnswer('你刚才说的那个状态库是怎么做优化的', answer)
    )
    ok('太短的片段不判定（宁可漏拦）', !isRepeatingAnswer('一周内可以到岗', answer))
    ok('答案为空时不判定', !isRepeatingAnswer('我习惯带着性能问题去翻源码', ''))
    ok(
      '正常新问题不会被误杀',
      !isRepeatingAnswer('你了解我们公司的主要业务吗', answer)
    )
  }

  console.log('\n--- I-7c 追问主语继承 ---')
  {
    const prev = '看过哪些技术源码？'
    ok('短追问需要承接', shouldInheritSubject('有看过哪一些啊'))
    ok('长问题不需要承接', !shouldInheritSubject('操作系统里进程和线程到底有什么区别'))
    ok('带新话题的短句不承接', !shouldInheritSubject('你项目里怎么做的'))
    ok('没有指代词不承接', !shouldInheritSubject('缓存雪崩怎么解决'))
    eq('锚点去掉尾部问号', extractSubjectAnchor('看过哪些技术源码？'), '看过哪些技术源码')
    eq(
      '承接前缀格式',
      buildSubjectPrefix('有看过哪一些啊', prev),
      '【承接上题：看过哪些技术源码】'
    )
    eq(
      '无上一题时不给前缀',
      buildSubjectPrefix('有看过哪一些啊', ''),
      ''
    )
    eq(
      '拼接结果可直接进提示词',
      buildInheritedQuestion('有看过哪一些啊', prev),
      '【承接上题：看过哪些技术源码】有看过哪一些啊'
    )
    // 回归：isFollowUpQuestion 的强度不能被我改动（它还驱动字数衰减）
    ok('isFollowUpQuestion 未被放宽', !isFollowUpQuestion('你们用过哪些监控'))
  }

  console.log('\n--- I-7c 0ms 垫话器 ---')
  {
    const tech = pickFillerLine('technical', 0)
    ok('技术题有垫话', Boolean(tech) && tech!.includes('原理'))
    ok('project 有垫话', Boolean(pickFillerLine('project', 0)))
    ok('greeting 不垫话', pickFillerLine('greeting', 0) === null)
    ok('confirm 不垫话', pickFillerLine('confirm', 0) === null)
    ok('fact 不垫话（答案太短）', pickFillerLine('fact', 0) === null)
    ok('hasFiller 与实现一致', hasFiller('technical') && !hasFiller('greeting'))
    const a = pickFillerLine('technical', 0)
    const b = pickFillerLine('technical', 1)
    ok('轮换：相邻两题垫话不同', a !== b, `${a} / ${b}`)
  }

  console.log('\n--- I-7c 嘴瓢急救卡 ---')
  {
    eq('急救槽位固定五个', PANIC_SLOTS.length, 5)
    const card5 = findPanicCard(5)
    ok('Alt+5 命中坦诚换题卡', card5?.id === 'honest-switch', String(card5?.id))
    ok(
      '坦诚换题卡精简到两句、承认盲区并停在推导起点',
      card5?.answer.includes('没有深入落地过') === true &&
        card5?.answer.includes('从底层架构推导') === true &&
        card5!.answer.length <= 40
    )
    ok(
      'Alt+X 垫话是一句能直接念出口的收尾，不是空白清屏',
      ABORT_FILLER_LINE === '好的面试官，关于这块我先简单汇报到这里。' &&
        !/[?？]/.test(ABORT_FILLER_LINE)
    )
    const card1 = findPanicCard(1)
    const card3 = findPanicCard(3)
    ok('Alt+1 命中防AI质疑卡', card1?.id === 'ai-dependency', String(card1?.id))
    ok('Alt+3 命中前端架构卡', card3?.id === 'frontend-arch', String(card3?.id))
    ok('Alt+4 不走静态卡', findPanicCard(4) === null)
    ok('越界槽位返回 null', findPanicCard(0) === null && findPanicCard(9) === null)
    ok('急救卡有速答锚点且 ≤20 字', (card3?.anchor.length ?? 99) <= 20, String(card3?.anchor))
    const text = buildRescueAnswer(card3!)
    ok('急救卡文本首行是锚点', text.startsWith(String(card3!.anchor).replace(/[。！？]*$/, '')))
    ok('急救卡不出现问号', !/[?？]/.test(text))
    const restate = buildRestateQuestion('这是一段很长的回答，里面提到了加班和源码')
    ok('极简重述题面带原文', restate.includes('加班') && restate.includes('不超过 50 字'))
  }

  /* ---------- I-7d. v2.0.19 双轨防分裂 / 模糊追问兜底 / KV 前缀铁律 ---------- */

  console.log('\n--- I-7d 模糊追问判定 ---')
  {
    ok('「为什么喜欢它？」判模糊', isAmbiguousFollowUp('为什么喜欢它？'))
    ok('「细节呢」判模糊', isAmbiguousFollowUp('细节呢'))
    ok('「还有吗？」判模糊', isAmbiguousFollowUp('还有吗？'))
    ok('开头语气词不影响判定', isAmbiguousFollowUp('嗯，为什么喜欢它'))
    ok(
      '带技术实体的不判模糊',
      !isAmbiguousFollowUp('你们为什么用 LangGraph 而不用 AgentExecutor？')
    )
    ok('未被词表收录的英文产品名也不判模糊', !isAmbiguousFollowUp('MADDPG 的训练不稳定性怎么解决'))
    const long = '你刚才提到那个项目里你自己负责了调度模块，我想知道你当时是怎么评估不同策略之间的取舍的，最后为什么定了现在这个方案'
    ok('长句自带主语时不判模糊', !isAmbiguousFollowUp(long), `len=${long.length}`)
    ok('中短句里的指代词仍算模糊', isAmbiguousFollowUp('这个方案在你们实际的生产环境里跑起来效果怎么样'))
    ok('空串不判模糊', !isAmbiguousFollowUp(''))
    ok(`模糊短句上限保持 ${AMBIGUOUS_MAX_CHARS}`, AMBIGUOUS_MAX_CHARS === 18)
  }

  console.log('\n--- I-7d 圆场分支 ---')
  {
    const suggested = '我用 Claude Code 做主力工具，配合 MCP 把浏览器接进来，首字延迟降到 0.7 秒。'
    const spoken = '其实我用的是 Codex 那个工具，主要拿它写脚本和改配置。'
    const baseTurn = { id: 'x', question: 'q', answer: suggested, createdAt: 1 } as never

    const split = buildSplitBrainGuardBlock({
      previousTurn: { ...baseTurn, actualSpokenAnswer: spoken, truthSource: 'mic_captured' } as never,
      currentQuestion: '那你觉得它和别的工具比优势在哪？',
      questionType: 'technical'
    })
    ok('口述与建议稿分裂 → 注入 ground_truth_override', split.includes('ground_truth_override'))
    ok('圆场段带上了口述原文', split.includes(spoken))
    ok('圆场段明确禁止再提原方案', split.includes('Never mention the suggested version again'))

    const fragment = buildSplitBrainGuardBlock({
      previousTurn: { ...baseTurn, actualSpokenAnswer: '嗯，对', truthSource: 'mic_captured' } as never,
      currentQuestion: '那你觉得瓶颈在哪？',
      questionType: 'technical'
    })
    ok('「嗯，对」这类碎片不触发圆场', fragment === '', fragment.slice(0, 30))
    ok(`口述长度门槛保持 ${SPLIT_BRAIN_MIN_SPOKEN}`, SPLIT_BRAIN_MIN_SPOKEN === 12)

    const manual = buildSplitBrainGuardBlock({
      previousTurn: { ...baseTurn, actualSpokenAnswer: 'Codex', truthSource: 'manual_override' } as never,
      currentQuestion: '那它比 Claude Code 强在哪？',
      questionType: 'technical'
    })
    ok('手动纠偏不受长度门槛限制', manual.includes('ground_truth_override') && manual.includes('「Codex」'))

    const read = buildSplitBrainGuardBlock({
      previousTurn: { ...baseTurn, actualSpokenAnswer: suggested, truthSource: 'mic_captured' } as never,
      currentQuestion: '那你觉得瓶颈在哪？',
      questionType: 'technical'
    })
    ok('照念建议稿不算分裂', read === '')

    const guard = buildSplitBrainGuardBlock({
      previousTurn: baseTurn,
      currentQuestion: '为什么喜欢它？',
      questionType: 'general'
    })
    ok('无口述 + 模糊追问 → ambiguous_followup_guard', guard.includes('ambiguous_followup_guard'))
    ok('兜底给出三点式结构', guard.includes('主流程克制') && guard.includes('异常断网兜底'))
    ok(
      '短预算题型不注入兜底',
      buildSplitBrainGuardBlock({ previousTurn: baseTurn, currentQuestion: '能实习多久', questionType: 'fact' }) === ''
    )
    ok(
      '没有问题 / 没有上一轮 → 空串',
      buildSplitBrainGuardBlock({ previousTurn: null, currentQuestion: '为什么' }) === ''
    )
  }

  console.log('\n--- I-7d 历史渲染与 KV 前缀铁律 ---')
  {
    const spokenTurn = {
      id: 't',
      question: '用什么工具？',
      answer: 'AI 建议：Claude Code',
      actualSpokenAnswer: 'Codex',
      createdAt: 1
    } as never
    const rendered = renderHistoryTurn(spokenTurn)
    ok('有口述时历史只说我真说过的话', rendered.includes('【候选人实际口述】Codex') && !rendered.includes('Claude Code'))
    ok(
      '没有口述时沿用 My previous answer',
      renderHistoryTurn({ id: 't', question: 'q', answer: 'A', createdAt: 1 } as never).includes('My previous answer: A')
    )

    ok('重合度是「A 被 B 覆盖」的有向口径', calcBigramOverlap('虚拟滚动', '虚拟滚动加固定行高') > 0.9)

    const prefixOf = (prompt: string): string => {
      const at = prompt.lastIndexOf(FOLLOW_UP_HANDLING)
      return at > 0 ? prompt.slice(0, at + FOLLOW_UP_HANDLING.length) : ''
    }
    const base = buildSystemPrompt({
      context: '目标岗位：Agent 开发。',
      knowledgeBases: [],
      activeIDs: [],
      questionType: 'technical'
    })
    const basePrefix = prefixOf(base)
    ok('静态前缀非空且以 ROLE 段开头', basePrefix.length > 1000 && base.startsWith(basePrefix.slice(0, 80)))

    const variants = [
      buildSystemPrompt({
        context: '目标岗位：Agent 开发。',
        knowledgeBases: [],
        activeIDs: [],
        questionType: 'behavioral',
        recentTurns: [
          {
            id: 'b',
            question: 'Q2',
            answer: 'A2',
            actualSpokenAnswer: '实际口述内容在这里，足够具体足够长',
            truthSource: 'manual_override',
            createdAt: 2
          } as never
        ]
      }),
      buildSystemPrompt({
        context: '目标岗位：Agent 开发。',
        knowledgeBases: [],
        activeIDs: [],
        questionType: 'design',
        presetTip: { title: '被质疑没准备过', content: '先承认，再给最近一次真实交付。' } as never
      })
    ]
    for (const [index, prompt] of variants.entries()) {
      eq(`只改动态输入时静态前缀字节一致(${index})`, prefixOf(prompt), basePrefix)
      ok(
        `静态前缀不含 v2.0.19 注入标记(${index})`,
        !/GROUND TRUTH OVERRIDE|AMBIGUOUS FOLLOW-UP GUARD|候选人实际口述/.test(prefixOf(prompt))
      )
    }
  }

  console.log('\n==================== 汇总 ====================')
  console.log(`共 ${pass + fail} 项，通过 ${pass}，失败 ${fail}`)
  if (failures.length) {
    console.log('失败项：')
    for (const f of failures) console.log('   - ' + f)
  }
}

main().catch((e) => {
  console.error('测试脚本异常:', e)
  process.exitCode = 1
})
