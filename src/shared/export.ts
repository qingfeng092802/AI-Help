/**
 * 面试记录导出 —— 纯格式化逻辑。
 *
 * 放在 shared 里有两个原因：
 *  1. 不依赖 Electron，可以直接单测（`_qa/unit/tests.ts`）；
 *  2. 主进程只负责「选路径 + 复制截图 + 写文件」，内容长什么样全在这里，
 *     以后要加 HTML / docx 只改这一个文件。
 */

import type { ConversationTurn, InterviewSession } from './types'
import { averageAnsweredScore, DIMENSION_MAX, MOCK_DIMENSIONS, scoreBand } from './mock'
import { formatAnswerOutline } from './answerOutline'
import { sanitizeInterviewContext } from './contextSanitizer'

export type ExportFormat = 'md' | 'txt' | 'json'

export interface ExportFormatMeta {
  id: ExportFormat
  label: string
  ext: string
  hint: string
}

export const EXPORT_FORMATS: ExportFormatMeta[] = [
  { id: 'md', label: 'Markdown', ext: '.md', hint: '带标题层级，截图一并导出' },
  { id: 'txt', label: '纯文本', ext: '.txt', hint: '无格式，适合直接粘贴' },
  { id: 'json', label: 'JSON', ext: '.json', hint: '原始结构，便于二次处理' }
]

/** 导出结果：主进程回给渲染进程的形状 */
export interface ExportSessionResult {
  ok: boolean
  /** 用户在保存对话框里点了取消 */
  canceled?: boolean
  /** 实际写出的文件绝对路径 */
  path?: string
  /** 一并导出的截图张数 */
  shots?: number
  error?: string
}

/** 截图计划：turnId → 导出目录内的文件名 */
export interface ExportScreenshotPlan {
  names: Record<string, string>
  /** 相对导出文件的子目录名（如 `面试记录-20261019-1340.assets`） */
  assetsDir: string
}

export interface BuildExportOptions {
  plan?: ExportScreenshotPlan | null
  /** 便于测试固定时间 */
  exportedAt?: number
}

const pad = (value: number): string => String(value).padStart(2, '0')

export function formatDateTime(ts: number): string {
  const d = new Date(ts)
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  )
}

export function formatClock(ts: number): string {
  const d = new Date(ts)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** `16 分 24 秒` / `1 小时 02 分` / `48 秒` */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 秒'
  const total = Math.round(ms / 1000)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) return `${hours} 小时 ${pad(minutes)} 分`
  if (minutes > 0) return `${minutes} 分 ${pad(seconds)} 秒`
  return `${seconds} 秒`
}

/**
 * 文件名消毒。
 *
 * Windows 上这几个字符会让创建文件直接失败；结尾的点和空格会被系统悄悄吞掉，
 * 于是「导出成功」但名字和预期不一样。长度也要压住——整个路径超过 260 字符时
 * 深目录会写不进去。
 */
export function sanitizeFileName(name: string, fallback = '面试记录'): string {
  const cleaned = String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '')
    .slice(0, 60)
  return cleaned || fallback
}

export function buildExportFileName(
  session: Pick<InterviewSession, 'title'>,
  format: ExportFormat,
  now = Date.now()
): string {
  const meta = EXPORT_FORMATS.find((item) => item.id === format) ?? EXPORT_FORMATS[0]
  const d = new Date(now)
  const stamp =
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `-${pad(d.getHours())}${pad(d.getMinutes())}`
  return `${sanitizeFileName(session.title)}-${stamp}${meta.ext}`
}

/** 按时间正序 —— 数据库里就是有序的，但导出不该依赖这个隐含约定 */
export function orderedTurns(session: InterviewSession): ConversationTurn[] {
  return [...session.turns].sort((a, b) => a.createdAt - b.createdAt)
}

function kindLabel(kind: InterviewSession['kind']): string {
  return kind === 'mock' ? '模拟面试' : '正式面试'
}

/** Markdown 表格单元格里不能出现裸 `|` */
const cell = (text: string): string => String(text ?? '').replace(/\|/g, '\\|') || '—'

function shotRef(plan: ExportScreenshotPlan | null | undefined, turnId: string): string | null {
  const name = plan?.names[turnId]
  if (!name) return null
  return plan?.assetsDir ? `${plan.assetsDir}/${name}` : name
}

/**
 * 模拟面试的评分总览。
 *
 * 正式面试没有评分，这段必须整块不出现 —— 否则导出文件里会多出一堆
 * 「0 / 100」「基本没答到」的噪音，用户会以为记录坏了。
 *
 * 总分优先用会话上落库的 `overallScore`（那是模型按整场给的），
 * 缺失时退回逐题平均，避免老数据导出成「未评分」。
 */
function buildMockScoreSection(
  session: InterviewSession,
  turns: ConversationTurn[]
): string[] {
  const scored = turns.filter((turn) => turn.answer.trim().length > 0 && turn.score > 0)
  const overall = session.overallScore || averageAnsweredScore(turns)
  const lines: string[] = []

  lines.push('## 评分总览')
  lines.push('')
  if (overall > 0) {
    lines.push(`**${overall} / 100** · ${scoreBand(overall).label}`)
  } else {
    lines.push('_尚未评分_')
  }
  lines.push('')
  lines.push(`已评分 ${scored.length} / ${turns.length} 题`)
  lines.push('')

  // 四维平均：只统计有分项数据的题，老数据没有 dimensions 就整段跳过
  const withDims = turns.filter((turn) => turn.dimensions)
  if (withDims.length > 0) {
    lines.push('| 维度 | 平均 |')
    lines.push('| --- | --- |')
    for (const dimension of MOCK_DIMENSIONS) {
      const sum = withDims.reduce((acc, turn) => acc + (turn.dimensions?.[dimension.key] ?? 0), 0)
      const avg = Math.round((sum / withDims.length) * 10) / 10
      lines.push(`| ${dimension.label} | ${avg} / ${DIMENSION_MAX} |`)
    }
    lines.push('')
  }

  if (session.summaryFeedback.trim()) {
    lines.push('**总评**')
    lines.push('')
    lines.push(session.summaryFeedback.trim())
    lines.push('')
  }
  if (session.strengthsText.trim()) {
    lines.push('**强项**')
    lines.push('')
    lines.push(session.strengthsText.trim())
    lines.push('')
  }
  if (session.improvementsText.trim()) {
    lines.push('**待改进**')
    lines.push('')
    lines.push(session.improvementsText.trim())
    lines.push('')
  }

  return lines
}

/**
 * 复盘清单的提示要点。
 *
 * 原来是「取回答的第一句」：导出后每一题都是「我是陈延，26届本科……」
 * 这种开场白，既不是提纲也没有提示作用。现在改成三段式提纲
 * （结论 / 动作 / 结果），由 `buildAnswerOutline` 从答案里挑句子再压缩。
 *
 * 知识库条目如果自带 `cuePoints`，直接用它——人工写的提纲永远比机器抽的准。
 */
function cueLine(turn: ConversationTurn): string {
  return formatAnswerOutline(turn.answer, turn.cuePoints ?? null)
}

function buildMarkdown(session: InterviewSession, options: BuildExportOptions): string {
  const turns = orderedTurns(session)
  const exportedAt = options.exportedAt ?? Date.now()
  const endedAt = session.endedAt ?? null
  const duration = endedAt ? formatDuration(endedAt - session.startedAt) : '（未正常结束）'

  const lines: string[] = []
  lines.push(`# ${session.title || '未命名面试'}`)
  lines.push('')
  lines.push(`> 导出自 InterviewAssistant · ${formatDateTime(exportedAt)}`)
  lines.push('')
  lines.push('| 项目 | 内容 |')
  lines.push('| --- | --- |')
  lines.push(`| 岗位 | ${cell(session.role)} |`)
  lines.push(`| 类型 | ${kindLabel(session.kind)} |`)
  lines.push(`| 开始 | ${formatDateTime(session.startedAt)} |`)
  lines.push(
    `| 结束 | ${endedAt ? `${formatDateTime(endedAt)}（用时 ${duration}）` : duration} |`
  )
  lines.push(`| 题目数 | ${turns.length} |`)
  lines.push('')

  if (session.kind === 'mock') {
    lines.push(...buildMockScoreSection(session, turns))
  }

  /**
   * 背景里的 Prompt 残留要在这里再洗一次。
   *
   * 新会话在 `buildInterviewContext` 就已经洗过，但老会话（以及用户手工
   * 粘进草稿的）绕过那道；导出文件是要发出去/存档的，带着
   * 「根据这个jd出二十到面试题」比缺一段 JD 更糟。
   */
  const context = sanitizeInterviewContext(session.context).trim()
  if (context) {
    lines.push('## 面试背景')
    lines.push('')
    lines.push(context)
    lines.push('')
  }

  lines.push('---')
  lines.push('')

  if (turns.length > 0) {
    lines.push('## 复盘清单')
    lines.push('')
    turns.forEach((turn, index) => {
      const status = turn.kbMatched ? '已命中知识库' : '未命中知识库'
      lines.push(`- 第 ${index + 1} 题（${status}）：${turn.question.trim() || '（无问题文本）'}`)
      lines.push(`  - 提示要点：${cueLine(turn)}`)
    })
    lines.push('')
  }

  if ((session.candidateTranscripts ?? []).length > 0) {
    lines.push('## 候选人自述（已忽略，AI 未作答）')
    lines.push('')
    for (const item of session.candidateTranscripts ?? []) {
      lines.push(`- ${item.text}`)
    }
    lines.push('')
  }

  if (turns.length === 0) {
    lines.push('_这场面试没有记录到问答内容。_')
    lines.push('')
    return lines.join('\n')
  }

  turns.forEach((turn, index) => {
    lines.push(`## 第 ${index + 1} 题 · ${formatClock(turn.createdAt)}`)
    lines.push('')
    lines.push('**问题**')
    lines.push('')
    lines.push(turn.question.trim() || '（无问题文本）')
    lines.push('')
    lines.push('**回答**')
    lines.push('')
    lines.push(turn.answer.trim() || '（无回答）')
    lines.push('')

    if (turn.shadowCorrection) {
      lines.push(
        `**ASR 疑似错词** ${turn.shadowCorrection.original} → ${turn.shadowCorrection.corrected}（仅记录，未改动原文）`
      )
      lines.push('')
    }

    if (turn.supersededAnswers?.length) {
      lines.push('**上一版回答（已被热键重答覆盖）**')
      lines.push('')
      for (const previous of turn.supersededAnswers) {
        const quoted = previous
          .trim()
          .split(/\r?\n/)
          .map((line) => `> ${line}`)
          .join('\n')
        lines.push(quoted)
        lines.push('')
      }
    }

    const ref = shotRef(options.plan, turn.id)
    if (ref) {
      lines.push(`![第 ${index + 1} 题截图](${ref})`)
      lines.push('')
    }

    // 正式面试没有评分，这一段只在模拟面试里出现
    if (session.kind === 'mock' && turn.answer.trim()) {
      const dims = turn.dimensions
      if (turn.score > 0) {
        lines.push(`**得分** ${turn.score} / 100 · ${scoreBand(turn.score).label}`)
        lines.push('')
      }
      if (dims) {
        lines.push(
          MOCK_DIMENSIONS.map((d) => `${d.label} ${dims[d.key] ?? 0}/${DIMENSION_MAX}`).join(' · ')
        )
        lines.push('')
      }
      if (turn.feedback.trim()) {
        lines.push('**点评**')
        lines.push('')
        lines.push(turn.feedback.trim())
        lines.push('')
      }
      if (turn.suggestedAnswer.trim()) {
        lines.push('**示范答案**')
        lines.push('')
        lines.push(turn.suggestedAnswer.trim())
        lines.push('')
      }
    }
  })

  return lines.join('\n')
}

function buildText(session: InterviewSession, options: BuildExportOptions): string {
  const turns = orderedTurns(session)
  const exportedAt = options.exportedAt ?? Date.now()
  const endedAt = session.endedAt ?? null
  const duration = endedAt ? formatDuration(endedAt - session.startedAt) : '（未正常结束）'
  const rule = '='.repeat(48)
  const thin = '-'.repeat(48)

  const lines: string[] = []
  lines.push(`面试记录 · ${session.title || '未命名面试'}`)
  lines.push(rule)
  lines.push(`岗位：${session.role || '未填写'}`)
  lines.push(`类型：${kindLabel(session.kind)}`)
  lines.push(`开始：${formatDateTime(session.startedAt)}`)
  lines.push(`结束：${endedAt ? `${formatDateTime(endedAt)}（用时 ${duration}）` : duration}`)
  lines.push(`题目数：${turns.length}`)
  lines.push(`导出时间：${formatDateTime(exportedAt)}`)

  const context = sanitizeInterviewContext(session.context).trim()
  if (context) {
    lines.push('')
    lines.push('【面试背景】')
    lines.push(context)
  }

  if (turns.length > 0) {
    lines.push('')
    lines.push('【复盘清单】')
    turns.forEach((turn, index) => {
      lines.push(
        `${index + 1}. [${turn.kbMatched ? '已命中' : '未命中'}] ${turn.question.trim() || '（无问题文本）'}`
      )
      lines.push(`   要点：${cueLine(turn)}`)
    })
  }

  if ((session.candidateTranscripts ?? []).length > 0) {
    lines.push('')
    lines.push('【候选人自述（已忽略）】')
    for (const item of session.candidateTranscripts ?? []) lines.push(item.text)
  }

  if (turns.length === 0) {
    lines.push('')
    lines.push('这场面试没有记录到问答内容。')
    return lines.join('\n')
  }

  turns.forEach((turn, index) => {
    lines.push('')
    lines.push(thin)
    lines.push(`第 ${index + 1} 题 · ${formatClock(turn.createdAt)}`)
    lines.push('')
    lines.push('【问题】')
    lines.push(turn.question.trim() || '（无问题文本）')
    lines.push('')
    lines.push('【回答】')
    lines.push(turn.answer.trim() || '（无回答）')
    if (turn.shadowCorrection) {
      lines.push('')
      lines.push(
        `[ASR 疑似错词] ${turn.shadowCorrection.original} → ${turn.shadowCorrection.corrected}（仅记录，未改动原文）`
      )
    }

    if (turn.supersededAnswers?.length) {
      lines.push('')
      lines.push('【上一版回答（已被覆盖）】')
      for (const previous of turn.supersededAnswers) lines.push(previous.trim())
    }

    const ref = shotRef(options.plan, turn.id)
    if (ref) {
      lines.push('')
      lines.push(`[截图：${ref}]`)
    }
  })

  return lines.join('\n')
}

function buildJson(session: InterviewSession, options: BuildExportOptions): string {
  const turns = orderedTurns(session)
  const endedAt = session.endedAt ?? null
  const payload = {
    schemaVersion: 1,
    exportedAt: options.exportedAt ?? Date.now(),
    session: {
      id: session.id,
      title: session.title,
      role: session.role,
      kind: session.kind,
      context: sanitizeInterviewContext(session.context),
      startedAt: session.startedAt,
      endedAt,
      durationMs: endedAt ? endedAt - session.startedAt : null,
      overallScore: session.overallScore,
      summaryFeedback: session.summaryFeedback,
      strengthsText: session.strengthsText,
      improvementsText: session.improvementsText,
      candidateTranscripts: session.candidateTranscripts ?? [],
      turnCount: turns.length,
      turns: turns.map((turn, index) => ({
        index: index + 1,
        id: turn.id,
        question: turn.question,
        answer: turn.answer,
        category: turn.category,
        score: turn.score,
        /**
         * 点评与示范答案必须带上：JSON 是「以后能重新导入/二次分析」的格式，
         * 只存分数等于把模型给的整段反馈扔掉，导出来还不如截图。
         * 正式面试这两个字段是空串，保持字段存在以便下游统一处理。
         */
        feedback: turn.feedback,
        /** 复盘提纲（三段式）；老数据没有这个字段，导出时由回答正文现算 */
        cuePoints: turn.cuePoints ?? null,
        suggestedAnswer: turn.suggestedAnswer,
        /** 被热键重答覆盖掉的旧答案（最多 1 条） */
        supersededAnswers: turn.supersededAnswers ?? [],
        /** 四维分项；正式面试没有评分，为 null */
        dimensions: turn.dimensions ?? null,
        speakerLabel: turn.speakerLabel,
        kbMatched: turn.kbMatched ?? null,
        kbImported: turn.kbImported ?? null,
        shadowCorrection: turn.shadowCorrection ?? null,
        createdAt: turn.createdAt,
        // 只给导出目录内的相对路径，绝不把 base64 写进 JSON
        screenshot: shotRef(options.plan, turn.id)
      }))
    }
  }
  return `${JSON.stringify(payload, null, 2)}\n`
}

export function buildExportContent(
  session: InterviewSession,
  format: ExportFormat,
  options: BuildExportOptions = {}
): string {
  if (format === 'txt') return buildText(session, options)
  if (format === 'json') return buildJson(session, options)
  return buildMarkdown(session, options)
}
