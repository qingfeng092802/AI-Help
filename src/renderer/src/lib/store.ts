import { create } from 'zustand'
import type { AppSettings, InterviewSession, KnowledgeBase, KnowledgeEntry } from '@shared/types'
import { applyThemeToDom, watchSystemTheme } from './theme'

export type PageKey = 'setup' | 'mock' | 'knowledge' | 'overlay' | 'history' | 'settings'

export interface SettingsWithMasks extends AppSettings {
  apiKeyMasked: Record<string, string>
  /** 搜索 Key 的掩码；为空表示没单独配，主进程会复用当前模型服务商的 Key */
  searchKeyMasked?: string
}

/** 主页草稿 —— 对应原版「自动保留最近一次填写的工作区草稿」 */
export interface SetupDraft {
  role: string
  jd: string
  resume: string
  companyName: string
  companyUrl: string
  companyNotes: string
  research: string
  activeKBIds: string[]
}

const EMPTY_DRAFT: SetupDraft = {
  role: '',
  jd: '',
  resume: '',
  companyName: '',
  companyUrl: '',
  companyNotes: '',
  research: '',
  activeKBIds: []
}

interface AppState {
  /* 数据 */
  settings: SettingsWithMasks | null
  knowledgeBases: KnowledgeBase[]
  sessions: InterviewSession[]
  draft: SetupDraft

  /* 界面 */
  page: PageKey
  overlayVisible: boolean
  /**
   * 用户有没有手动动过知识库勾选。
   *
   * 用来区分「从没选过」和「故意全部取消」——前者默认全选，后者尊重用户。
   * 不持久化：每次启动都重新判断一次，新装用户第一次进主页就能拿到默认值。
   */
  kbSelectionTouched: boolean
  /**
   * 当前正在看的模拟面试报告（会话 id）。
   *
   * 放在 store 而不是 MockPage 的局部 state：从侧栏切走再切回来时组件会卸载，
   * 局部 state 一丢，用户刚看完的报告就退回「新建模拟面试」页。
   */
  mockReportId: string | null
  toast: {
    message: string
    kind: 'info' | 'error' | 'success'
    action?: { label: string; onClick: () => void }
  } | null

  /* 动作 */
  loadAll: () => Promise<void>
  reloadSettings: () => Promise<void>
  reloadKnowledgeBases: () => Promise<void>
  reloadSessions: () => Promise<void>
  setPage: (page: PageKey) => void
  patchDraft: (patch: Partial<SetupDraft>) => void
  resetDraft: () => void
  clearSetupDraft: () => void
  /**
   * 首次进入时把知识库默认全选。
   *
   * 2026-10-20 用户反馈「AI 答的和资料库里存的不一样」，实测确认：
   * 新用户建完知识库直接开面试，勾选框默认是空的，资料库**一个字都没进 prompt**。
   * 建库的目的就是用它，所以默认全选；用户取消过就不再干预。
   */
  applyDefaultKbSelection: () => void
  setOverlayVisible: (visible: boolean) => void
  setMockReportId: (id: string | null) => void
  showToast: (
    message: string,
    kind?: 'info' | 'error' | 'success',
    action?: { label: string; onClick: () => void }
  ) => void
  clearToast: () => void
  applyTheme: () => void

  /* 局部更新 —— 用主进程返回的对象就地替换，避免每次编辑都全量回读 */
  applySettings: (next: AppSettings) => void
  applyKnowledgeBase: (kb: KnowledgeBase) => void
  applyEntry: (kbId: string, entry: KnowledgeEntry) => void
}

export const DRAFT_KEY = 'interview-assistant-draft'

export function clearSetupDraftFromStorage(): void {
  try {
    localStorage.removeItem(DRAFT_KEY)
  } catch {
    /* ignore */
  }
}

export function loadDraft(): SetupDraft {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (raw) return { ...EMPTY_DRAFT, ...(JSON.parse(raw) as Partial<SetupDraft>) }
  } catch {
    /* ignore */
  }
  return { ...EMPTY_DRAFT }
}

function saveDraft(draft: SetupDraft): void {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
  } catch {
    /* ignore */
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  settings: null,
  knowledgeBases: [],
  sessions: [],
  draft: loadDraft(),

  page: 'setup',
  overlayVisible: false,
  kbSelectionTouched: false,
  mockReportId: null,
  toast: null,

  loadAll: async () => {
    const [settings, knowledgeBases, sessions] = await Promise.all([
      window.api.settings.get(),
      window.api.kb.list(),
      window.api.session.list()
    ])
    set({ settings, knowledgeBases, sessions })
    applyThemeToDom(settings.theme)
    get().applyDefaultKbSelection()
  },

  reloadSettings: async () => {
    const settings = await window.api.settings.get()
    set({ settings })
    applyThemeToDom(settings.theme)
  },

  reloadKnowledgeBases: async () => {
    set({ knowledgeBases: await window.api.kb.list() })
    get().applyDefaultKbSelection()
  },

  reloadSessions: async () => {
    set({ sessions: await window.api.session.list() })
  },

  setPage: (page) => set({ page }),

  patchDraft: (patch) => {
    // 用户动过勾选就记下来，之后不再自动帮他选
    if (patch.activeKBIds !== undefined) set({ kbSelectionTouched: true })
    const next = { ...get().draft, ...patch }
    saveDraft(next)
    set({ draft: next })
  },

  resetDraft: () => {
    saveDraft(EMPTY_DRAFT)
    set({ draft: { ...EMPTY_DRAFT }, kbSelectionTouched: false })
    get().applyDefaultKbSelection()
  },

  clearSetupDraft: () => {
    clearSetupDraftFromStorage()
    set({ draft: { ...EMPTY_DRAFT }, kbSelectionTouched: false })
  },

  applyDefaultKbSelection: () => {
    const { kbSelectionTouched, draft, knowledgeBases } = get()
    if (kbSelectionTouched) return
    if (draft.activeKBIds.length > 0) return
    if (knowledgeBases.length === 0) return
    const next = { ...draft, activeKBIds: knowledgeBases.map((kb) => kb.id) }
    saveDraft(next)
    set({ draft: next })
  },

  setOverlayVisible: (overlayVisible) => set({ overlayVisible }),

  setMockReportId: (mockReportId) => set({ mockReportId }),

  showToast: (message, kind = 'info', action) => {
    set({ toast: { message, kind, action } })
    window.setTimeout(
      () => {
        if (get().toast?.message === message) set({ toast: null })
      },
      action ? 10_000 : 3600
    )
  },

  clearToast: () => set({ toast: null }),

  applyTheme: () => {
    const settings = get().settings
    if (settings) applyThemeToDom(settings.theme)
  },

  /**
   * 用 settings:patch 的返回值就地更新。
   *
   * 该通道不回传 apiKeyMasked（密钥掩码由主进程单独提供），所以这里要把它保留下来，
   * 否则保存/切换服务商后掩码提示会消失。
   */
  applySettings: (next) => {
    const current = get().settings
    set({
      settings: {
        ...next,
        apiKeyMasked: current?.apiKeyMasked ?? {},
        searchKeyMasked: current?.searchKeyMasked ?? ''
      }
    })
    applyThemeToDom(next.theme)
  },

  applyKnowledgeBase: (kb) =>
    set((state) => ({
      knowledgeBases: state.knowledgeBases.map((item) => (item.id === kb.id ? kb : item))
    })),

  applyEntry: (kbId, entry) =>
    set((state) => ({
      knowledgeBases: state.knowledgeBases.map((kb) =>
        kb.id === kbId
          ? {
              ...kb,
              updatedAt: entry.updatedAt,
              entries: kb.entries.map((item) => (item.id === entry.id ? entry : item))
            }
          : kb
      )
    }))
}))

// 系统主题变化时，如果设置为「跟随系统」则同步刷新
watchSystemTheme(() => useAppStore.getState().settings?.theme)

export function clearSetupDraft(): void {
  useAppStore.getState().clearSetupDraft()
}

export { EMPTY_DRAFT }
