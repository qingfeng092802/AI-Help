/**
 * 提示板配色守护：低对比度时自动换文字色。
 *
 * 用户能自己设底色与文字色（v2.0.42），但没人会去算对比度：
 * 浅底 + 白字、深底 + 深灰字都真实发生过。与其给一个「对比度」滑杆，
 * 不如在渲染时做一次守护：用户选的字色对比度够（≥ 3:1）就照用，
 * 不够才换成黑/白里更清楚的那一个。
 *
 * 只兜「读不清」，不改用户审美：色相、强调色一概不动。
 */

/** #RGB / #RRGGBB → [r,g,b]；非法输入回 null */
export function parseHexColor(value: string): [number, number, number] | null {
  const trimmed = String(value ?? '').trim()
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed)
  if (!match) return null
  const hex = match[1]
  const full =
    hex.length === 3
      ? hex
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : hex
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16)
  ]
}

/** WCAG 相对亮度（0 = 黑，1 = 白） */
export function relativeLuminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG 对比度（1:1 – 21:1） */
export function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  const light = Math.max(la, lb)
  const dark = Math.min(la, lb)
  return (light + 0.05) / (dark + 0.05)
}

/**
 * 选一个在给定底色上读得清的文字色。
 *
 * @param background 底色 HEX
 * @param preferred  用户选的文字色 HEX
 * @param minRatio   低于这个对比度才换色；默认 3:1（大字可读下限）
 */
export function pickReadableTextColor(
  background: string,
  preferred: string,
  minRatio = 3
): string {
  const bg = parseHexColor(background)
  const fg = parseHexColor(preferred)
  if (!bg || !fg) return preferred
  if (contrastRatio(bg, fg) >= minRatio) return preferred
  // 底色偏亮 → 黑字；偏暗 → 白字
  return relativeLuminance(bg) > 0.5 ? '#000000' : '#FFFFFF'
}