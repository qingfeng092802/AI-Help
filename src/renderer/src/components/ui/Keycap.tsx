import type { ReactNode } from 'react'

/** 统一等宽物理键帽组件（rounded-[6px] + tabular-nums），主窗与提示窗共用。 */
export function Keycap({
  children,
  accent = false,
  className = ''
}: {
  children: ReactNode
  accent?: boolean
  className?: string
}): JSX.Element {
  return (
    <kbd
      className={`inline-flex shrink-0 items-center rounded-[6px] border border-app-border/[0.12] bg-app-surface-2 px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums shadow-[inset_0_-1px_0_rgba(0,0,0,0.22)] ${
        accent ? 'text-accent' : 'text-app-text'
      } ${className}`}
    >
      {children}
    </kbd>
  )
}
