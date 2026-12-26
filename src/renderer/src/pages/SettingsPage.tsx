import { useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_ANSWER_TEMPERATURE, clampAnswerTemperature } from '@shared/answerSampling'
import { MAX_FALLBACK_PROVIDERS } from '@shared/providerFallback'
import { PROVIDERS } from '@shared/providers'
import { formatAiErrorMessage } from '@shared/errorMessage'
import type { AIProvider, AppSettings } from '@shared/types'
import { clearSetupDraft, useAppStore } from '../lib/store'
import { useDraftValue } from '../lib/useDraftValue'
import { updaterActions, useUpdaterState } from '../lib/updaterStore'
import { DataAndUpdatesSection } from './settings/DataAndUpdatesSection'
import { ModelsSection } from './settings/ModelsSection'
import { OverlayAppearanceSection } from './settings/OverlayAppearanceSection'
import {
  SETTINGS_CATEGORIES,
  normalizeHexInput,
  type SettingsCategoryId
} from './settings/settingsShared'
import { ShortcutsSection } from './settings/ShortcutsSection'
import { VoiceSection } from './settings/VoiceSection'

export default function SettingsPage(): JSX.Element {
  const settings = useAppStore((state) => state.settings)
  const reloadSettings = useAppStore((state) => state.reloadSettings)
  const applySettings = useAppStore((state) => state.applySettings)
  const showToast = useAppStore((state) => state.showToast)

  const [query, setQuery] = useState('')
  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>('models')

  const [apiKeyInput, setApiKeyInput] = useState('')
  const [searchKeyInput, setSearchKeyInput] = useState('')
  const [volcanoAppId, setVolcanoAppId] = useState('')
  const [volcanoToken, setVolcanoToken] = useState('')
  const [volcanoApiKey, setVolcanoApiKey] = useState('')
  const [whisperKey, setWhisperKey] = useState('')
  const [testing, setTesting] = useState<'ai' | 'asr' | null>(null)
  const [asrTestResult, setAsrTestResult] = useState<{ text: string; ok: boolean } | null>(null)
  const [version, setVersion] = useState('')
  const [asrMasks, setAsrMasks] = useState<Record<string, string>>({})
  const [recordingShortcut, setRecordingShortcut] = useState(false)
  const [recordingAsrKey, setRecordingAsrKey] = useState<'microphone' | 'system' | 'mute' | null>(null)
  const [restarting, setRestarting] = useState(false)
  const updater = useUpdaterState()
  const [checkError, setCheckError] = useState('')
  const checkingForUpdate = updater.phase === 'checking'

  const toggleFallbackProvider = async (provider: AIProvider): Promise<void> => {
    const current = settings?.fallbackProviders ?? []
    const next = current.includes(provider)
      ? current.filter((item) => item !== provider)
      : [...current, provider].slice(0, MAX_FALLBACK_PROVIDERS)
    const updated = await window.api.settings.patch({ fallbackProviders: next })
    if (updated) applySettings(updated)
    showToast(
      next.length > 0
        ? `已更新备用模型链：${next.map((p) => PROVIDERS[p].shortLabel).join(' → ')}`
        : '已关闭备用模型故障转移',
      'success'
    )
  }

  const updateFirstTokenTimeout = async (ms: number): Promise<void> => {
    const updated = await window.api.settings.patch({ fallbackFirstTokenTimeoutMs: ms })
    if (updated) applySettings(updated)
  }

  const toggleBM25 = async (): Promise<void> => {
    const next = !settings?.enableBM25
    const updated = await window.api.settings.patch({ enableBM25: next })
    if (updated) applySettings(updated)
    showToast(next ? '已开启 BM25 深度混合检索（实验性）' : '已关闭 BM25 深度混合检索', 'success')
  }

  const toggleVolcanoDisableGzip = async (): Promise<void> => {
    const next = !settings?.volcanoDisableGzip
    const updated = await window.api.settings.patch({ volcanoDisableGzip: next })
    if (updated) applySettings(updated)
    showToast(
      next
        ? '已关闭火山 ASR 音频帧 Gzip 压缩（实验性）'
        : '已恢复火山 ASR 音频帧 Gzip 压缩（默认）',
      'success'
    )
  }

  const toggleKbRetrieval = async (): Promise<void> => {
    const next = !settings?.kbRetrievalEnabled
    const updated = await window.api.settings.patch({ kbRetrievalEnabled: next })
    if (updated) applySettings(updated)
    showToast(
      next
        ? '已开启大库检索：只用最相关的几条资料（小库不受影响）'
        : '已关闭大库检索：整库注入（小库更省且更准）',
      'success'
    )
  }

  const checkForUpdates = async (): Promise<void> => {
    if (checkingForUpdate) return
    setCheckError('')
    const result = await updaterActions.check()
    if (!result.ok && result.reason) setCheckError(result.reason)
  }

  const updaterStatus = (() => {
    switch (updater.phase) {
      case 'checking':
        return '正在连接更新服务器…'
      case 'available':
        return `发现新版本 v${updater.availableVersion}`
      case 'downloading':
        return `下载中 ${updater.percent}%`
      case 'downloaded':
        return '更新已下载，等待你确认重启'
      case 'unavailable':
        return '已是最新版本'
      case 'dev':
        return updater.message
      case 'error':
        return updater.message || '检查失败'
      default:
        return '尚未检查'
    }
  })()

  const restartApp = async (): Promise<void> => {
    if (restarting) return
    setRestarting(true)
    showToast('正在退出并重新启动应用…', 'success')
    await new Promise((resolve) => setTimeout(resolve, 700))
    await window.api.app.restart()
  }

  useEffect(() => {
    void window.api.app.version().then(setVersion)
    void Promise.all([
      window.api.settings.getAsrCredentialMasked('asr-volcano-app-key'),
      window.api.settings.getAsrCredentialMasked('asr-volcano-access-key'),
      window.api.settings.getAsrCredentialMasked('asr-whisper-api-key')
    ]).then(([appId, token, whisper]) => {
      setAsrMasks({
        'asr-volcano-app-key': appId as string,
        'asr-volcano-access-key': token as string,
        'asr-whisper-api-key': whisper as string
      })
    })
  }, [])

  const patch = async (value: Record<string, unknown>): Promise<void> => {
    const next = (await window.api.settings.patch(value)) as AppSettings
    if (next) applySettings(next)
  }

  const patchProviderValue = async (
    kind: 'apiURLs' | 'apiModels',
    value: string
  ): Promise<void> => {
    const current = useAppStore.getState().settings
    const target = current?.apiProvider ?? 'deepseek'
    await patch({ [kind]: { ...(current?.[kind] ?? {}), [target]: value } })
  }

  const hotwordsDraft = useDraftValue('settings:hotwords', settings?.hotwords ?? '', (value) =>
    void patch({ hotwords: value })
  )
  const correctionsDraft = useDraftValue(
    'settings:asr-corrections',
    settings?.asrCorrections ?? '',
    (value) => void patch({ asrCorrections: value })
  )
  const apiURLDraft = useDraftValue(
    `settings:api-url:${settings?.apiProvider ?? ''}`,
    settings
      ? settings.apiURLs[settings.apiProvider] || PROVIDERS[settings.apiProvider].defaultURL
      : '',
    (value) => void patchProviderValue('apiURLs', value)
  )
  const apiModelDraft = useDraftValue(
    `settings:api-model:${settings?.apiProvider ?? ''}`,
    settings
      ? settings.apiModels[settings.apiProvider] || PROVIDERS[settings.apiProvider].defaultModel
      : '',
    (value) => void patchProviderValue('apiModels', value)
  )
  const whisperURLDraft = useDraftValue(
    'settings:whisper-url',
    settings?.apiURLs['whisper'] || 'https://api.openai.com/v1',
    (value) => void patch({ apiURLs: { ...(settings?.apiURLs ?? {}), whisper: value } })
  )
  const whisperModelDraft = useDraftValue(
    'settings:whisper-model',
    settings?.apiModels['whisper'] || 'whisper-1',
    (value) => void patch({ apiModels: { ...(settings?.apiModels ?? {}), whisper: value } })
  )
  const titleFontDraft = useDraftValue(
    'settings:overlay-title-font-size',
    settings?.overlayTitleFontSize ?? 14,
    (value) => void patch({ overlayTitleFontSize: value }),
    200
  )
  const bodyFontDraft = useDraftValue(
    'settings:overlay-body-font-size',
    settings?.overlayBodyFontSize ?? 18,
    (value) => void patch({ overlayBodyFontSize: value }),
    200
  )
  const opacityDraft = useDraftValue(
    'settings:overlay-opacity',
    settings?.overlayOpacity ?? 0.94,
    (value) => void patch({ overlayOpacity: value }),
    200
  )
  const visibilityDraft = useDraftValue(
    'settings:overlay-visibility',
    settings?.overlayVisibility ?? 1,
    (value) => void patch({ overlayVisibility: value }),
    200
  )
  const autoHideDraft = useDraftValue(
    'settings:overlay-auto-hide',
    settings?.overlayAutoHideSeconds ?? 0,
    (value) => void patch({ overlayAutoHideSeconds: value }),
    200
  )
  const overlayWidthDraft = useDraftValue(
    'settings:overlay-width',
    settings?.overlayWidth ?? 620,
    (value) => void patch({ overlayWidth: Math.round(value) }),
    200
  )
  const overlayHeightDraft = useDraftValue(
    'settings:overlay-height',
    settings?.overlayHeight ?? 260,
    (value) => void patch({ overlayHeight: Math.round(value) }),
    200
  )

  const [bgColorInput, setBgColorInput] = useState(settings?.overlayBgColor ?? '#000000')
  const [textColorInput, setTextColorInput] = useState(settings?.overlayTextColor ?? '#FFFFFF')
  useEffect(() => {
    setBgColorInput(settings?.overlayBgColor ?? '#000000')
    setTextColorInput(settings?.overlayTextColor ?? '#FFFFFF')
  }, [settings?.overlayBgColor, settings?.overlayTextColor])

  const commitColor = (
    raw: string,
    key: 'overlayBgColor' | 'overlayTextColor',
    fallback: string
  ): void => {
    const normalized = normalizeHexInput(raw)
    if (!normalized) {
      if (key === 'overlayBgColor') setBgColorInput(settings?.overlayBgColor ?? fallback)
      else setTextColorInput(settings?.overlayTextColor ?? fallback)
      return
    }
    if (key === 'overlayBgColor') setBgColorInput(normalized)
    else setTextColorInput(normalized)
    void patch({ [key]: normalized })
  }

  const colorCommitTimer = useRef<number | null>(null)
  const scheduleColorCommit = (
    raw: string,
    key: 'overlayBgColor' | 'overlayTextColor',
    fallback: string
  ): void => {
    if (colorCommitTimer.current !== null) window.clearTimeout(colorCommitTimer.current)
    colorCommitTimer.current = window.setTimeout(() => {
      colorCommitTimer.current = null
      commitColor(raw, key, fallback)
    }, 250)
  }
  useEffect(
    () => () => {
      if (colorCommitTimer.current !== null) window.clearTimeout(colorCommitTimer.current)
    },
    []
  )

  const silenceDraft = useDraftValue(
    'settings:silence-duration',
    settings?.silenceDurationSeconds ?? 8,
    (value) => void patch({ silenceDurationSeconds: value }),
    200
  )
  const temperatureDraft = useDraftValue(
    'settings:answer-temperature',
    settings?.answerTemperature ?? DEFAULT_ANSWER_TEMPERATURE,
    (value) => void patch({ answerTemperature: Number(clampAnswerTemperature(value)) }),
    200
  )

  const visibleCategoryIds = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return new Set<SettingsCategoryId>(SETTINGS_CATEGORIES.map((c) => c.id))
    return new Set<SettingsCategoryId>(
      SETTINGS_CATEGORIES.filter(
        (c) => c.label.toLowerCase().includes(q) || c.keywords.toLowerCase().includes(q)
      ).map((c) => c.id)
    )
  }, [query])

  if (!settings) {
    return <div className="p-8 text-sm text-app-muted">加载中…</div>
  }

  const provider = settings.apiProvider

  const saveApiKey = async (): Promise<void> => {
    if (!apiKeyInput.trim()) return
    await window.api.settings.setApiKey(provider, apiKeyInput.trim())
    setApiKeyInput('')
    await reloadSettings()
    showToast('API Key 已加密保存', 'success')
  }

  const testAI = async (): Promise<void> => {
    setTesting('ai')
    try {
      const result = (await window.api.ai.testConnection(provider)) as string
      showToast(
        result.startsWith('✅') ? result : formatAiErrorMessage(result, '连接失败，请检查模型配置或网络后重试'),
        result.startsWith('✅') ? 'success' : 'error'
      )
    } catch (error) {
      showToast(formatAiErrorMessage(error, '连接失败，请检查模型配置或网络后重试'), 'error')
    } finally {
      setTesting(null)
    }
  }

  const saveSearchKey = async (): Promise<void> => {
    if (!searchKeyInput.trim()) return
    if (settings.searchProvider === 'off') {
      showToast('请先选择搜索服务商再保存 Key', 'error')
      return
    }
    await window.api.settings.setSecret(
      `search-api-key-${settings.searchProvider}`,
      searchKeyInput.trim()
    )
    setSearchKeyInput('')
    await reloadSettings()
    showToast('搜索 Key 已加密保存', 'success')
  }

  const saveVolcano = async (): Promise<void> => {
    if (volcanoApiKey.trim()) {
      await window.api.settings.setAsrCredential('asr-volcano-api-key', volcanoApiKey.trim())
      setVolcanoApiKey('')
    }
    if (volcanoAppId.trim()) {
      await window.api.settings.setAsrCredential('asr-volcano-app-key', volcanoAppId.trim())
      setVolcanoAppId('')
    }
    if (volcanoToken.trim()) {
      await window.api.settings.setAsrCredential('asr-volcano-access-key', volcanoToken.trim())
      setVolcanoToken('')
    }
    const masks = await Promise.all([
      window.api.settings.getAsrCredentialMasked('asr-volcano-api-key'),
      window.api.settings.getAsrCredentialMasked('asr-volcano-app-key'),
      window.api.settings.getAsrCredentialMasked('asr-volcano-access-key'),
      window.api.settings.getAsrCredentialMasked('asr-whisper-api-key')
    ])
    setAsrMasks({
      'asr-volcano-api-key': masks[0] as string,
      'asr-volcano-app-key': masks[1] as string,
      'asr-volcano-access-key': masks[2] as string,
      'asr-whisper-api-key': masks[3] as string
    })
    showToast('语音识别凭证已保存', 'success')
  }

  const saveWhisperKey = async (): Promise<void> => {
    if (!whisperKey.trim()) return
    await window.api.settings.setAsrCredential('asr-whisper-api-key', whisperKey.trim())
    setWhisperKey('')
    const masked = (await window.api.settings.getAsrCredentialMasked(
      'asr-whisper-api-key'
    )) as string
    setAsrMasks((prev) => ({ ...prev, 'asr-whisper-api-key': masked }))
    showToast('Whisper API Key 已保存', 'success')
  }

  const testASR = async (): Promise<void> => {
    setTesting('asr')
    setAsrTestResult(null)
    try {
      const result = (await window.api.asr.testConnection(settings.asrProvider)) as string
      const ok = result.startsWith('✅')
      setAsrTestResult({ text: result, ok })
      if (ok) showToast(result, 'success')
    } finally {
      setTesting(null)
    }
  }

  const changeDataDir = async (): Promise<void> => {
    const dir = (await window.api.settings.chooseDataDir()) as string | null
    if (dir) {
      await reloadSettings()
      showToast(`数据目录已切换到 ${dir}`, 'success')
    }
  }

  const clearAll = async (): Promise<void> => {
    if (
      !window.confirm(
        '确定清空全部数据？面试历史与自定义知识库将被删除（内置预设知识库将保留），此操作不可撤销。'
      )
    )
      return
    await window.api.settings.clearAllData()
    clearSetupDraft()
    showToast('数据已清空（内置预设知识库已保留）', 'success')
  }

  const exportBackup = async (): Promise<void> => {
    const res = await window.api.settings.exportBackup()
    if (!res.ok) {
      if (!res.canceled && res.error) showToast(res.error, 'error')
      return
    }
    const shotHint = res.hasShotsDir ? '（shots/ 图片目录未内嵌）' : ''
    showToast(
      `已导出备份：${res.kbCount} 个知识库、${res.sessionCount} 场会话${shotHint}`,
      'success'
    )
  }

  const importBackup = async (): Promise<void> => {
    if (
      !window.confirm(
        '从备份恢复将替换当前全部知识库与面试记录（恢复前会自动生成 .pre-restore-*.bak 备份）。是否继续？'
      )
    ) {
      return
    }
    const res = await window.api.settings.importBackup()
    if (!res.ok) {
      if (!res.canceled && res.error) showToast(res.error, 'error')
      return
    }
    const bakHint = res.backupFile ? `，原库已备份为 ${res.backupFile}` : ''
    showToast(`已恢复 ${res.kbCount} 个知识库、${res.sessionCount} 场会话${bakHint}`, 'success')
  }

  const jumpToCategory = (id: SettingsCategoryId): void => {
    setActiveCategory(id)
    const el = document.getElementById(`settings-cat-${id}`)
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="mx-auto max-w-[1060px] px-8 py-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-semibold leading-tight">设置</h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-app-muted">
            外观、接口与数据存储。改动即时保存。
          </p>
        </div>
        <div className="relative w-full max-w-[260px]">
          <input
            className="input h-9 w-full pl-3 pr-8 text-[13px]"
            data-testid="settings-search"
            placeholder="搜索设置项（如 热词、备份、字号）"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-1 text-xs text-app-muted hover:text-app-text"
            >
              ×
            </button>
          )}
        </div>
      </div>

      {/* macOS System Settings 双栏：左侧 180px 粘性分类导航 + 右侧全量锚点分组（保留 E2E 直接可达性） */}
      <div className="grid grid-cols-1 gap-8 md:grid-cols-[180px_minmax(0,1fr)]">
        <nav
          aria-label="设置分类"
          className="flex gap-1 overflow-x-auto md:sticky md:top-6 md:flex-col md:self-start"
        >
          {SETTINGS_CATEGORIES.map((category) => {
            const matched = visibleCategoryIds.has(category.id)
            const active = activeCategory === category.id && matched
            return (
              <button
                key={category.id}
                type="button"
                data-testid={`settings-nav-${category.id}`}
                data-active={active}
                disabled={!matched}
                onClick={() => jumpToCategory(category.id)}
                className={`shrink-0 rounded-lg px-3 py-2 text-left text-[13px] font-medium ${
                  !matched
                    ? 'cursor-not-allowed text-app-muted/40'
                    : active
                      ? 'bg-accent/12 text-app-text'
                      : 'text-app-muted hover:bg-app-surface-2 hover:text-app-text'
                }`}
              >
                {category.label}
              </button>
            )
          })}
        </nav>

        <div className="min-w-0">
          {visibleCategoryIds.size === 0 ? (
            <div className="rounded-xl border border-app-border/10 bg-app-surface p-8 text-center text-[13px] text-app-muted">
              未找到匹配「{query.trim()}」的设置分类。
            </div>
          ) : (
            <>
              {visibleCategoryIds.has('models') && (
                <ModelsSection
                  settings={settings}
                  apiModelDraft={apiModelDraft}
                  apiURLDraft={apiURLDraft}
                  temperatureDraft={temperatureDraft}
                  apiKeyInput={apiKeyInput}
                  setApiKeyInput={setApiKeyInput}
                  searchKeyInput={searchKeyInput}
                  setSearchKeyInput={setSearchKeyInput}
                  testing={testing}
                  patch={patch}
                  saveApiKey={saveApiKey}
                  saveSearchKey={saveSearchKey}
                  testAI={testAI}
                  toggleFallbackProvider={toggleFallbackProvider}
                  updateFirstTokenTimeout={updateFirstTokenTimeout}
                />
              )}

              {visibleCategoryIds.has('voice') && (
                <VoiceSection
                  settings={settings}
                  asrMasks={asrMasks}
                  volcanoApiKey={volcanoApiKey}
                  setVolcanoApiKey={setVolcanoApiKey}
                  volcanoAppId={volcanoAppId}
                  setVolcanoAppId={setVolcanoAppId}
                  volcanoToken={volcanoToken}
                  setVolcanoToken={setVolcanoToken}
                  whisperKey={whisperKey}
                  setWhisperKey={setWhisperKey}
                  whisperURLDraft={whisperURLDraft}
                  whisperModelDraft={whisperModelDraft}
                  hotwordsDraft={hotwordsDraft}
                  correctionsDraft={correctionsDraft}
                  testing={testing}
                  asrTestResult={asrTestResult}
                  patch={patch}
                  saveVolcano={saveVolcano}
                  saveWhisperKey={saveWhisperKey}
                  testASR={testASR}
                />
              )}

              {visibleCategoryIds.has('overlay') && (
                <OverlayAppearanceSection
                  settings={settings}
                  titleFontDraft={titleFontDraft}
                  bodyFontDraft={bodyFontDraft}
                  opacityDraft={opacityDraft}
                  visibilityDraft={visibilityDraft}
                  autoHideDraft={autoHideDraft}
                  overlayWidthDraft={overlayWidthDraft}
                  overlayHeightDraft={overlayHeightDraft}
                  silenceDraft={silenceDraft}
                  bgColorInput={bgColorInput}
                  setBgColorInput={setBgColorInput}
                  textColorInput={textColorInput}
                  setTextColorInput={setTextColorInput}
                  commitColor={commitColor}
                  scheduleColorCommit={scheduleColorCommit}
                  patch={patch}
                  showToast={showToast}
                />
              )}

              {visibleCategoryIds.has('shortcuts') && (
                <ShortcutsSection
                  settings={settings}
                  recordingShortcut={recordingShortcut}
                  setRecordingShortcut={setRecordingShortcut}
                  recordingAsrKey={recordingAsrKey}
                  setRecordingAsrKey={setRecordingAsrKey}
                  patch={patch}
                  reloadSettings={reloadSettings}
                  showToast={showToast}
                />
              )}

              {visibleCategoryIds.has('data') && (
                <DataAndUpdatesSection
                  settings={settings}
                  version={version}
                  updater={updater}
                  updaterStatus={updaterStatus}
                  checkError={checkError}
                  checkingForUpdate={checkingForUpdate}
                  restarting={restarting}
                  changeDataDir={changeDataDir}
                  exportBackup={exportBackup}
                  importBackup={importBackup}
                  clearAll={clearAll}
                  toggleKbRetrieval={toggleKbRetrieval}
                  toggleBM25={toggleBM25}
                  toggleVolcanoDisableGzip={toggleVolcanoDisableGzip}
                  checkForUpdates={checkForUpdates}
                  restartApp={restartApp}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
