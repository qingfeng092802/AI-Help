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

export default function Sidebar(): JSX.Element {
  const page = useAppStore((state) => state.page)
  const setPage = useAppStore((state) => state.setPage)
  const overlayVisible = useAppStore((state) => state.overlayVisible)
  const setOverlayVisible = useAppStore((state) => state.setOverlayVisible)
  const showToast = useAppStore((state) => state.showToast)

  useEffect(() => {
    void window.api.overlay.isVisible().then(setOverlayVisible)
    // 用户在提示板上点关闭时，侧边栏的开关状态要跟着变
    window.api.on('overlay:visibility', (visible) => setOverlayVisible(visible as boolean))
  }, [setOverlayVisible])

  const toggleOverlay = async (): Promise<void> => {
    const visible = (await window.api.overlay.toggle()) as boolean
    setOverlayVisible(visible)
    showToast(visible ? '提示板已显示' : '提示板已隐藏', 'info')
  }

  return (
    <aside className="flex w-[240px] shrink-0 flex-col border-r border-app-border/[0.06] bg-app-surface/40 p-[18px]">
      <div className="mb-6 flex items-center gap-3 px-1.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-sm font-bold text-white">
          IA
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">Interview AI</div>
          <div className="truncate text-[11px] text-app-muted">Windows 版</div>
        </div>
      </div>

      <nav className="flex flex-col gap-1">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.key}
            type="button"
            data-testid={`nav-${item.key}`}
            data-active={page === item.key}
            className="nav-item"
            onClick={() => setPage(item.key)}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      <div className="mt-auto pt-4">
        <button
          type="button"
          data-testid="sidebar-overlay-toggle"
          data-visible={overlayVisible}
          onClick={toggleOverlay}
          className={`flex w-full items-center gap-2.5 rounded-2xl border px-3.5 py-3 text-left text-sm font-medium transition-colors ${
            overlayVisible
              ? 'border-accent/40 bg-accent/12 text-app-text'
              : 'border-app-border/10 bg-app-border/[0.04] text-app-muted hover:bg-app-surface-2'
          }`}
        >
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              overlayVisible ? 'bg-emerald-400 animate-pulse-dot' : 'bg-app-muted/50'
            }`}
          />
          <span className="min-w-0 flex-1 truncate">
            {overlayVisible ? '提示板已开启' : '提示板已关闭'}
          </span>
        </button>
      </div>
    </aside>
  )
}
