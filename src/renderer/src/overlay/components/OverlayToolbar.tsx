import { memo, useEffect, useRef, useState } from 'react'
import type { AudioSource } from '../hooks/useAsrStream'

export interface OverlayToolbarProps {
  statusTone: string
  statusLabel: string
  level: number
  currentSource: AudioSource
  hasSession: boolean
  pinned: boolean
  collapsed: boolean
  clickThrough?: boolean
  shotQueueCount?: number
  onSwitchSource: (next: AudioSource) => void
  onTakeScreenshot: () => void
  onSendShotQueue?: () => void
  onClearShotQueue?: () => void
  onTogglePin: () => void
  onToggleClickThrough?: () => void
  onToggleCollapsed: () => void
  onClose: () => void
}

const SOURCE_BUTTONS: Array<{ key: AudioSource; label: string; icon: JSX.Element }> = [
  {
    key: 'microphone',
    label: '麦克风 · 识别我说话',
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
      </svg>
    )
  },
  {
    key: 'system',
    label: '系统音频 · 识别电脑播放的声音（面试官）',
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
        <path d="M4 9v6h4l5 4V5L8 9H4Z" />
        <path d="M17 9.5a4 4 0 0 1 0 5M19.5 7a7.5 7.5 0 0 1 0 10" />
      </svg>
    )
  },
  {
    key: 'mute',
    label: '静音',
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
        <path d="M4 9v6h4l5 4V5L8 9H4Z" />
        <path d="m17 9.5 5 5m0-5-5 5" />
      </svg>
    )
  }
]

const ICON_BUTTON_CLASS =
  'flex h-7 w-7 items-center justify-center rounded-lg text-app-muted hover:bg-app-border/10 hover:text-app-text'

const COMPACT_BREAKPOINT = 440

/**
 * 提示板顶栏（单层 Liquid Glass + 宽度 < 440px 自动收纳低频控件进 Popover + 关闭键物理隔离）。
 * 所有按钮刻意不设原生 title，避免悬浮 tooltip 绕过 setContentProtection 泄露到屏幕共享中。
 */
export const OverlayToolbar = memo(function OverlayToolbar({
  statusTone,
  statusLabel,
  level,
  currentSource,
  hasSession,
  pinned,
  collapsed,
  clickThrough = false,
  shotQueueCount = 0,
  onSwitchSource,
  onTakeScreenshot,
  onSendShotQueue,
  onClearShotQueue,
  onTogglePin,
  onToggleClickThrough,
  onToggleCollapsed,
  onClose
}: OverlayToolbarProps): JSX.Element {
  const barRef = useRef<HTMLDivElement | null>(null)
  const [compact, setCompact] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    const el = barRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const update = (width: number): void => {
      const next = width < COMPACT_BREAKPOINT
      setCompact(next)
      if (!next) setMenuOpen(false)
    }
    update(el.getBoundingClientRect().width)
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width
      if (typeof width === 'number') update(width)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const renderSecondaryControls = (): JSX.Element => (
    <>
      {onToggleClickThrough && (
        <button
          type="button"
          data-testid="overlay-click-through"
          data-active={clickThrough}
          aria-label={clickThrough ? '关闭鼠标穿透' : '开启鼠标穿透'}
          onClick={() => {
            onToggleClickThrough()
            setMenuOpen(false)
          }}
          className={`flex h-7 w-7 items-center justify-center rounded-lg ${
            clickThrough
              ? 'bg-status-warning/20 text-status-warning'
              : 'text-app-muted hover:bg-app-border/10 hover:text-app-text'
          }`}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 4l7 16 2.5-6.5L20 11 4 4Z" />
            <path d="m14 14 6 6" strokeDasharray="2 2" />
          </svg>
        </button>
      )}

      <button
        type="button"
        data-testid="overlay-pin"
        data-active={pinned}
        aria-label={pinned ? '取消置顶' : '置顶提示板'}
        onClick={() => {
          onTogglePin()
          setMenuOpen(false)
        }}
        className={`flex h-7 w-7 items-center justify-center rounded-lg ${
          pinned
            ? 'bg-app-text/15 text-accent'
            : 'text-app-muted hover:bg-app-border/10 hover:text-app-text'
        }`}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
          <path d="M12 17v5M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6Z" />
        </svg>
      </button>

      <button
        type="button"
        data-testid="overlay-collapse"
        aria-label={collapsed ? '展开提示板' : '收起提示板'}
        onClick={() => {
          onToggleCollapsed()
          setMenuOpen(false)
        }}
        className={ICON_BUTTON_CLASS}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
          {collapsed ? <path d="m6 15 6-6 6 6" /> : <path d="m6 9 6 6 6-6" />}
        </svg>
      </button>
    </>
  )

  return (
    <div
      ref={barRef}
      className="overlay-toolbar drag-region relative z-20 flex h-[40px] shrink-0 items-center gap-2 border-b border-app-border/[0.08] px-3"
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${statusTone}`} />

      <span
        className="no-drag min-w-0 flex-1 truncate text-xs text-app-muted"
        data-testid="overlay-status"
      >
        {statusLabel}
      </span>

      {clickThrough && (
        <span
          data-testid="overlay-click-through-badge"
          className="shrink-0 rounded-[6px] border border-status-warning/40 bg-status-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-status-warning tabular-nums"
        >
          {compact ? '穿透' : '穿透 · Alt+Shift+P'}
        </span>
      )}

      {!compact && (
        <span className="flex h-3.5 w-8 shrink-0 items-end gap-[2px]">
          {[0, 1, 2, 3].map((index) => (
            <span
              key={index}
              className="level-bar w-[3px] rounded-full bg-accent/85"
              style={{
                height: `${Math.max(2, Math.min(14, level * 14 * (1 - index * 0.18)))}px`
              }}
            />
          ))}
        </span>
      )}

      <span className="no-drag flex shrink-0 items-center gap-1">
        <span className="inline-flex items-center rounded-[9px] border border-app-border/[0.08] bg-app-border/[0.04] p-0.5">
          {SOURCE_BUTTONS.map((button) => (
            <button
              key={button.key}
              type="button"
              data-testid={`overlay-source-${button.key}`}
              data-active={currentSource === button.key}
              aria-label={button.label}
              onClick={() => onSwitchSource(button.key)}
              className={`flex h-6 w-6 items-center justify-center rounded-[6px] ${
                currentSource === button.key
                  ? 'bg-app-text/15 text-app-text'
                  : 'text-app-muted hover:text-app-text'
              } ${hasSession ? '' : 'opacity-40'}`}
            >
              {button.icon}
            </button>
          ))}
        </span>

        <button
          type="button"
          data-testid="overlay-screenshot"
          aria-label="截图问答"
          onClick={onTakeScreenshot}
          className={`${ICON_BUTTON_CLASS} ${hasSession ? '' : 'opacity-40'}`}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </button>

        {shotQueueCount > 0 && (
          <span
            data-testid="overlay-shot-queue"
            className="inline-flex h-6 items-center gap-0.5 rounded-[6px] border border-accent/40 bg-accent/15 px-1.5 text-[10px] font-medium text-app-text"
          >
            <button
              type="button"
              aria-label="发送截图队列"
              onClick={onSendShotQueue}
              className="tabular-nums"
            >
              {shotQueueCount}/4
            </button>
            {onClearShotQueue && (
              <button
                type="button"
                aria-label="清空截图队列"
                onClick={onClearShotQueue}
                className="ml-0.5 text-app-muted hover:text-app-text"
              >
                ×
              </button>
            )}
          </span>
        )}

        {!compact ? (
          renderSecondaryControls()
        ) : (
          <div className="relative">
            <button
              type="button"
              data-testid="overlay-more"
              aria-label="更多面板选项"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((prev) => !prev)}
              className={`${ICON_BUTTON_CLASS} ${menuOpen ? 'bg-app-text/15 text-app-text' : ''}`}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="5" cy="12" r="1.7" />
                <circle cx="12" cy="12" r="1.7" />
                <circle cx="19" cy="12" r="1.7" />
              </svg>
            </button>
            {menuOpen && (
              <div
                data-testid="overlay-more-menu"
                className="no-drag absolute right-0 top-9 flex items-center gap-1 rounded-xl border border-app-border/15 bg-[rgb(var(--overlay-bg,20_20_19)/0.94)] p-1 shadow-md"
              >
                {renderSecondaryControls()}
              </div>
            )}
          </div>
        )}

        <span className="mx-1 h-4 w-px bg-app-border/15" aria-hidden="true" />

        <button
          type="button"
          data-testid="overlay-close"
          aria-label="关闭提示板"
          onClick={onClose}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-app-muted hover:bg-status-danger/15 hover:text-status-danger"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </span>
    </div>
  )
})
