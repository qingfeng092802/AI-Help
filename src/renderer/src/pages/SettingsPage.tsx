import { useEffect, useRef, useState } from 'react'
import { Toggle } from '../components/SettingsSection'
import {
  applyHotwordBudget,
  estimateHotwordTokens,
  HOTWORD_PRESETS,
  HOTWORD_TOKEN_LIMIT,
  MAX_TERM_CHARS,
  mergeHotwords,
  parseCorrectionsDetailed,
  parseHotwordsDetailed,
  trimHotwordsToBudget
} from '@shared/hotwords'
import { DEFAULT_FIRST_TOKEN_TIMEOUT_MS, MAX_FALLBACK_PROVIDERS } from '@shared/providerFallback'
import { PROVIDERS } from '@shared/providers'
import {
  clampAnswerTemperature,
  DEFAULT_ANSWER_TEMPERATURE,
  MAX_ANSWER_TEMPERATURE,
  MIN_ANSWER_TEMPERATURE
} from '@shared/answerSampling'
import { AI_PROVIDER_ORDER } from '@shared/types'
import type { AIProvider, ASRProvider, AppSettings, SearchProvider } from '@shared/types'
import { Field, Row, Section } from '../components/SettingsSection'
import { useAppStore } from '../lib/store'
import { useDraftValue } from '../lib/useDraftValue'
import {
  reopenUpdaterDialog,
  updaterActions,
  useUpdaterState
} from '../lib/updaterStore'

/* ============================ 小工具 ============================ */

const HEX_COLOR_RE = /^#([0-9A-F]{3}|[0-9A-F]{6})$/i

/** 归一化用户输入的 HEX；非法输入返回 null（调用方保持原值，不落库） */
function normalizeHexInput(raw: string): string | null {
  const trimmed = raw.trim().toUpperCase()
  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`
  return HEX_COLOR_RE.test(withHash) ? withHash : null
}

/**
 * 术语表的实时状态条：显示解析出的词数、估算 token 占用，超限时给出警告。
 *
 * token 数是**估算**（服务端用自己的 BPE 词表，客户端拿不到），所以文案里
 * 明确写「估算」，并且截断规则是「保留靠前的」—— 提示用户把重要的写前面。
 */
function HotwordStatus({
  text,
  provider,
  onTrim
}: {
  text: string
  provider: ASRProvider
  onTrim: () => void
}): JSX.Element {
  const parsed = parseHotwordsDetailed(text)
  const budget = applyHotwordBudget(parsed.words)
  const isVolcano = provider === 'volcano'
  const dropped = budget.words.slice(budget.kept.length)

  return (
    <div className="mb-4 text-xs leading-relaxed text-app-muted">
      <div>
        已解析 <span className="font-medium text-app-text">{budget.words.length}</span> 个热词，估算占用{' '}
        <span className="font-medium text-app-text">{budget.tokens}</span> / {budget.limit} tokens
        {!budget.truncated && ' · 在预算内'}
      </div>

      {/* 单条超长被截断时必须说出来：截断后的词匹配不到真实术语，等于该热词失效，
          而用户此前完全看不到任何提示 */}
      {parsed.truncated.length > 0 && (
        <div className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-2">
          <div className="text-status-danger">
            有 {parsed.truncated.length} 个词超过单条 {MAX_TERM_CHARS} 字符上限，已被截断。
            截断后的词大概率匹配不到真实术语，建议改写得更短：
          </div>
          <div className="mt-1 break-all text-app-text">
            {parsed.truncated.map((item) => `${item.original} → ${item.kept}`).join('；')}
          </div>
        </div>
      )}

      {budget.truncated && (
        <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2">
          <div className="text-status-warning">
            超出预算：实际只发送前 {budget.kept.length} 个，下面这 {budget.dropped}{' '}
            个词<strong>不会</strong>发给服务端（截断按顺序进行，保留靠前的）。
          </div>
          <div className="mt-1 break-all text-app-text">{dropped.join('、')}</div>
          <button type="button" className="btn-secondary mt-2 px-2 py-1 text-xs" onClick={onTrim}>
            裁剪到预算内（移除上面这些词）
          </button>
        </div>
      )}

      <div className="mt-1">
        {isVolcano
          ? '豆包：走 request.context 直传（序列化 JSON，含 hotwords 与 correct_words），双向流式端点上限约 100 tokens。'
          : 'Whisper：没有结构化热词字段，只能拼进 initial_prompt 做偏置，效果弱于豆包。'}
      </div>
    </div>
  )
}

/** 把键盘事件转成 Electron 的 accelerator 字符串 */
function toAccelerator(event: React.KeyboardEvent): string | null {
  const parts: string[] = []
  if (event.ctrlKey) parts.push('CommandOrControl')
  if (event.altKey) parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')
  if (event.metaKey && !event.ctrlKey) parts.push('Super')

  const key = event.key
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(key)) return null

  let mainKey = key
  if (key === ' ') mainKey = 'Space'
  else if (key.length === 1) mainKey = key.toUpperCase()
  else if (key.startsWith('Arrow')) mainKey = key.replace('Arrow', '')
  else if (key === 'Escape') return null

  if (parts.length === 0) return null
  parts.push(mainKey)
  return parts.join('+')
}

/* ============================ 页面 ============================ */

export default function SettingsPage(): JSX.Element {
  const settings = useAppStore((state) => state.settings)
  const reloadSettings = useAppStore((state) => state.reloadSettings)
  const applySettings = useAppStore((state) => state.applySettings)
  const showToast = useAppStore((state) => state.showToast)

  const toggleFallbackProvider = async (provider: AIProvider): Promise<void> => {
    const current = settings?.fallbackProviders ?? []
    const next = current.includes(provider)
      ? current.filter((item) => item !== provider)
      : [...current, provider].slice(0, MAX_FALLBACK_PROVIDERS)
    const updated = await window.api.settings.patch({ fallbackProviders: next })
    if (updated) applySettings(updated)
    showToast(
      next.length > 0 ? `已更新备用模型链：${next.map((p) => PROVIDERS[p].shortLabel).join(' → ')}` : '已关闭备用模型故障转移',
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

  const [apiKeyInput, setApiKeyInput] = useState('')
  const [searchKeyInput, setSearchKeyInput] = useState('')
  const [volcanoAppId, setVolcanoAppId] = useState('')
  const [volcanoToken, setVolcanoToken] = useState('')
  const [volcanoApiKey, setVolcanoApiKey] = useState('')
  const [whisperKey, setWhisperKey] = useState('')
  const [testing, setTesting] = useState<'ai' | 'asr' | null>(null)
  /** 语音连接测试结果 —— 常驻显示，失败原因很长，不能只靠会消失的 toast */
  const [asrTestResult, setAsrTestResult] = useState<{ text: string; ok: boolean } | null>(null)
  const [version, setVersion] = useState('')
  const [asrMasks, setAsrMasks] = useState<Record<string, string>>({})
  const [recordingShortcut, setRecordingShortcut] = useState(false)
  const [recordingAsrKey, setRecordingAsrKey] = useState<'microphone' | 'system' | 'mute' | null>(null)
  const [restarting, setRestarting] = useState(false)
  /** 更新状态从全局 store 读：托盘触发检查时，设置页也能同步显示 */
  const updater = useUpdaterState()
  const [checkError, setCheckError] = useState('')
  const checkingForUpdate = updater.phase === 'checking'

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

  /**
   * 完全退出当前进程并重新启动。
   *
   * 「开始/结束面试」只是换一场会话，**不会**换进程 —— 装了新版本后如果一直不退出
   * 旧进程，界面就永远是旧代码（这正是「按钮点了没反应」那类诡异问题的根源）。
   * 这里给用户一条一键切换到新版的明确路径。
   */
  const restartApp = async (): Promise<void> => {
    if (restarting) return
    setRestarting(true)
    showToast('正在退出并重新启动应用…', 'success')
    // 给 toast 一点渲染时间，否则窗口消失时用户什么都看不到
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

  /**
   * 设置写库。
   *
   * 用 IPC 返回值**就地更新** store，不再整体 `reloadSettings()`：整体回读会把旧值
   * 写回 store，而受控输入又绑在 store 上，正是「快速输入丢字 / 光标跳动」的根因。
   *
   * 之所以定义在 `if (!settings)` 提前 return 之前，是因为下面的本地草稿 Hook 依赖它，
   * 而 Hook 必须无条件调用。
   */
  const patch = async (value: Record<string, unknown>): Promise<void> => {
    const next = (await window.api.settings.patch(value)) as AppSettings
    if (next) applySettings(next)
  }

  /**
   * 改写「某个服务商的地址 / 模型」。
   *
   * 从 store 现取最新值再展开，避免闭包捕获到过期的 settings —— 防抖提交时
   * 从输入开始到真正落库之间可能已经过去了数百毫秒，用闭包里的旧对象会把
   * 期间发生的其它改动覆盖掉。
   */
  const patchProviderValue = async (
    kind: 'apiURLs' | 'apiModels',
    value: string
  ): Promise<void> => {
    const current = useAppStore.getState().settings
    const target = current?.apiProvider ?? 'deepseek'
    await patch({ [kind]: { ...(current?.[kind] ?? {}), [target]: value } })
  }

  /* --------------------- 受控输入的本地草稿 + 防抖 --------------------- */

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
  /** 显示强度：与不透明度相乘，给「再压淡一点」留一格滑杆 */
  const visibilityDraft = useDraftValue(
    'settings:overlay-visibility',
    settings?.overlayVisibility ?? 1,
    (value) => void patch({ overlayVisibility: value }),
    200
  )
  /** 闲置淡出：0 = 关闭 */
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
  /**
   * 提示板配色。
   *
   * 不用 `useDraftValue`：它在输入途中就会落库，而 "＃12" 这种半截值是非法
   * HEX。这里只在输入合法时提交 —— 用户每敲对一个完整色值，提示板立刻变；
   * 没敲完时保留原文，不把坏数据写进 settings.json。
   */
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
      // 非法输入：回显当前生效值，不落库
      if (key === 'overlayBgColor') setBgColorInput(settings?.overlayBgColor ?? fallback)
      else setTextColorInput(settings?.overlayTextColor ?? fallback)
      return
    }
    if (key === 'overlayBgColor') setBgColorInput(normalized)
    else setTextColorInput(normalized)
    void patch({ [key]: normalized })
  }
  /**
   * 取色器拖拽时每帧都会 onChange，而 settings:patch 是同步写盘的。
   * 250ms 防抖既保住「拖着看颜色」的实时感，又不会把磁盘打满。
   */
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

  if (!settings) {
    return <div className="p-8 text-sm text-app-muted">加载中…</div>
  }

  const provider = settings.apiProvider
  const meta = PROVIDERS[provider]

  /* ---------------------------- API ---------------------------- */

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
      showToast(result, result.startsWith('✅') ? 'success' : 'error')
    } finally {
      setTesting(null)
    }
  }

  /* -------------------------- 联网搜索 -------------------------- */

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

  /* ---------------------------- ASR ---------------------------- */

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
      // 失败原因可能很长（401 的诊断文案有两百多字），toast 3.6 秒就消失，
      // 用户根本读不完，所以同时放进常驻面板
      setAsrTestResult({ text: result, ok })
      if (ok) showToast(result, 'success')
    } finally {
      setTesting(null)
    }
  }

  /* ---------------------------- 其他 ---------------------------- */

  const changeDataDir = async (): Promise<void> => {
    const dir = (await window.api.settings.chooseDataDir()) as string | null
    if (dir) {
      await reloadSettings()
      showToast(`数据目录已切换到 ${dir}`, 'success')
    }
  }

  const clearAll = async (): Promise<void> => {
    if (!window.confirm('确定清空全部数据？面试历史与知识库将被删除，此操作不可撤销。')) return
    await window.api.settings.clearAllData()
    showToast('数据已清空', 'success')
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

  return (
    <div className="mx-auto max-w-[820px] px-10 py-10">
      {/* 视觉对齐远端 v1.3.0：页标题更大、下面一行灰字说明这页管什么，
          正文区更宽、分组间距更松。功能与入口一个没动。 */}
      <div className="mb-9">
        <h1 className="text-[28px] font-semibold leading-tight">设置</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-app-muted">
          外观、接口与数据存储。改动即时保存。
        </p>
      </div>

      {/* 外观 */}
      <Section title="外观">
        {/* 多语言尚未接入（BUG-06）。
            现状：界面文案硬编码中文；`lib/i18n.ts` 只准备了 zh 词表（en 为空表，
            因为 key 本身就是英文源串），而大量面向用户的文案（ASR 状态、握手诊断、
            AI 报错）是在主进程生成后经 IPC 送来的，逐页替换是大改造。
            在真正接入之前，这里**禁用**开关并写明原因，避免给出「切了就会变英文」的
            虚假预期。设置项 language 仍保留在 schema 中（前向兼容，无需迁移）。 */}
        <Row
          label="界面语言"
          hint="暂未生效：界面文案目前固定为简体中文。多语言需要把各页面文案与主进程返回的提示统一改为查表，属于独立改造，尚未接入。"
        >
          <div className="segmented opacity-60">
            {(
              [
                ['zh', '简体中文'],
                ['en', 'English']
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                disabled
                aria-disabled="true"
                title="暂未生效"
                data-active={settings.language === value}
                className="segmented-item cursor-not-allowed"
              >
                {label}
              </button>
            ))}
          </div>
        </Row>
        <Row label="主题">
          <div className="segmented">
            {(
              [
                ['dark', '深色'],
                ['light', '浅色'],
                ['system', '跟随系统']
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                data-active={settings.theme === value}
                className="segmented-item"
                onClick={() => void patch({ theme: value })}
              >
                {label}
              </button>
            ))}
          </div>
        </Row>
      </Section>

      {/* API 配置 */}
      <Section title="API 配置" description="正式面试、截图问答与公司调研共用这套全局配置">
        <Field label="服务商">
          <div className="flex flex-wrap gap-2">
            {AI_PROVIDER_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => void patch({ apiProvider: id as AIProvider })}
                className={`rounded-2xl border px-3.5 py-2 text-xs font-medium transition-colors ${
                  provider === id
                    ? 'border-accent bg-accent/12 text-app-text'
                    : 'border-app-border/10 bg-app-border/[0.03] text-app-muted hover:bg-app-surface-2'
                }`}
              >
                {PROVIDERS[id].shortLabel}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[13px] text-app-muted">{meta.help}</p>
        </Field>

        <Row
          label="当前模型"
          hint="可以直接输入。下拉里只是常见模型，聚合平台（超算互联网等）的模型名往往带后缀，例如 DeepSeek-V4.1-Flash-1017-Event。"
        >
          {/*
            这里必须允许自由输入，不能是纯 select。
            聚合平台（超算互联网 / 各家中转站）的模型名由服务端随时增删，
            且常带 `-Event` 这类客户端猜不出来的后缀；
            写死成 select 等于把「换模型」变成「改代码发版」。
            用 datalist 而不是 combobox：浏览器原生支持、无额外依赖、
            输入框仍可编辑，点条目时又能自动补全。
          */}
          <input
            className="input w-[320px]"
            list="api-model-options"
            value={apiModelDraft.value}
            onChange={(event) => apiModelDraft.setValue(event.target.value)}
            onBlur={apiModelDraft.flush}
            placeholder={meta.defaultModel}
          />
          <datalist id="api-model-options">
            {meta.models.map((model) => (
              <option key={model} value={model} />
            ))}
          </datalist>
        </Row>

        <Row label="API 地址">
          <input
            className="input w-[320px]"
            value={apiURLDraft.value}
            onChange={(event) => apiURLDraft.setValue(event.target.value)}
            onBlur={apiURLDraft.flush}
          />
        </Row>

        <Row
          label="API Key"
          hint={
            settings.apiKeyMasked[provider]
              ? `已保存：${settings.apiKeyMasked[provider]}（留空则不修改）`
              : meta.requiresKey
                ? '该服务商必须填写 API Key'
                : '本地 Ollama 通常不需要 API Key'
          }
        >
          <div className="flex gap-2">
            <input
              className="input w-[260px]"
              type="password"
              placeholder="粘贴 API Key 后点击保存"
              value={apiKeyInput}
              onChange={(event) => setApiKeyInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void saveApiKey()
              }}
            />
            <button
              type="button"
              className="btn-secondary shrink-0"
              disabled={!apiKeyInput.trim()}
              onClick={saveApiKey}
            >
              保存
            </button>
          </div>
        </Row>

        <Row
          label="回答温度"
          hint="越低越稳定、越高越有变化。0 = 每次几乎一致，适合复盘与复现；0.7 = 出厂默认，口语自然又不飘。⚠️ 最高级别警告：1.3 以上会导致模型乱码、中英混杂、语无伦次（实测 12 题十档：1.3 档总分从 7.2 掉到 5.83，Q11 出现多语种乱码），禁止用于正式作答。只改采样，不改提示词与知识库。"
        >
          <input
            type="range"
            min={MIN_ANSWER_TEMPERATURE}
            max={MAX_ANSWER_TEMPERATURE}
            step={0.1}
            className="w-[220px]"
            value={temperatureDraft.value}
            onChange={(event) => temperatureDraft.setValue(Number(event.target.value))}
            onPointerUp={temperatureDraft.flush}
            onBlur={temperatureDraft.flush}
          />
          <span className="w-12 text-right text-[13px] text-app-muted">
            {Number(temperatureDraft.value).toFixed(1)}
          </span>
          <button
            type="button"
            className="btn-secondary shrink-0"
            onClick={() => {
              temperatureDraft.setValue(DEFAULT_ANSWER_TEMPERATURE)
              temperatureDraft.flush()
            }}
          >
            恢复默认
          </button>
        </Row>

        <Row label="连接测试" hint="用当前地址、模型与 Key 发一个小请求，确认能通。">
          <button
            type="button"
            className="btn-secondary"
            disabled={testing === 'ai'}
            onClick={testAI}
          >
            {testing === 'ai' ? '测试中…' : '测试连接'}
          </button>
        </Row>

        <Row
          label="备用模型故障转移"
          hint={`可选最多 ${MAX_FALLBACK_PROVIDERS} 个备用服务商。主模型遇 429/5xx/网络故障或首字超时且尚未吐字时自动切换（需先为备机保存 API Key）。`}
        >
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {AI_PROVIDER_ORDER.filter((p) => p !== settings?.apiProvider).map((p) => {
              const selected = (settings?.fallbackProviders ?? []).includes(p)
              const orderIndex = (settings?.fallbackProviders ?? []).indexOf(p)
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => void toggleFallbackProvider(p)}
                  className={`rounded-md border px-2 py-1 text-xs transition-colors ${
                    selected
                      ? 'border-accent/50 bg-accent/15 text-app-text'
                      : 'border-app-border/15 bg-app-surface-2 text-app-muted hover:text-app-text'
                  }`}
                >
                  {selected ? `${orderIndex + 1}. ` : ''}
                  {PROVIDERS[p].shortLabel}
                </button>
              )
            })}
          </div>
        </Row>

        {(settings?.fallbackProviders?.length ?? 0) > 0 && (
          <Row
            label="首字超时切换阈值"
            hint="仅当配置了备用服务商时生效：主模型在此时间内未返回首个字，立即中止并切换备机。"
          >
            <input
              type="range"
              min={2000}
              max={15000}
              step={500}
              className="w-[180px]"
              value={settings?.fallbackFirstTokenTimeoutMs ?? DEFAULT_FIRST_TOKEN_TIMEOUT_MS}
              onChange={(event) => void updateFirstTokenTimeout(Number(event.target.value))}
            />
            <span className="w-12 text-right text-[13px] text-app-muted">
              {((settings?.fallbackFirstTokenTimeoutMs ?? DEFAULT_FIRST_TOKEN_TIMEOUT_MS) / 1000).toFixed(1)}s
            </span>
          </Row>
        )}
      </Section>

      {/**
       * 联网搜索单独一节，且明确写着「只用于公司调研」。
       * 用户看到「联网」很容易以为答题时也会搜——真那样首字延迟会从 697ms 翻到 1.1–2s，
       * 必须在界面上把这个边界说清楚，否则他会问「为什么答题没联网」。
       */}
      <Section
        title="联网搜索"
        description="只用于「公司调研」，答题时不联网（答题走知识库 + 模型自身知识）"
      >
        <Row
          label="搜索服务"
          hint="DeepSeek 搜索 ¥5 / 千次，一次公司调研约 ¥0.03（6 条结果算 6 次）。失败、无结果、超时都不计费。"
        >
          <div className="segmented">
            {(
              [
                ['deepseek', 'DeepSeek 搜索'],
                ['off', '关闭']
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                data-active={settings.searchProvider === value}
                className="segmented-item"
                onClick={() => void patch({ searchProvider: value as SearchProvider })}
              >
                {label}
              </button>
            ))}
          </div>
        </Row>

        <Row
          label="搜索 API Key"
          hint={
            settings.searchKeyMasked
              ? `已保存：${settings.searchKeyMasked}（留空则不修改）`
              : settings.apiKeyMasked.deepseek
                ? `未单独配置，将复用 DeepSeek 的模型 Key（${settings.apiKeyMasked.deepseek}）`
                : '未配置。填 DeepSeek 的 Key 即可，和上面模型那把是同一个'
          }
        >
          <div className="flex gap-2">
            <input
              className="input w-[260px]"
              type="password"
              placeholder="粘贴 Key 后点击保存（可留空复用模型 Key）"
              value={searchKeyInput}
              onChange={(event) => setSearchKeyInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void saveSearchKey()
              }}
            />
            <button
              type="button"
              className="btn-secondary shrink-0"
              disabled={!searchKeyInput.trim()}
              onClick={saveSearchKey}
            >
              保存
            </button>
          </div>
        </Row>
      </Section>

      {/* 语音识别 */}
      <Section
        title="语音识别"
        description="可在豆包流式识别与 Whisper 之间选择，前者延迟更低，后者对专有名词更宽容"
      >
        <Row label="识别服务">
          <div className="segmented">
            {(
              [
                ['volcano', '豆包语音识别 2.0'],
                ['whisper', 'Whisper API']
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                data-active={settings.asrProvider === value}
                className="segmented-item"
                onClick={() => void patch({ asrProvider: value as ASRProvider })}
              >
                {label}
              </button>
            ))}
          </div>
        </Row>

        <Row label="识别语言">
          <select
            className="input w-[220px]"
            value={settings.asrLanguage}
            onChange={(event) => void patch({ asrLanguage: event.target.value })}
          >
            <option value="zh-CN">中文（普通话）</option>
            <option value="en-US">English</option>
            <option value="auto">自动（跟随面试官，中英）</option>
          </select>
        </Row>

        {settings.asrProvider === 'volcano' ? (
          <>
            {/* API Key 放最前面并标为推荐：新控制台「快捷API接入」只签发这一个值。
                实测过——从新控制台开通的服务，授权只认 API Key；用旧版
                App ID + Access Token 去打，即使控制台显示「已开通」也会
                返回 load grant not found。所以两者都填时以 API Key 为准。 */}
            <Row
              label="API Key（推荐）"
              hint={
                asrMasks['asr-volcano-api-key']
                  ? `已保存：${asrMasks['asr-volcano-api-key']}（优先于下面的 App ID）`
                  : '控制台「快捷 API 接入 → 获取API Key」处复制，只需这一个值'
              }
            >
              <input
                className="input w-[260px]"
                type="password"
                placeholder="新控制台的 API Key"
                value={volcanoApiKey}
                onChange={(event) => setVolcanoApiKey(event.target.value)}
              />
            </Row>
            <Row label="App ID（旧版控制台，可选）">
              <input
                className="input w-[260px]"
                placeholder="旧版控制台「应用管理」里的 App ID"
                value={volcanoAppId}
                onChange={(event) => setVolcanoAppId(event.target.value)}
              />
            </Row>
            <Row label="Access Token（旧版控制台，可选）">
              <input
                className="input w-[260px]"
                type="password"
                placeholder="旧版控制台的 Access Token"
                value={volcanoToken}
                onChange={(event) => setVolcanoToken(event.target.value)}
              />
            </Row>
            <Field
              label="资源 ID"
              hint="需与控制台开通的套餐一致，否则握手会失败。推荐 2.0 小时版（seedasr）。"
            >
              <select
                className="input"
                value={settings.volcanoResourceId}
                onChange={(event) => void patch({ volcanoResourceId: event.target.value })}
              >
                <option value="volc.seedasr.sauc.duration">
                  volc.seedasr.sauc.duration（2.0 小时版 · 推荐）
                </option>
                <option value="volc.seedasr.sauc.concurrent">
                  volc.seedasr.sauc.concurrent（2.0 并发版）
                </option>
                <option value="volc.bigasr.sauc.duration">
                  volc.bigasr.sauc.duration（1.0 小时版 · 旧）
                </option>
                <option value="volc.bigasr.sauc.concurrent">
                  volc.bigasr.sauc.concurrent（1.0 并发版 · 旧）
                </option>
              </select>
            </Field>
            <Row label="保存">
              <button type="button" className="btn-secondary" onClick={saveVolcano}>
                保存豆包语音凭证
              </button>
            </Row>

            {/* 接入前必读：把最高频的两个坑提前说清楚。
                ① 开错服务类型（录音文件 vs 流式）
                ② 用错鉴权方式（App ID + Access Token vs API Key）
                这两个都真实踩过，且报错都只是一句笼统的 401。 */}
            <div className="my-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-[13px] leading-relaxed">
              <div className="mb-1 font-semibold text-amber-200">接入三步</div>
              <ol className="list-decimal space-y-1 pl-4 text-amber-100/90">
                <li>
                  控制台 <b>「快捷 API 接入」</b>，模型选
                  <b>豆包流式语音识别模型 2.0</b>（必须带「流式」二字）。
                  别选成 <b>「录音文件识别」</b>：那套走 HTTP 提交/轮询、且要求公网可访问的音频 URL，
                  与本项目的实时流式接口不通用，只开它一定连不上。
                </li>
                <li>
                  在同一页点 <b>「获取 API Key」</b>，把 Key 填到上面的
                  <b>API Key</b> 一栏即可，<b>不需要</b>再填 App ID 和 Access Token。
                  （实测：从新控制台开通的服务，授权只认 API Key；填旧版那套即使显示「已开通」也会被拒。）
                </li>
                <li>点上面的「测试语音识别连接」。失败时文案会直接显示服务端返回的原始原因。</li>
              </ol>
            </div>
          </>
        ) : (
          <>
            <Row label="Whisper API 地址">
              <input
                className="input w-[320px]"
                value={whisperURLDraft.value}
                onChange={(event) => whisperURLDraft.setValue(event.target.value)}
                onBlur={whisperURLDraft.flush}
              />
            </Row>
            <Row label="Whisper 模型">
              <input
                className="input w-[320px]"
                value={whisperModelDraft.value}
                onChange={(event) => whisperModelDraft.setValue(event.target.value)}
                onBlur={whisperModelDraft.flush}
              />
            </Row>
            <Row
              label="Whisper API Key"
              hint={
                asrMasks['asr-whisper-api-key']
                  ? `已保存：${asrMasks['asr-whisper-api-key']}`
                  : undefined
              }
            >
              <input
                className="input w-[260px]"
                type="password"
                value={whisperKey}
                onChange={(event) => setWhisperKey(event.target.value)}
              />
              <button
                type="button"
                className="btn-secondary shrink-0"
                disabled={!whisperKey.trim()}
                onClick={saveWhisperKey}
              >
                保存
              </button>
            </Row>
          </>
        )}

        <Field
          label="术语表（ASR 热词）"
          hint={`一行一条，支持「中文=English」或「中文 | English」对照写法，两边都会各自成为热词。越重要的越往上写。单条超过 ${MAX_TERM_CHARS} 字符会被截断，截断时下方会明确列出是哪几个词。`}
        >
          <textarea
            className="input"
            rows={7}
            spellCheck={false}
            placeholder={'Kubernetes\ngRPC\nRedis\n服务间通信 | inter-service communication'}
            value={hotwordsDraft.value}
            onChange={(event) => hotwordsDraft.setValue(event.target.value)}
            onBlur={hotwordsDraft.flush}
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-[13px] text-app-muted">一键填入：</span>
            {HOTWORD_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="btn-secondary px-2 py-1 text-xs"
                title={`新增约 ${estimateHotwordTokens(preset.terms)} tokens（已存在的词不会重复添加）`}
                onClick={() => hotwordsDraft.setValue(mergeHotwords(hotwordsDraft.value, preset.terms))}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </Field>

        <HotwordStatus
          text={hotwordsDraft.value}
          provider={settings.asrProvider}
          onTrim={() => hotwordsDraft.setValue(trimHotwordsToBudget(hotwordsDraft.value))}
        />

        {settings.asrProvider === 'volcano' && (
          <>
            <Field
              label="误听纠正（correct_words）"
              hint="一行一条「误听词=正确词」。识别完成后服务端精确替换——热词救不了发音跑偏的词（如英文专名被听成中文），这里能根治。与热词共享 100 token 预算，优先保留；每改一次只在下次开始识别时生效。"
            >
              <textarea
                className="input"
                rows={4}
                spellCheck={false}
                placeholder={'试驾物流=失效物理\n前去逼近=弦逼近\n陈岩=陈延'}
                value={correctionsDraft.value}
                onChange={(event) => correctionsDraft.setValue(event.target.value)}
                onBlur={correctionsDraft.flush}
              />
              {(() => {
                const { pairs, skipped } = parseCorrectionsDetailed(correctionsDraft.value)
                const tokens =
                  pairs.reduce((sum, p) => sum + estimateHotwordTokens([p.from, p.to]) + 1, 0)
                return (
                  <div className="mt-2 text-[13px] leading-relaxed text-app-muted">
                    <div>
                      已解析 <span className="font-medium text-app-text">{pairs.length}</span>{' '}
                      条纠正，估算占用{' '}
                      <span className="font-medium text-app-text">{tokens}</span> /{' '}
                      {HOTWORD_TOKEN_LIMIT} tokens（与热词共享，优先保留）
                      {skipped.length > 0 &&
                        ` · ${skipped.length} 行格式不对已跳过（需要「误听词=正确词」）`}
                    </div>
                  </div>
                )
              })()}
            </Field>
          </>
        )}

        {/* 双通道旁听：麦克风只进内存上下文，不触发回答、不落库。
            默认关闭 —— 它要多开一条识别会话，用户明确需要追问接话时才开。 */}
        <Row
          label="双通道旁听（麦克风上下文）"
          hint="系统音频照常听面试官；麦克风只收集你自己的话，用于理解「那个项目」这类追问的指代。不触发回答、不写入历史、不参与导出。"
        >
          <Toggle
            on={Boolean(settings?.captureCandidateAnswerContext)}
            onChange={() =>
              void patch({
                captureCandidateAnswerContext: !settings?.captureCandidateAnswerContext
              })
            }
            label="切换双通道旁听"
          />
        </Row>

        <Row label="连接测试">
          <button
            type="button"
            className="btn-secondary"
            disabled={testing === 'asr'}
            onClick={testASR}
          >
            {testing === 'asr' ? '测试中…' : '测试语音识别连接'}
          </button>
        </Row>

        {asrTestResult && (
          <div
            className={`my-4 rounded-xl border px-4 py-3 text-[13px] leading-relaxed text-app-text ${
              asrTestResult.ok
                ? 'border-emerald-500/30 bg-emerald-500/10'
                : 'border-red-500/30 bg-red-500/10'
            }`}
          >
            {asrTestResult.text}
          </div>
        )}
      </Section>

      {/* 截图 */}
      <Section title="截图">
        <Row label="截图模式">
          <div className="segmented">
            {(
              [
                ['manual', '手动框选'],
                ['preset', '预设区域']
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                data-active={settings.screenshotMode === value}
                className="segmented-item"
                onClick={() => void patch({ screenshotMode: value })}
              >
                {label}
              </button>
            ))}
          </div>
        </Row>

        <Row label="全局快捷键" hint="点击右侧按钮后直接按下想要的组合键">
          <button
            type="button"
            className={`input w-[220px] text-left ${recordingShortcut ? 'border-accent/50 ring-2 ring-accent/25' : ''}`}
            onClick={() => setRecordingShortcut(true)}
            onKeyDown={(event) => {
              if (!recordingShortcut) return
              event.preventDefault()
              const accelerator = toAccelerator(event)
              if (!accelerator) return
              setRecordingShortcut(false)
              void (async () => {
                await window.api.settings.patch({ screenshotShortcut: accelerator })
                const ok = (await window.api.app.setScreenshotShortcut(accelerator)) as boolean
                await reloadSettings()
                if (ok) showToast(`快捷键已设置为 ${accelerator}`, 'success')
                else showToast(`${accelerator} 已被其他程序占用，请换一个组合键`, 'error')
              })()
            }}
            onBlur={() => setRecordingShortcut(false)}
          >
            {recordingShortcut ? '请按下组合键…' : settings.screenshotShortcut}
          </button>
        </Row>

        {settings.screenshotRegion && (
          <Row label="当前预设区域" hint="下次手动框选会覆盖它">
            <span className="font-mono text-[13px] text-app-muted">
              {`${settings.screenshotRegion.width}×${settings.screenshotRegion.height} @ (${settings.screenshotRegion.x}, ${settings.screenshotRegion.y})`}
            </span>
          </Row>
        )}
      </Section>

      {/* 提示板 */}
      <Section title="提示板" description="外观与尺寸；屏幕共享隐藏、兼容模式已移到左侧「提示板」">
        <Field
          label="语音源全局热键"
          hint="在会议软件/浏览器里直接按，不用切窗口（提示板不抢焦点收不到键盘，只能用全局热键）。同一个热键再按一次＝静音。点击后按下组合键即可，留空/清除表示不注册。"
        >
          <div className="space-y-2">
            {(
              [
                ['microphone', '麦克风'],
                ['system', '系统音频'],
                ['mute', '静音']
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="flex items-center gap-2">
                <span className="w-16 shrink-0 text-xs text-app-muted">{label}</span>
                <button
                  type="button"
                  className={`input flex-1 text-left ${
                    recordingAsrKey === key ? 'border-accent/50 ring-2 ring-accent/25' : ''
                  }`}
                  onClick={() => setRecordingAsrKey(key)}
                  onKeyDown={(event) => {
                    if (recordingAsrKey !== key) return
                    event.preventDefault()
                    const accelerator = toAccelerator(event)
                    if (!accelerator) return
                    setRecordingAsrKey(null)
                    void (async () => {
                      await window.api.settings.patch({
                        asrShortcuts: { ...settings.asrShortcuts, [key]: accelerator }
                      })
                      const conflicts = (await window.api.app.applyAsrShortcuts()) as string[]
                      await reloadSettings()
                      if (conflicts.length) {
                        showToast(`以下热键未生效：${conflicts.join('、')}`, 'error')
                      } else {
                        showToast(`${label} 热键已设置为 ${accelerator}`, 'success')
                      }
                    })()
                  }}
                  onBlur={() => setRecordingAsrKey(null)}
                >
                  {recordingAsrKey === key ? '请按下组合键…' : settings.asrShortcuts[key] || '未设置'}
                </button>
                <button
                  type="button"
                  className="btn-secondary shrink-0 px-2 py-1 text-xs"
                  onClick={async () => {
                    await window.api.settings.patch({
                      asrShortcuts: { ...settings.asrShortcuts, [key]: '' }
                    })
                    await window.api.app.applyAsrShortcuts()
                    await reloadSettings()
                    showToast(`${label} 热键已清除`, 'success')
                  }}
                >
                  清除
                </button>
              </div>
            ))}
          </div>
        </Field>

        <Row label="问题标题字号" hint="题目只用来定位，建议保持偏小">
          <input
            type="range"
            min={11}
            max={20}
            step={1}
            data-testid="settings-title-font-size"
            className="w-[220px]"
            value={titleFontDraft.value}
            onChange={(event) => titleFontDraft.setValue(Number(event.target.value))}
            onPointerUp={titleFontDraft.flush}
            onBlur={titleFontDraft.flush}
          />
          <span
            className="w-14 text-right text-[13px] text-app-muted"
            data-testid="settings-title-font-size-value"
          >
            {titleFontDraft.value} px
          </span>
        </Row>

        <Row label="正文字号">
          <input
            type="range"
            min={14}
            max={28}
            step={1}
            data-testid="settings-body-font-size"
            className="w-[220px]"
            value={bodyFontDraft.value}
            onChange={(event) => bodyFontDraft.setValue(Number(event.target.value))}
            onPointerUp={bodyFontDraft.flush}
            onBlur={bodyFontDraft.flush}
          />
          <span
            className="w-14 text-right text-[13px] text-app-muted"
            data-testid="settings-body-font-size-value"
          >
            {bodyFontDraft.value} px
          </span>
        </Row>

        <Row label="不透明度">
          <input
            type="range"
            min={0.5}
            max={1}
            step={0.02}
            className="w-[220px]"
            value={opacityDraft.value}
            onChange={(event) => opacityDraft.setValue(Number(event.target.value))}
            onPointerUp={opacityDraft.flush}
            onBlur={opacityDraft.flush}
          />
          <span className="w-14 text-right text-[13px] text-app-muted">
            {Math.round(opacityDraft.value * 100)}%
          </span>
        </Row>

        <Row
          label="显示强度"
          hint="与不透明度相乘：想把提示板压得更淡又不改基础透明度时用；0% 完全不显示（共享屏幕时彻底抹掉），拖回去即可恢复"
        >
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            className="w-[220px]"
            value={visibilityDraft.value}
            onChange={(event) => visibilityDraft.setValue(Number(event.target.value))}
            onPointerUp={visibilityDraft.flush}
            onBlur={visibilityDraft.flush}
          />
          <span className="w-14 text-right text-[13px] text-app-muted">
            {Math.round(visibilityDraft.value * 100)}%
          </span>
        </Row>

        <Row
          label="闲置淡出"
          hint="停手一段时间后把提示板压到 15%，鼠标一动或新答案进来立即恢复；流式输出期间不淡。0 = 关闭"
        >
          <input
            type="range"
            min={0}
            max={120}
            step={5}
            className="w-[220px]"
            value={autoHideDraft.value}
            onChange={(event) => autoHideDraft.setValue(Number(event.target.value))}
            onPointerUp={autoHideDraft.flush}
            onBlur={autoHideDraft.flush}
          />
          <span className="w-16 text-right text-[13px] text-app-muted">
            {autoHideDraft.value > 0 ? `${autoHideDraft.value} 秒` : '关闭'}
          </span>
        </Row>

        {/* 尺寸：既能拖动提示板右下角的手柄，也能在这里精确设置。
            两者写同一份设置，滑块改动同样会立即作用到窗口上。
            窗口缩放**立即**生效（跟手），设置落库走防抖。 */}
        <Row label="宽度" hint="也可以直接拖动提示板右下角的手柄调整">
          <input
            type="range"
            min={360}
            max={1100}
            step={10}
            className="w-[220px]"
            value={overlayWidthDraft.value}
            onChange={(event) => {
              const width = Number(event.target.value)
              overlayWidthDraft.setValue(width)
              void window.api.overlay.resizeTo(width, overlayHeightDraft.value)
            }}
            onPointerUp={overlayWidthDraft.flush}
            onBlur={overlayWidthDraft.flush}
          />
          <span className="w-14 text-right text-[13px] text-app-muted">
            {overlayWidthDraft.value} px
          </span>
        </Row>

        <Row label="高度">
          <input
            type="range"
            min={160}
            max={900}
            step={10}
            className="w-[220px]"
            value={overlayHeightDraft.value}
            onChange={(event) => {
              const height = Number(event.target.value)
              overlayHeightDraft.setValue(height)
              void window.api.overlay.resizeTo(overlayWidthDraft.value, height)
            }}
            onPointerUp={overlayHeightDraft.flush}
            onBlur={overlayHeightDraft.flush}
          />
          <span className="w-14 text-right text-[13px] text-app-muted">
            {overlayHeightDraft.value} px
          </span>
        </Row>

        <Row label="尺寸重置">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              // 先覆盖本地草稿再立即落库：否则「拖过滑块 → 点恢复默认」时，
              // 滑块那次抖动提交会在防抖到期后用旧尺寸把 620×260 覆盖掉。
              overlayWidthDraft.setValue(620)
              overlayHeightDraft.setValue(260)
              overlayWidthDraft.flush()
              overlayHeightDraft.flush()
              void window.api.overlay.resizeTo(620, 260)
              showToast('提示板尺寸已恢复默认', 'success')
            }}
          >
            恢复默认尺寸（620 × 260）
          </button>
        </Row>

        {/* 配色：底色与不透明度叠加，文字色直接驱动 --app-text，
            因此正文、标题、状态文案会一起跟随，不需要逐元素改样式。 */}
        <Row label="提示板底色" hint="默认 #000000；只改色调，透明度仍由上面那条控制">
          <input
            type="color"
            className="h-8 w-10 cursor-pointer rounded border border-app-border bg-transparent"
            value={normalizeHexInput(bgColorInput) ?? '#000000'}
            onChange={(event) => {
              const next = event.target.value.toUpperCase()
              setBgColorInput(next)
              scheduleColorCommit(next, 'overlayBgColor', '#000000')
            }}
            onBlur={() => commitColor(bgColorInput, 'overlayBgColor', '#000000')}
          />
          <input
            className="input w-[110px]"
            spellCheck={false}
            value={bgColorInput}
            onChange={(event) => {
              const next = event.target.value
              setBgColorInput(next)
              const normalized = normalizeHexInput(next)
              if (normalized) void patch({ overlayBgColor: normalized })
            }}
            onBlur={() => commitColor(bgColorInput, 'overlayBgColor', '#000000')}
          />
        </Row>

        <Row label="提示板文字色" hint="默认 #FFFFFF">
          <input
            type="color"
            className="h-8 w-10 cursor-pointer rounded border border-app-border bg-transparent"
            value={normalizeHexInput(textColorInput) ?? '#FFFFFF'}
            onChange={(event) => {
              const next = event.target.value.toUpperCase()
              setTextColorInput(next)
              scheduleColorCommit(next, 'overlayTextColor', '#FFFFFF')
            }}
            onBlur={() => commitColor(textColorInput, 'overlayTextColor', '#FFFFFF')}
          />
          <input
            className="input w-[110px]"
            spellCheck={false}
            value={textColorInput}
            onChange={(event) => {
              const next = event.target.value
              setTextColorInput(next)
              const normalized = normalizeHexInput(next)
              if (normalized) void patch({ overlayTextColor: normalized })
            }}
            onBlur={() => commitColor(textColorInput, 'overlayTextColor', '#FFFFFF')}
          />
        </Row>

        {/* 仅答案：提示词与渲染层同时收掉「解析 / 思路」这类元说明。
            默认关闭 —— 原理题仍需要机制，用户按场景手动开。 */}
        <Row
          label="仅答案模式"
          hint="只给能直接念出口的答案，不展开「解析 / 思路 / 为什么」。适合追问与快问快答；原理题建议关闭。"
        >
          <Toggle
            on={Boolean(settings?.answerOnlyMode)}
            onChange={() => void patch({ answerOnlyMode: !settings?.answerOnlyMode })}
            label="切换仅答案模式"
          />
        </Row>

        <Row label="静音判定时长" hint="连续静音超过该时长后，提示板会显示「转写中」">
          <input
            type="range"
            min={2}
            max={20}
            step={1}
            className="w-[220px]"
            value={silenceDraft.value}
            onChange={(event) => silenceDraft.setValue(Number(event.target.value))}
            onPointerUp={silenceDraft.flush}
            onBlur={silenceDraft.flush}
          />
          <span className="w-10 text-right text-[13px] text-app-muted">
            {silenceDraft.value}s
          </span>
        </Row>

      </Section>

      {/* 数据存储 */}
      <Section title="数据存储">
        <Row label="当前目录" hint={settings.dataDir}>
          <button
            type="button"
            className="btn-secondary shrink-0"
            onClick={() => void window.api.app.openDataDir()}
          >
            打开
          </button>
        </Row>
        <Row label="维护">
          <button type="button" className="btn-secondary" onClick={changeDataDir}>
            更改目录
          </button>
          <button type="button" className="btn-secondary" onClick={() => void exportBackup()}>
            导出备份
          </button>
          <button type="button" className="btn-secondary" onClick={() => void importBackup()}>
            从备份恢复
          </button>
          <button type="button" className="btn-danger" onClick={clearAll}>
            清空全部数据
          </button>
        </Row>
      </Section>

      {/* 关于 */}
      <Section title="高级" description="实验性检索能力，默认关闭">
        <Row
          label="大库自动检索"
          hint="资料库超过 30 条或 1.5 万字时，只挑最相关的 5 条注入（其余不进提示词）。资料少时不生效——整库注入的缓存命中率更高、也不会挑错条目。"
        >
          <span className="text-[13px] text-app-muted">
            {settings?.kbRetrievalEnabled ? '已开启' : '已关闭（默认）'}
          </span>
          <Toggle
            on={Boolean(settings?.kbRetrievalEnabled)}
            onChange={() => void toggleKbRetrieval()}
            label="切换大库自动检索"
          />
        </Row>
        <Row
          label="启用深度混合检索（BM25）"
          hint="启用深度混合检索（BM25）。当常规匹配找不到资料时，通过模糊分词尝试召回。可能会引入少量无关条目。"
        >
          <span className="text-[13px] text-app-muted">
            {settings?.enableBM25 ? '已开启（实验性）' : '已关闭（默认）'}
          </span>
          <Toggle
            on={Boolean(settings?.enableBM25)}
            onChange={() => void toggleBM25()}
            label="切换深度混合检索"
          />
        </Row>
        <Row
          label="火山 ASR 跳过音频 Gzip 压缩"
          hint="实验性：仅在确认豆包服务端支持未压缩帧时开启，可降低音频发送端的 CPU 与压缩延迟。"
        >
          <span className="text-[13px] text-app-muted">
            {settings?.volcanoDisableGzip ? '已开启（实验性）' : '已关闭（默认）'}
          </span>
          <Toggle
            on={Boolean(settings?.volcanoDisableGzip)}
            onChange={() => void toggleVolcanoDisableGzip()}
            label="切换火山 ASR Gzip 压缩"
          />
        </Row>
      </Section>

      <Section title="关于">
        {/* 这一页可能被共享出去（有些面试官要求共享整个屏幕），所以不写产品名。 */}
        <p className="mb-2 px-1 text-[13px] leading-relaxed text-app-muted">
          Notes · v{version || '—'}
          <br />
          实时面试辅助工具：语音转写 → 识别问题 → 生成口语化答案，全程在悬浮提示板里完成。
          <br />
          使用实时提示、录音、系统音频或屏幕捕获前，请确认符合面试方规则、当地法律与第三方服务条款。
        </p>
        <Row
          label="检查更新"
          hint="只在你点击时检查，不会后台自动下载或重启。发现新版本后可查看更新说明，选择「稍后提醒」或「立即更新」；下载完成后仍需你确认才会重启安装。"
        >
          <span className="text-[13px] text-app-muted" data-testid="updater-status">
            {updaterStatus}
          </span>
          {updater.dismissed && ['available', 'downloading', 'downloaded'].includes(updater.phase) && (
            <button
              type="button"
              className="text-[13px] text-accent underline underline-offset-2"
              onClick={reopenUpdaterDialog}
            >
              查看更新状态
            </button>
          )}
          <button
            type="button"
            className="btn-secondary shrink-0"
            data-testid="check-update-button"
            disabled={checkingForUpdate}
            onClick={() => void checkForUpdates()}
          >
            {checkingForUpdate ? '检查中...' : '检查更新'}
          </button>
        </Row>
        {checkError && (
          <p className="pb-4 text-[13px] leading-relaxed text-app-muted">{checkError}</p>
        )}
        <Row
          label="重启应用"
          hint="完全退出当前进程并重新启动。安装了新版本之后点这里，旧进程里的界面才会换成新版（「开始/结束面试」只是换会话，不会换进程）。"
        >
          <button
            type="button"
            className="btn-secondary shrink-0"
            disabled={restarting}
            onClick={() => void restartApp()}
          >
            {restarting ? '正在重启…' : '重启应用'}
          </button>
        </Row>
      </Section>
    </div>
  )
}
