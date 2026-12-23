import type { ReactNode } from 'react'

export interface KnowledgeRowProps {
  testId: string
  name: string
  desc: string
  countLabel: string
  active: boolean
  onToggle: () => void
  badge?: ReactNode
}

export function KnowledgeRow({
  testId,
  name,
  desc,
  countLabel,
  active,
  onToggle,
  badge
}: KnowledgeRowProps): JSX.Element {
  return (
    <button
      type="button"
      data-testid={testId}
      data-active={active}
      onClick={onToggle}
      className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-left ${
        active
          ? 'border-accent/45 bg-accent/10'
          : 'border-app-border/10 bg-app-border/[0.03] hover:bg-app-surface-2'
      }`}
    >
      <span
        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border text-[11px] font-bold ${
          active ? 'border-accent bg-accent text-white' : 'border-app-border/25 text-transparent'
        }`}
      >
        ✓
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{name}</span>
          {badge}
        </span>
        <span className="block truncate text-xs text-app-muted">
          {desc || '无描述'} · {countLabel}
        </span>
      </span>
    </button>
  )
}
