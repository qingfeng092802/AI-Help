/**
 * 内置资料（presets）的解析、摘要与行为面段落选择。
 *
 * 文件随安装包放在 `resources/presets/`，主进程启动时读取；
 * 这里只做纯字符串处理，不 import fs / Electron，便于 Node 单测直接覆盖。
 */

export type PresetKind = 'self-intro' | 'interview-tips'

export const SELF_INTRO_PRESET_ID = 'preset:self-intro'
export const INTERVIEW_TIPS_PRESET_ID = 'preset:interview-tips'

/** 资料正文里出现这个标记时，视为「尚未填入」，UI 与生成链路都会拦住 */
export const PRESET_PLACEHOLDER = '待填入'

/** 单次注入的行为面段落上限，避免一份长资料把提示词撑爆 */
export const PRESET_TIP_MAX_CHARS = 1200

export interface PresetEntry {
  title: string
  content: string
  /** 从 `<!-- keywords: 离职, 辞职 -->` 解析出来的触发词 */
  keywords: string[]
}

export interface PresetKnowledgeBase {
  id: string
  name: string
  desc: string
  kind: PresetKind
  fileName: string
  /** 去 front matter 后的完整正文；自我介绍生成用这一份 */
  content: string
  entries: PresetEntry[]
  /** 正文非空且不含占位标记 */
  ready: boolean
}

export interface PresetSummary {
  id: string
  name: string
  desc: string
  kind: PresetKind
  entryCount: number
  ready: boolean
}

export interface PresetTip {
  title: string
  content: string
}

type FrontMatter = Record<string, string>

function stripBom(text: string): string {
  return text.replace(/^\uFEFF/, '')
}

function readFrontMatter(raw: string): { meta: FrontMatter; body: string } {
  const text = stripBom(raw)
  const lines = text.split(/\r?\n/)
  let start = 0
  while (start < lines.length && !lines[start].trim()) start += 1
  if (lines[start]?.trim() !== '---') return { meta: {}, body: text.trim() }

  let end = -1
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '---') {
      end = i
      break
    }
  }
  if (end === -1) return { meta: {}, body: text.trim() }

  const meta: FrontMatter = {}
  for (let i = start + 1; i < end; i += 1) {
    const line = lines[i]
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    const key = line.slice(0, colon).trim().toLowerCase()
    const value = line
      .slice(colon + 1)
      .trim()
      .replace(/^["']|["']$/g, '')
    if (key) meta[key] = value
  }
  return { meta, body: lines.slice(end + 1).join('\n').trim() }
}

function inferKind(meta: FrontMatter, fileName: string): PresetKind | null {
  const declared = String(meta.kind ?? '').trim().toLowerCase()
  if (declared === 'self-intro' || declared === 'interview-tips') return declared
  const name = fileName.toLowerCase()
  if (/self[_-]?intro/.test(name)) return 'self-intro'
  if (/interview[_-]?tips|tips/.test(name)) return 'interview-tips'
  return null
}

function normalizeKeywords(values: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of values) {
    const value = String(raw ?? '').trim()
    const key = value.toLowerCase()
    if (!value || seen.has(key)) continue
    seen.add(key)
    out.push(value)
  }
  return out
}

const KEYWORDS_RE = /<!--\s*(?:keywords?|关键词)\s*[:：]\s*([^>]*?)\s*-->/gi

function extractKeywords(content: string): { keywords: string[]; cleaned: string } {
  const keywords: string[] = []
  const cleaned = content
    .replace(KEYWORDS_RE, (_match, value: string) => {
      keywords.push(...String(value ?? '').split(/[,，、;；\s]+/))
      return ''
    })
    .trim()
  return { keywords: normalizeKeywords(keywords), cleaned }
}

/** 按 `## 标题` 切章节；没有二级标题时整份正文作为一条 */
function splitSections(body: string, fallbackTitle: string): PresetEntry[] {
  const lines = body.split(/\r?\n/)
  const sections: Array<{ title: string; lines: string[] }> = []
  let current: { title: string; lines: string[] } | null = null

  for (const line of lines) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)
    if (heading) {
      if (current) sections.push(current)
      current = { title: heading[1], lines: [] }
    } else if (current) {
      current.lines.push(line)
    }
  }
  if (current) sections.push(current)

  if (sections.length === 0) {
    const content = body.trim()
    return content ? [{ title: fallbackTitle, content, keywords: [] }] : []
  }

  return sections
    .map((section) => {
      const { keywords, cleaned } = extractKeywords(section.lines.join('\n'))
      return { title: section.title.trim(), content: cleaned.trim(), keywords }
    })
    .filter((entry) => entry.title || entry.content)
}

/**
 * 解析一份内置资料。
 *
 * 返回 null 表示文件名/kind 无法识别，调用方应跳过并记录诊断；
 * 不抛异常，避免一个坏文件把整个启动链路带崩。
 */
export function parsePresetMarkdown(raw: string, fileName: string): PresetKnowledgeBase | null {
  const text = stripBom(String(raw ?? ''))
  if (!text.trim()) return null

  const { meta, body } = readFrontMatter(text)
  const kind = inferKind(meta, fileName)
  if (!kind) return null

  const fallbackName = kind === 'self-intro' ? '自我介绍方法论' : '面试避坑指南'
  const fallbackId = kind === 'self-intro' ? SELF_INTRO_PRESET_ID : INTERVIEW_TIPS_PRESET_ID
  // 定稿资料的 front matter 用 title；旧骨架用 name。两个都认，避免换文件后 UI 退回默认名。
  const name = String(meta.title ?? meta.name ?? '').trim() || fallbackName
  const desc = String(meta.desc ?? '').trim()
  const id = String(meta.id ?? '').trim() || fallbackId
  const content = body.trim()
  const entries = splitSections(content, name)
  const ready =
    content.length > 0 &&
    !content.includes(PRESET_PLACEHOLDER) &&
    entries.some((entry) => entry.content.length > 0 && !entry.content.includes(PRESET_PLACEHOLDER))

  return { id, name, desc, kind, fileName, content, entries, ready }
}

export function toPresetSummary(preset: PresetKnowledgeBase): PresetSummary {
  return {
    id: preset.id,
    name: preset.name,
    desc: preset.desc,
    kind: preset.kind,
    entryCount: preset.entries.length,
    ready: preset.ready
  }
}

/**
 * 按问题文本挑一段避坑指南。
 *
 * 只用标题与显式 keywords 打分，不在正文里做模糊匹配：
 * 正文里常见的「团队」「结果」会把无关问题全吸过来。
 * 没有任何命中时返回 null，调用方保持原提示词不变。
 */
export function selectInterviewTip(
  preset: PresetKnowledgeBase | null | undefined,
  question: string
): PresetTip | null {
  if (!preset || preset.kind !== 'interview-tips' || !preset.ready) return null
  const normalized = normalizeForMatch(question)
  if (!normalized) return null

  let best: { entry: PresetEntry; score: number } | null = null
  for (const entry of preset.entries) {
    if (!entry.content.trim() || entry.content.includes(PRESET_PLACEHOLDER)) continue
    let score = 0
    const title = normalizeForMatch(entry.title)
    if (title && normalized.includes(title)) score += 8
    for (const keyword of entry.keywords) {
      const value = normalizeForMatch(keyword)
      if (!value) continue
      if (normalized.includes(value)) score += Math.max(2, value.length)
    }
    if (score > 0 && (!best || score > best.score)) best = { entry, score }
  }

  if (!best) return null
  return {
    title: best.entry.title,
    content: truncatePresetContent(best.entry.content)
  }
}

function normalizeForMatch(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\s。．.，,、！!？?；;：:…~～"'“”‘’（）()【】\[\]《》<>—\-]/g, '')
}

function truncatePresetContent(text: string): string {
  if (text.length <= PRESET_TIP_MAX_CHARS) return text
  const slice = text.slice(0, PRESET_TIP_MAX_CHARS)
  const cut = Math.max(
    slice.lastIndexOf('。'),
    slice.lastIndexOf('！'),
    slice.lastIndexOf('？'),
    slice.lastIndexOf('\n')
  )
  return cut > PRESET_TIP_MAX_CHARS * 0.6 ? slice.slice(0, cut + 1).trim() : `${slice.trim()}…`
}
