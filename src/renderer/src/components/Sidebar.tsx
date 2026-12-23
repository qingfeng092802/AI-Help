import { useEffect } from 'react'
import { useAppStore, type PageKey } from '../lib/store'

interface NavItem {
  key: PageKey
  label: string
  icon: JSX.Element
}

const iconProps = {
  width: 18,
  height: 18,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const
}

const NAV_ITEMS: NavItem[] = [
  {
    key: 'setup',
    label: '面试准备',
    icon: (
      <svg {...iconProps}>
        <path d="M12 3 3 7.5 12 12l9-4.5L12 3Z" />
        <path d="M5 10.5V16c0 1.7 3.1 3 7 3s7-1.3 7-3v-5.5" />
      </svg>
    )
  },
  {
    key: 'mock',
    label: '模拟面试',
    icon: (
      <svg {...iconProps}>
        <path d="M20.5 5.5v9a2 2 0 0 1-2 2H8l-4.5 3.5v-14a2 2 0 0 1 2-2h13a2 2 0 0 1 2 1.5Z" />
        <path d="M9 8.5h8M9 12h5" />
      </svg>
    )
  },
  {
    key: 'knowledge',
    label: '知识库',
    icon: (
      <svg {...iconProps}>
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5V5.5Z" />
        <path d="M8 7h7M8 11h5" />
      </svg>
    )
  },
  {
    key: 'history',
    label: '历史记录',
    icon: (
      <svg {...iconProps}>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7.5V12l3 2" />
      </svg>
    )
  },
  {
    key: 'overlay',
    label: '提示板',
    icon: (
      <svg {...iconProps}>
        <rect x="3.5" y="5" width="17" height="11" rx="2" />
        <path d="M8 19h8" />
        <circle cx="8" cy="10.5" r="1" />
        <path d="M12 10.5h4" />
      </svg>
    )
  },
  {
    key: 'settings',
    label: '设置',
    icon: (
      <svg {...iconProps}>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2 2 2 0 1 1-4 0 1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.5-2.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 4a2 2 0 1 1 4 0 1.7 1.7 0 0 0 2.7 1.4l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 11a2 2 0 1 1 0 4Z" />
      </svg>
    )
  }
]

export default function Sidebar({
  collapsed = false,
  onToggleCollapse
}: {
  collapsed?: boolean
  onToggleCollapse?: () => void
}): JSX.Element {
  const page = useAppStore((state) => state.page)
  const setPage = useAppStore((state) => state.setPage)
  const overlayVisible = useAppStore((state) => state.overlayVisible)
  const setOverlayVisible = useAppStore((state) => state.setOverlayVisible)
  const showToast = useAppStore((state) => state.showToast)

  useEffect(() => {
    void window.api.overlay.isVisible().then(setOverlayVisible)
    // 用户在提示板上点关闭时，侧边栏的开关状态要跟着变
    return window.api.subscribe('overlay:visibility', (visible) =>
      setOverlayVisible(visible as boolean)
    )
  }, [setOverlayVisible])

  const toggleOverlay = async (): Promise<void> => {
    const visible = (await window.api.overlay.toggle()) as boolean
    setOverlayVisible(visible)
    showToast(visible ? '提示板已显示' : '提示板已隐藏', 'info')
  }

  return (
    <aside
      data-testid="sidebar"
      data-collapsed={collapsed}
      className={`flex shrink-0 flex-col border-r border-app-border/[0.07] bg-app-surface/75 ${
        collapsed ? 'w-[64px] items-center px-2 py-4' : 'w-[224px] p-4'
      }`}
    >
      <div className={`mb-5 flex w-full items-center ${collapsed ? 'justify-center' : 'justify-between px-2'}`}>
        {!collapsed ? (
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold tracking-tight text-app-text">
              Interview Copilot
            </div>
            <div className="mt-0.5 truncate text-xs text-app-muted">实时面试辅助</div>
          </div>
        ) : (
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-app-surface-2 text-xs font-semibold text-accent">
            IC
          </div>
        )}
        {onToggleCollapse && !collapsed && (
          <button
            type="button"
            data-testid="sidebar-collapse-toggle"
            aria-label="收起侧边栏（Ctrl+\\）"
            onClick={onToggleCollapse}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-app-muted hover:bg-app-surface-2 hover:text-app-text"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
        )}
      </div>

      <nav className={`flex w-full flex-col gap-0.5 ${collapsed ? 'items-center' : ''}`}>
        {NAV_ITEMS.map((item) => (
          <button
            key={item.key}
            type="button"
            data-testid={`nav-${item.key}`}
            data-active={page === item.key}
            aria-label={item.label}
            className={`nav-item ${collapsed ? 'w-10 justify-center px-0' : 'w-full'}`}
            onClick={() => setPage(item.key)}
          >
            {item.icon}
            {!collapsed && <span>{item.label}</span>}
          </button>
        ))}
      </nav>

      <div className="mt-auto w-full border-t border-app-border/[0.07] pt-3">
        {onToggleCollapse && collapsed && (
          <button
            type="button"
            data-testid="sidebar-collapse-toggle"
            aria-label="展开侧边栏（Ctrl+\\）"
            onClick={onToggleCollapse}
            className="mb-2 flex h-9 w-full items-center justify-center rounded-lg text-app-muted hover:bg-app-surface-2 hover:text-app-text"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </button>
        )}
        <button
          type="button"
          data-testid="sidebar-overlay-toggle"
          data-visible={overlayVisible}
          aria-label={overlayVisible ? '提示板已开启' : '提示板已关闭'}
          onClick={toggleOverlay}
          className={`flex w-full items-center rounded-lg border text-left text-xs font-medium ${
            collapsed ? 'justify-center px-0 py-2.5' : 'gap-2.5 px-3 py-2.5'
          } ${
            overlayVisible
              ? 'border-app-border/[0.14] bg-app-surface-2 text-app-text'
              : 'border-app-border/[0.08] bg-transparent text-app-muted hover:bg-app-surface-2/70 hover:text-app-text'
          }`}
        >
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              overlayVisible ? 'bg-accent' : 'bg-app-muted/45'
            }`}
          />
          {!collapsed && (
            <span className="min-w-0 flex-1 truncate">
              {overlayVisible ? '提示板已开启' : '提示板已关闭'}
            </span>
          )}
        </button>
      </div>
    </aside>
  )
}
