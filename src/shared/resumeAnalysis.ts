/**
 * 简历分析（一次性离线分析，不进答题链路）。
 *
 * 与一键备战的区别：备战是「按 JD 猜题 + 写库」，这里是「按简历找软肋」——
 * 面试真正失分的地方不是不知道答案，而是简历里自己写的东西被追问时答不上来。
 * 所以输出重点是 probes（会被挖哪句、答不好暴露什么），而不是再给一套标准答案。
 */

/**
 * 低于这个长度就不做分析。
 *
 * 定 150 而不是 200：准备页的简历框提示是「粘贴简历要点」，真有人只粘五六行；
 * 200 会把这类用户直接挡在门外，而 150 字已经足够判断出主攻方向和几个明显缺口。
 */
export const RESUME_MIN_CHARS = 150

/** 单份简历 PDF 的大小上限：带图的简历一般 1–3MB，15MB 已经足够宽容 */
export const RESUME_PDF_MAX_BYTES = 15 * 1024 * 1024

/**
 * 抽出的文本少于这个字数就当作「没有文字层」。
 *
 * 扫描件（图片版简历）能正常打开但一个字都抽不出来；
 * 有些排版工具会把正文转成图形，只留下页眉页码。两种情况都不能拿去分析。
 */
export const RESUME_MIN_TEXT_CHARS = 20
export const ANALYSIS_STRENGTH_MAX = 5
export const ANALYSIS_GAP_MAX = 4
export const ANALYSIS_PROBE_MAX = 8

export interface ResumeStrength {
  point: string
  /** 支撑这条强项的简历原句；模型可能改写标点，用 evidenceFoundInResume 判真伪 */
  evidence: string
}

export interface ResumeGap {
  gap: string
  /** 被问到时怎么答（缺口没法靠编，只能靠话术兜） */
  cover: string
}

export interface ResumeProbe {
  /** 简历里最容易被追问的原句 */
  anchor: string
  question: string
  /** 答不好会暴露什么 */
  risk: string
}

export interface ResumeAnalysis {
  positioning: string
  strengths: ResumeStrength[]
  gaps: ResumeGap[]
  probes: ResumeProbe[]
}

/**
 * 追问在知识库里的标题上限。
 *
 * 知识库靠标题和别名做匹配，标题太长会把一句完整的话做成「半句话」，
 * 反而更难被 ASR 听到的问法命中。60 字足够装下一条追问的主要信息。
 */
export const PROBE_KB_TITLE_MAX = 60

export interface ProbeKbEntry {
  title: string
  content: string
}

/**
 * 把一条追问折成知识库条目。
 *
 * 标题只用追问本身（知识库按标题匹配）；原句和风险放进正文，因为用户点开
 * 条目要能想起「这条是怎么来的」——只留一句问句，过两天自己都看不懂。
 */
export function probeToKbEntry(probe: ResumeProbe): ProbeKbEntry {
  const question = String(probe?.question ?? '').trim()
  return {
    title: question.slice(0, PROBE_KB_TITLE_MAX),
    content: [
      `面试官可能追问：${question}`,
      probe?.anchor?.trim() ? `\n简历原句：${probe.anchor.trim()}` : '',
      probe?.risk?.trim() ? `\n答不好会暴露：${probe.risk.trim()}` : ''
    ].join('')
  }
}

/** 去掉空白与标点后比较，避免模型多写一个句号就判成「编造」 */
function normalizeForMatch(text: string): string {
  return String(text ?? '')
    .replace(/[\s\p{P}\p{S}]/gu, '')
    .toLowerCase()
}

/**
 * 判断模型给的「简历原句」是否真的在简历里。
 *
 * 模型很爱把简历里两条经历揉成一句漂亮的 evidence 再当作原文引用，
 * 用户照着这段去准备，面试时按「简历写了」去讲就会穿帮。宁可标黄也不能当真。
 */
export function evidenceFoundInResume(evidence: string, resume: string): boolean {
  const needle = normalizeForMatch(evidence)
  const hay = normalizeForMatch(resume)
  if (!needle || !hay) return false
  if (hay.includes(needle)) return true
  /**
   * 模型改写 evidence 有两种常见形态：截掉尾巴，或省掉中间一小段
   * （「从 3.2s 优化到 1.1s」→「优化到 1.1s」）。整串匹配对两者都不认，
   * 只做前缀又会漏掉「省中间」这一种，所以要求头尾各命中一次——两头都在简历里，
   * 中间省掉的只能是修饰语；而凭空编的句子很难两头同时撞上。
   */
  if (needle.length < 10) return false
  return hay.includes(needle.slice(0, 6)) && hay.includes(needle.slice(-6))
}

/** 简历太短时分析只能靠编，直接挡掉比给一份猜测的结论诚实 */
export function resumeTooShort(resume: string): boolean {
  return normalizeForMatch(resume).length < RESUME_MIN_CHARS
}

function asText(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 解析模型返回的 JSON。
 *
 * 容错与 `parsePrepPlan` 同口径：剥围栏、取首个 { 到末个 }、失败抛可读错误。
 * 但这里额外做字段级瘦身——任何一个数组都可能只回了一半，不能因为 probes 空就整份作废。
 */
export function parseResumeAnalysis(raw: string): ResumeAnalysis {
  const cleaned = String(raw ?? '')
    .replace(/```(?:json)?/gi, '')
    .trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('模型没有返回可解析的 JSON')

  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1))
  } catch {
    throw new Error('模型返回的 JSON 解析失败')
  }

  const obj = parsed as {
    positioning?: unknown
    strengths?: unknown
    gaps?: unknown
    probes?: unknown
  }

  const positioning = asText(obj.positioning).slice(0, 80)

  const strengths: ResumeStrength[] = Array.isArray(obj.strengths)
    ? obj.strengths
        .map((item) => {
          const record = item as { point?: unknown; evidence?: unknown }
          return { point: asText(record?.point), evidence: asText(record?.evidence) }
        })
        .filter((item) => item.point)
        .slice(0, ANALYSIS_STRENGTH_MAX)
    : []

  const gaps: ResumeGap[] = Array.isArray(obj.gaps)
    ? obj.gaps
        .map((item) => {
          const record = item as { gap?: unknown; cover?: unknown }
          return { gap: asText(record?.gap), cover: asText(record?.cover) }
        })
        .filter((item) => item.gap)
        .slice(0, ANALYSIS_GAP_MAX)
    : []

  const probes: ResumeProbe[] = Array.isArray(obj.probes)
    ? obj.probes
        .map((item) => {
          const record = item as { anchor?: unknown; question?: unknown; risk?: unknown }
          return {
            anchor: asText(record?.anchor),
            question: asText(record?.question),
            risk: asText(record?.risk)
          }
        })
        .filter((item) => item.question)
        .slice(0, ANALYSIS_PROBE_MAX)
    : []

  if (!positioning && strengths.length === 0 && gaps.length === 0 && probes.length === 0) {
    throw new Error('模型没有给出可用的分析结果')
  }
  return { positioning, strengths, gaps, probes }
}