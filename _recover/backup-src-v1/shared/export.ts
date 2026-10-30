/**
 * 面试记录导出 —— 纯格式化逻辑。
 *
 * 放在 shared 里有两个原因：
 *  1. 不依赖 Electron，可以直接单测（`_qa/unit/tests.ts`）；
 *  2. 主进程只负责「选路径 + 复制截图 + 写文件」，内容长什么样全在这里，
 *     以后要加 HTML / docx 只改这一个文件。
 */

import type { ConversationTurn, InterviewSession } from './types'
import { averageAnsweredScore, scoreBand } from './mock'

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

/** 总评里的强项 / 待改进是换行拼接的多条，导出时拆回列表 */
function splitLines(text: string): string[] {
  return String(text ?? '')
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
}

/**
 * 模拟面试的「评分总览」段。
 *
 * 只有模拟面试才输出：正式面试是「帮候选人答题」，本来就没有分数，
 * 硬加一段「总分 0 / 未评分」只会让人以为出了问题。
 * 总分取会话上的 `overallScore`，没生成过总评就退回逐题平均——
 * 用户中途退出时也该能看到自己已经答的那几题值多少分。
 */
function buildMarkdownScoreBlock(
  session: InterviewSession,
  turns: ConversationTurn[]
): string[] {
  if (session.kind !== 'mock') return []

  const scored = turns.filter((turn) => turn.answer.trim() && turn.score > 0)
  const overall = session.overallScore || averageAnsweredScore(turns)
  if (overall <= 0 && !session.summaryFeedback.trim()) return []

  const lines: string[] = []
  lines.push('## 评分总览')
  lines.push('')
  lines.push('| 项目 | 内容 |')
  lines.push('| --- | --- |')
  lines.push(
    `| 总分 | ${overall > 0 ? `${overall} / 100（${scoreBand(overall).label}）` : '未评分'} |`
  )
  lines.push(`| 已作答 | ${scored.length} / ${turns.length} 题 |`)
  lines.push('')

  if (session.summaryFeedback.trim()) {
    lines.push(session.summaryFeedback.trim())
    lines.push('')
  }

  const strengths = splitLines(session.strengthsText)
  if (strengths.length > 0) {
    lines.push('**强项**')
    lines.push('')
    for (const item of strengths) lines.push(`- ${item}`)
    lines.push('')
  }

  const improvements = splitLines(session.improvementsText)
  if (improvements.length > 0) {
    lines.push('**待改进**')
    lines.push('')
    for (const item of improvements) lines.push(`- ${item}`)
    lines.push('')
  }

  return lines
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

  if (session.context.trim()) {
    lines.push('## 面试背景')
    lines.push('')
    lines.push(session.context.trim())
    lines.push('')
  }

  const scoreBlock = buildMarkdownScoreBlock(session, turns)
  if (scoreBlock.length > 0) {
    lines.push(...scoreBlock)
  }

  lines.push('---')
  lines.push('')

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

    // 模拟面试才有分数与点评；正式面试的 turn 上这些字段恒为空，不占版面
    if (turn.score > 0) {
      lines.push(`**得分**：${turn.score} / 100（${scoreBand(turn.score).label}）`)
      lines.push('')
    }
    if (turn.feedback.trim()) {
      lines.push('**点评**')
      lines.push('')
      lines.push(turn.feedback.trim())
      lines.push('')
    }
    if (turn.suggestedAnswer.trim()) {
      lines.push('**可以这样说**')
      lines.push('')
      lines.push(turn.suggestedAnswer.trim())
      lines.push('')
    }

    const ref = shotRef(options.plan, turn.id)
    if (ref) {
      lines.push(`![第 ${index + 1} 题截图](${ref})`)
      lines.push('')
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

  if (session.context.trim()) {
    lines.push('')
    lines.push('【面试背景】')
    lines.push(session.context.trim())
  }

  if (session.kind === 'mock') {
    const scored = turns.filter((turn) => turn.answer.trim() && turn.score > 0)
    const overall = session.overallScore || averageAnsweredScore(turns)
    if (overall > 0 || session.summaryFeedback.trim()) {
      lines.push('')
      lines.push('【评分总览】')
      lines.push(`总分：${overall > 0 ? `${overall} / 100（${scoreBand(overall).label}）` : '未评分'}`)
      lines.push(`已作答：${scored.length} / ${turns.length} 题`)
      if (session.summaryFeedback.trim()) {
        lines.push('')
        lines.push(session.summaryFeedback.trim())
      }
      const strengths = splitLines(session.strengthsText)
      if (strengths.length > 0) {
        lines.push('')
        lines.push('强项：')
        for (const item of strengths) lines.push(`  - ${item}`)
      }
      const improvements = splitLines(session.improvementsText)
      if (improvements.length > 0) {
        lines.push('')
        lines.push('待改进：')
        for (const item of improvements) lines.push(`  - ${item}`)
      }
    }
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

    if (turn.score > 0) {
      lines.push('')
      lines.push(`【得分】${turn.score} / 100（${scoreBand(turn.score).label}）`)
    }
    if (turn.feedback.trim()) {
      lines.push('')
      lines.push('【点评】')
      lines.push(turn.feedback.trim())
    }
    if (turn.suggestedAnswer.trim()) {
      lines.push('')
      lines.push('【可以这样说】')
      lines.push(turn.suggestedAnswer.trim())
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
      context: session.context,
      startedAt: session.startedAt,
      endedAt,
      durationMs: endedAt ? endedAt - session.startedAt : null,
      overallScore: session.overallScore,
      summaryFeedback: session.summaryFeedback,
      strengthsText: session.strengthsText,
      improvementsText: session.improvementsText,
      turnCount: turns.length,
      turns: turns.map((turn, index) => ({
        index: index + 1,
        id: turn.id,
        question: turn.question,
        answer: turn.answer,
        category: turn.category,
        score: turn.score,
        /** 模拟面试的教练输出；正式面试为空串，导出结构保持统一 */
        feedback: turn.feedback,
        suggestedAnswer: turn.suggestedAnswer,
        dimensions: turn.dimensions ?? null,
        speakerLabel: turn.speakerLabel,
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
