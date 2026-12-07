/**
 * Prompt 版本路由器（策略模式）。
 *
 * 三轨并行，互不覆盖：
 *   A = v232   —— 当前主干静态前缀版（PREFIX_LENGTH 17114，行为与原 `prompts.ts` 逐字一致）
 *   B = vDSH   —— 上一版实测 7.92 分的对话式精简版（源自 tag v2.0.30）
 *   C = vGemini—— Gemini 精简 + 锚点重构版（静态前缀只留五块，题型块自带锚点）
 *
 * 选择方式：环境变量 `IA_PROMPT_VERSION`（A / B / C，缺省 A，非法值回落 A）。
 * 只在**模块加载时**读一次 —— 换版本必须重启进程，不要在运行中改环境变量。
 *
 * 为什么不在运行时按请求切换：
 * 系统提示词是 KV Cache 的前缀。同一进程里允许前缀在两套字节间来回跳，
 * 等于每题都把上游缓存打穿一次；而且 `QUESTION_TYPE_BLOCKS` 这类常量会被
 * 上层缓存引用，运行期换值会让旧引用与新值打架。版本是启动期决策。
 *
 * 纯 OR 的版本无关部分（知识库装配、历史渲染、mock/公司调研/截图提示词、
 * 字数常量）继续由 v232 提供：它们不含口播风格规则，三轨共用一份实现，
 * 免得同一处 bug 要改三次。
 */

import type { QuestionType } from '../../shared/promptTypes'
import * as v232 from './prompts/v232'
import * as vDSH from './prompts/vDSH'
import * as vGemini from './prompts/vGemini'
import { PROMPT_VERSION, resolvePromptVersion } from './prompts/router-env'
import type { PromptVersion } from './prompts/router-env'

export { PROMPT_VERSION, resolvePromptVersion }
export type { PromptVersion }

interface PromptTrack {
  ROLE_AND_FORMAT: string
  QUESTION_TYPE_BLOCKS: Record<QuestionType, string>
  FOLLOW_UP_HANDLING: string
  /** B 版（v2.0.30 血统）没有独立结论行，缺省空串 */
  FIRST_SENTENCE_CONCLUSION_LINE?: string
  ORAL_FORMAT_LINE: string
  FACT_LOCK_BLOCK: string
  buildRoleLensDirective: (context: string) => string
  buildSystemPrompt: typeof v232.buildSystemPrompt
  buildQuestionPrompt: typeof v232.buildQuestionPrompt
  buildAskBackDirective: (rawText: string) => string
}

const TRACKS: Record<PromptVersion, PromptTrack> = {
  A: v232,
  B: vDSH,
  C: vGemini
}

const active: PromptTrack = TRACKS[PROMPT_VERSION]

/* ---- 随版本走的规则与装配函数 ---- */
export const ROLE_AND_FORMAT: string = active.ROLE_AND_FORMAT
export const QUESTION_TYPE_BLOCKS: Record<QuestionType, string> = active.QUESTION_TYPE_BLOCKS
export const FOLLOW_UP_HANDLING: string = active.FOLLOW_UP_HANDLING
export const FIRST_SENTENCE_CONCLUSION_LINE: string = active.FIRST_SENTENCE_CONCLUSION_LINE ?? ''
export const ORAL_FORMAT_LINE: string = active.ORAL_FORMAT_LINE
export const FACT_LOCK_BLOCK: string = active.FACT_LOCK_BLOCK
export const buildRoleLensDirective = active.buildRoleLensDirective
export const buildSystemPrompt = active.buildSystemPrompt
export const buildQuestionPrompt = active.buildQuestionPrompt
export const buildAskBackDirective = active.buildAskBackDirective

/* ---- 与版本无关的公共设施（统一出 v232 一份实现） ---- */
export {
  DEFAULT_KB_LIMITS,
  DYNAMIC_RESERVE_CHARS,
  INTRO_KB_FLOOR,
  PROMPT_CHAR_BUDGET,
  SPLIT_BRAIN_MIN_SPOKEN,
  SPLIT_BRAIN_OVERLAP_MIN_CHARS,
  SPLIT_BRAIN_OVERLAP_THRESHOLD,
  buildBoundedKnowledgeBaseSection,
  buildCompanyResearchSystemPrompt,
  buildMockFeedbackSystemPrompt,
  buildMockFollowupSystemPrompt,
  buildMockQuestionSystemPrompt,
  buildMockSummarySystemPrompt,
  buildSelfIntroPrompt,
  buildSplitBrainGuardBlock,
  buildStructuredTechnicalSystemPrompt,
  detectPrimaryCodeLanguage,
  isAlgorithmQuestion,
  knowledgeBaseText,
  knowledgeBaseTextWithStats,
  renderHistoryTurn
} from './prompts/v232'

export type {
  KbTruncationInfo,
  KnowledgeBaseLimits,
  KnowledgeBaseTextStats
} from './prompts/v232'