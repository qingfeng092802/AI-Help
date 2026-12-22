import { useEffect } from 'react'
import { useAppStore } from './lib/store'
import Sidebar from './components/Sidebar'
import Toast from './components/Toast'
import UpdateDialog from './components/UpdateDialog'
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
      {/* 无边框窗口的拖拽区域，高度与 titleBarOverlay 对齐 */}
      <div className="drag-region flex h-9 shrink-0 items-center border-b border-app-border/[0.07] bg-app-surface/60 px-4">
        <span className="text-xs font-medium text-app-muted">
          Interview Copilot / {PAGE_TITLES[page] ?? page}
        </span>
      </div>

      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main
          className="min-w-0 flex-1 overflow-y-auto bg-app-bg"
          data-testid="page-root"
          data-page={page}
        >
          {page === 'setup' && <SetupPage />}
          {page === 'mock' && <MockPage />}
          {page === 'knowledge' && <KnowledgePage />}
          {page === 'overlay' && <OverlayPage />}
          {page === 'history' && <HistoryPage />}
          {page === 'settings' && <SettingsPage />}
        </main>
      </div>

      <Toast />
      <UpdateDialog />
    </div>
  )
}
