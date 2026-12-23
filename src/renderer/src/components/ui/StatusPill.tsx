import type { ReactNode } from 'react'

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'muted'

const TONE_CLASS: Record<StatusTone, string> = {
  success: 'pill-success',
  warning: 'pill-warning',
  danger: 'pill-danger',
  info: 'pill-info',
  muted: 'pill-muted'
}

/** 统一亮/暗双主题 WCAG AA 语义徽标。 */
export function StatusPill({
  tone = 'muted',
  children,
  className = ''
}: {
  tone?: StatusTone
  children: ReactNode
  className?: string
}): JSX.Element {
  return <span className={`${TONE_CLASS[tone]} ${className}`}>{children}</span>
}
