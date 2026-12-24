export const MAX_SCREENSHOT_QUEUE = 4
export const MAX_SCREENSHOT_TOTAL_BYTES = 10 * 1024 * 1024

export type ScreenshotAskMode = 'solve' | 'debug' | 'architecture'

export interface NormalizedScreenshotPayload {
  images: string[]
  totalBytes: number
}

/**
 * 归一化并校验截图问答载荷（向后兼容旧单图 imageDataUrl 与新多图 images[]）。
 */
export function normalizeScreenshotPayload(input: {
  imageDataUrl?: string
  images?: string[]
}): NormalizedScreenshotPayload {
  const rawList =
    Array.isArray(input.images) && input.images.length > 0
      ? input.images
      : input.imageDataUrl
        ? [input.imageDataUrl]
        : []

  const images = rawList
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())

  if (images.length === 0) {
    throw new Error('没有收到截图内容，请重新截图')
  }
  if (images.length > MAX_SCREENSHOT_QUEUE) {
    throw new Error(`单次最多提交 ${MAX_SCREENSHOT_QUEUE} 张截图，请清空后重试`)
  }

  let totalBytes = 0
  for (const dataUrl of images) {
    if (!dataUrl.startsWith('data:image/')) {
      throw new Error('截图格式无效（必须是 image data URL）')
    }
    const comma = dataUrl.indexOf(',')
    const base64Len = comma >= 0 ? dataUrl.length - comma - 1 : dataUrl.length
    totalBytes += Math.floor((base64Len * 3) / 4)
  }

  if (totalBytes > MAX_SCREENSHOT_TOTAL_BYTES) {
    const mb = (totalBytes / 1024 / 1024).toFixed(1)
    throw new Error(
      `截图总体积过大（约 ${mb}MB），上限 ${MAX_SCREENSHOT_TOTAL_BYTES / 1024 / 1024}MB`
    )
  }

  return { images, totalBytes }
}

/**
 * B2-1：三档截图 User Prompt 模板切换（不碰冻结的 v232.ts）：
 * - solve（算法解题档）：关键约束标签 → 核心思路 → 时间/空间复杂度 → 最优代码
 * - debug（Debug 双图档）：错因一句话 → 改后完整代码 → 可直接念出口的改动说明（≤60 字）
 * - architecture（架构图/系统设计档）：识别现有架构组件 → 3 个核心瓶颈 → 扩展演进与权衡点
 */
export function buildScreenshotUserPrompt(
  mode: ScreenshotAskMode,
  imageCount: number,
  customQuestion?: string
): string {
  const trimmed = String(customQuestion ?? '').trim()
  const multiPrefix =
    imageCount > 1
      ? `以上是同一道题目按顺序截取的 ${imageCount} 张图片，请合并理解完整题面与上下文。\n`
      : ''

  if (trimmed) {
    return `${multiPrefix}${trimmed}`
  }

  if (mode === 'debug') {
    return (
      `${multiPrefix}请根据截图中的原题与报错代码完成 Debug，严格按以下三段输出：\n` +
      `1. 错因一句话：直指根因（如边界条件、空指针、状态转移遗漏）。\n` +
      `2. 改后完整代码：给出可直接运行的最小修复代码。\n` +
      `3. 口头改动说明（≤60 字）：用自然口语总结改了哪一处、为什么这样改，方便我直接念出口。`
    )
  }

  if (mode === 'architecture') {
    return (
      `${multiPrefix}这是一张系统架构图或系统设计题，请按以下三段输出适合面试讲解的答案：\n` +
      `1. 现有架构组件识别：用 1-2 句话概括图中的核心链路与组件职责。\n` +
      `2. 3 个核心瓶颈：点出单点故障、扩展性、一致性或延迟瓶颈。\n` +
      `3. 扩展演进与权衡点：给出落地改造方案，并说明每个方案的 Trade-off。`
    )
  }

  return (
    `${multiPrefix}请识别截图中的题目，严格按以下四段输出适合面试讲解的答案：\n` +
    `1. 关键约束标签：提炼输入规模、时间/空间要求与核心边界。\n` +
    `2. 核心思路：用简洁口语说明算法/数据结构选型与状态转移。\n` +
    `3. 时间/空间复杂度：明确给出大 O 复杂度。\n` +
    `4. 最优代码：给出清晰简洁的最优实现。`
  )
}

/**
 * B2-2：剪贴板代码直传 + 3 组边界用例 Dry-run 表。
 */
export function buildClipboardCodePrompt(
  code: string,
  mode: 'solve' | 'debug' = 'debug',
  extraNote?: string
): string {
  const safeCode = String(code ?? '').trim().slice(0, 12000)
  const note = String(extraNote ?? '').trim()
  const header =
    mode === 'debug'
      ? '以下是我从 IDE 直接复制的完整代码，请完成 Debug 分析：先给一句话错因与修复后的最优代码（含 ≤60 字口头改动说明），'
      : '以下是我从 IDE 直接复制的题目/代码，请给出核心思路、时间/空间复杂度与最优实现，'

  return (
    `${header}并在最后必须输出一个「3 组边界用例手工 Dry-run 推演表」（包含：① 空输入/单元素、② 极值/大数边界、③ 重复元素或异常分支），每组列出输入、关键变量变化与预期输出，方便我口头带面试官过用例。\n` +
    (note ? `补充要求：${note}\n` : '') +
    `\n\`\`\`\n${safeCode}\n\`\`\``
  )
}

/**
 * B2-1：题面回填 —— 模型输出完成后，本地提取首行有效题干摘要写回 turn.question，
 * 替代 '［截图问答］' 占位符，确保面试官口头追问时上下文不断链。
 */
export function extractQuestionSummaryFromAnswer(answer: string, fallbackLabel: string): string {
  const lines = String(answer ?? '')
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^#+\s*/, '')
        .replace(/^\d+[.、)]\s*/, '')
        .replace(/[*`>]/g, '')
        .trim()
    )
    .filter((line) => line.length >= 4 && !/^```/.test(line))

  const first = lines[0]
  if (!first) return fallbackLabel
  const clipped = first.length > 56 ? `${first.slice(0, 55)}…` : first
  return `${fallbackLabel} ${clipped}`
}
