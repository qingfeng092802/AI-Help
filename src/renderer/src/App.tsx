import { useEffect, useState } from 'react'
import { selectActiveSession } from '@shared/sessions'
import { useAppStore } from './lib/store'
import ErrorBoundary from './components/ErrorBoundary'
import Sidebar from './components/Sidebar'
import Toast from './components/Toast'
import UpdateDialog from './components/UpdateDialog'
import { CommandPalette } from './components/ui/CommandPalette'
import { Keycap } from './components/ui/Keycap'
import { StatusPill } from './components/ui/StatusPill'
import { initUpdaterStore } from './lib/updaterStore'
import SetupPage from './pages/SetupPage'
import MockPage from './pages/MockPage'
import KnowledgePage from './pages/KnowledgePage'
import HistoryPage from './pages/HistoryPage'
import OverlayPage from './pages/OverlayPage'
import SettingsPage from './pages/SettingsPage'

export default function App(): JSX.Element {
  const page = useAppStore((state) => state.page)
  const loadAll = useAppStore((state) => state.loadAll)
  const reloadKnowledgeBases = useAppStore((state) => state.reloadKnowledgeBases)
  const reloadSessions = useAppStore((state) => state.reloadSessions)
  const reloadSettings = useAppStore((state) => state.reloadSettings)
  const sessions = useAppStore((state) => state.sessions)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 960
  )
  const [paletteOpen, setPaletteOpen] = useState(false)
  const activeSession = selectActiveSession(sessions, 'formal')

  useEffect(() => {
    const onResize = (): void => {
      if (window.innerWidth < 960) setSidebarCollapsed(true)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen((prev) => !prev)
      } else if ((event.ctrlKey || event.metaKey) && event.key === '\\') {
        event.preventDefault()
        setSidebarCollapsed((prev) => !prev)
      }
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  useEffect(() => {
    void loadAll()
    /**
     * 订阅主进程的更新状态。必须在 App 根部订阅而不是设置页：
     * 托盘右键的「检查更新」在任意页面都可能触发，弹窗需要全局可见。
     */
    initUpdaterStore()
    void window.api.app.getRecoveryWarning().then((warning) => {
      if (warning) {
        useAppStore.getState().showToast(warning, 'error', {
          label: '打开数据目录',
          onClick: () => void window.api.app.openDataDir()
        })
      }
    })
    void window.api.app.getStaticShortcutConflicts().then((conflicts) => {
      if (conflicts.length > 0) {
        useAppStore
          .getState()
          .showToast(`以下全局热键被其他程序占用，暂不可用：${conflicts.join('、')}`, 'error', {
            label: '查看设置',
            onClick: () => useAppStore.getState().setPage('settings')
          })
      }
    })
  }, [loadAll])

  useEffect(() => {
    const unsubscribers = [
      // 主进程在数据变化时通知界面刷新
      window.api.subscribe('data:changed', () => {
        void reloadKnowledgeBases()
        void reloadSessions()
      }),
      window.api.subscribe('settings:changed', () => {
        void reloadSettings()
      }),
      // 用户按下截图热键时，确保提示板处于显示状态（截图与问答都在提示板里完成）
      window.api.subscribe('shortcut:screenshot', () => {
        void window.api.overlay.show().then(() => {
          useAppStore.getState().setOverlayVisible(true)
        })
      })
    ]
    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe()
    }
  }, [reloadKnowledgeBases, reloadSessions, reloadSettings])

  const PAGE_TITLES: Record<string, string> = {
    setup: '面试准备',
    mock: '模拟面试',
    knowledge: '知识库',
    history: '历史记录',
    overlay: '提示板',
    settings: '设置'
  }

  return (
    <div className="flex h-screen flex-col bg-app-bg text-app-text">
      {/* 无边框窗口拖拽栏（单层玻璃 + 右侧留出 titleBarOverlay 原生按钮间距） */}
      <div className="glass-chrome drag-region flex h-9 shrink-0 items-center justify-between border-b px-4 pr-36">
        <span className="truncate text-xs font-medium text-app-muted">
          Interview Copilot / {PAGE_TITLES[page] ?? page}
        </span>
        <div className="no-drag flex shrink-0 items-center gap-2">
          {activeSession && (
            <StatusPill tone="info" className="py-0.5 text-[11px]">
              进行中：{activeSession.title || activeSession.role || '正式面试'}
            </StatusPill>
          )}
          <button
            type="button"
            data-testid="command-palette-trigger"
            onClick={() => setPaletteOpen(true)}
            className="flex h-6 items-center gap-1.5 rounded-[6px] border border-app-border/[0.1] bg-app-surface-2/65 px-2 text-[11px] text-app-muted hover:text-app-text"
          >
            <span>跳转</span>
            <Keycap className="text-[10px]">Ctrl+K</Keycap>
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
        />
        <main
          className="min-w-0 flex-1 overflow-y-auto bg-app-bg"
          data-testid="page-root"
          data-page={page}
        >
          <ErrorBoundary resetKey={page}>
            {page === 'setup' && <SetupPage />}
            {page === 'mock' && <MockPage />}
            {page === 'knowledge' && <KnowledgePage />}
            {page === 'overlay' && <OverlayPage />}
            {page === 'history' && <HistoryPage />}
            {page === 'settings' && <SettingsPage />}
          </ErrorBoundary>
        </main>
      </div>

      <Toast />
      <UpdateDialog />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  )
}
