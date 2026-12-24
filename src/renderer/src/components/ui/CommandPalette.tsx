import { useEffect, useMemo, useRef, useState } from 'react'
import { useDialogFocus } from '../../hooks/useDialogFocus'
import { useAppStore, type PageKey } from '../../lib/store'
import { Keycap } from './Keycap'

interface PaletteItem {
  id: string
  group: '页面' | '知识库' | '历史会话'
  title: string
  subtitle?: string
  action: () => void
}

const PAGES: Array<{ key: PageKey; title: string; subtitle: string }> = [
  { key: 'setup', title: '面试准备', subtitle: '岗位、JD、简历与开始正式面试' },
  { key: 'mock', title: '模拟面试', subtitle: '出题、作答、评分与复盘' },
  { key: 'knowledge', title: '知识库', subtitle: '资料导入、别名与逐字稿管理' },
  { key: 'history', title: '历史记录', subtitle: '回顾问答、截图与导出' },
  { key: 'overlay', title: '提示板', subtitle: '穿透、外观预览、热键与手机副屏' },
  { key: 'settings', title: '设置', subtitle: '模型与降级、语音、备份与更新' }
]

/**
 * Ctrl+K 全局快捷跳转面板（单层 Liquid Glass，支持中文 IME 保护与 Esc 打断）。
 */
export function CommandPalette({
  open,
  onClose
}: {
  open: boolean
  onClose: () => void
}): JSX.Element | null {
  const setPage = useAppStore((s) => s.setPage)
  const knowledgeBases = useAppStore((s) => s.knowledgeBases)
  const sessions = useAppStore((s) => s.sessions)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useDialogFocus({
    open,
    containerRef: dialogRef,
    onClose,
    initialFocusRef: inputRef
  })

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIndex(0)
  }, [open])

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase()
    const list: PaletteItem[] = []
    for (const p of PAGES) {
      list.push({
        id: `page-${p.key}`,
        group: '页面',
        title: p.title,
        subtitle: p.subtitle,
        action: () => {
          setPage(p.key)
          onClose()
        }
      })
    }
    for (const kb of knowledgeBases) {
      list.push({
        id: `kb-${kb.id}`,
        group: '知识库',
        title: kb.name,
        subtitle: `${kb.entries.length} 条词条`,
        action: () => {
          setPage('knowledge')
          onClose()
        }
      })
    }
    for (const s of sessions.slice(0, 20)) {
      list.push({
        id: `session-${s.id}`,
        group: '历史会话',
        title: s.title || s.role || '未命名会话',
        subtitle: `${s.turns.length} 轮`,
        action: () => {
          setPage('history')
          onClose()
        }
      })
    }
    if (!q) return list.slice(0, 14)
    return list
      .filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          (item.subtitle ?? '').toLowerCase().includes(q) ||
          item.group.includes(q)
      )
      .slice(0, 14)
  }, [knowledgeBases, onClose, query, sessions, setPage])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-[12vh]"
      onMouseDown={onClose}
      data-testid="command-palette-backdrop"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="快捷跳转"
        data-testid="command-palette"
        className="glass-chrome w-full max-w-[520px] animate-fade-in overflow-hidden rounded-xl border shadow-2xl outline-none"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-app-border/[0.08] px-3.5 py-2.5">
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            className="shrink-0 text-app-muted"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            ref={inputRef}
            data-testid="command-palette-input"
            className="min-w-0 flex-1 bg-transparent text-sm text-app-text outline-none placeholder:text-app-muted/70"
            placeholder="跳转页面、搜索知识库或历史会话…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setActiveIndex((prev) => (items.length ? (prev + 1) % items.length : 0))
              } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                setActiveIndex((prev) =>
                  items.length ? (prev - 1 + items.length) % items.length : 0
                )
              } else if (event.key === 'Enter') {
                event.preventDefault()
                items[activeIndex]?.action()
              }
            }}
          />
          <Keycap>Esc</Keycap>
        </div>

        <div className="max-h-[340px] overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-app-muted">无匹配项</div>
          ) : (
            items.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={item.action}
                className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-[13px] ${
                  idx === activeIndex
                    ? 'bg-app-surface-2 text-app-text'
                    : 'text-app-muted hover:text-app-text'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-app-text">{item.title}</div>
                  {item.subtitle && (
                    <div className="truncate text-[11px] text-app-muted">{item.subtitle}</div>
                  )}
                </div>
                <span className="shrink-0 text-[10px] text-app-muted/80">{item.group}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
