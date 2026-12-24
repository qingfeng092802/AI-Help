import { useEffect, useState } from 'react'
import {
  CLICK_THROUGH_SHORTCUT,
  SHORTCUT_SHEET_SHORTCUT,
  buildHotkeyEntries,
  formatAccelerator,
  groupHotkeyEntries
} from '@shared/hotkeys'
import { Keycap } from '../components/ui/Keycap'
import OverlayAnswer from '../components/OverlayAnswer'
import { hexToRgbTriplet, hexToRgba } from '../overlay/hooks/useOverlaySettings'
import { Field, Section, Toggle } from '../components/SettingsSection'
import { useAppStore } from '../lib/store'

const PREVIEW_SAMPLE_ANSWER =
  '核心思路是把读多写少的热点数据放在多级缓存里，避免直接打穿数据库。我们线上先用 Redis 承接 95% 的查询，配合本地 LRU 减少网络 RTT，再通过布隆过滤器拦截不存在的键；实测 P99 从 180ms 降到 24ms。*解析：先抛结论句与量化收益，再按分层顺序展开，面试官更容易抓住重点。*'

/** 档位的中文名，用于开关后的提示文案 */
const ANSWER_FILTER_LABELS: Record<string, string> = {
  off: '关闭',
  relaxed: '宽松',
  standard: '标准',
  strict: '严格'
}

/**
 * 提示板（悬浮板）专用页。
 *
 * 为什么单独一项：这两项在面试用得最多，也最容易出问题（屏幕共享时露馅、点了没反应），
 * 埋在「设置」里翻半天不现实。字号、尺寸、快捷键这类低频外观设置仍留在「设置」页。
 */
export default function OverlayPage(): JSX.Element {
  const settings = useAppStore((state) => state.settings)
  const applySettings = useAppStore((state) => state.applySettings)
  const reloadSettings = useAppStore((state) => state.reloadSettings)
  const overlayVisible = useAppStore((state) => state.overlayVisible)
  const setOverlayVisible = useAppStore((state) => state.setOverlayVisible)
  const setPage = useAppStore((state) => state.setPage)
  const showToast = useAppStore((state) => state.showToast)
  const [clickThrough, setClickThrough] = useState(false)
  const [duo, setDuo] = useState<{
    running: boolean
    host: string | null
    hosts: string[]
    url: string | null
    qrSvg: string | null
    connectedClients: number
  } | null>(null)
  const [duoBusy, setDuoBusy] = useState(false)

  useEffect(() => {
    void window.api.overlay.isClickThrough().then((value) => setClickThrough(value === true))
    void window.api.duo.status().then((status) => setDuo(status))
    const unsubClick = window.api.subscribe('overlay:click-through-changed', (value) =>
      setClickThrough(value === true)
    )
    const unsubDuo = window.api.subscribe('duo:status-changed', (status) =>
      setDuo(status as typeof duo)
    )
    return () => {
      unsubClick()
      unsubDuo()
    }
  }, [])

  const toggleDuo = async (preferredHost?: string): Promise<void> => {
    if (duoBusy) return
    setDuoBusy(true)
    try {
      const next = duo?.running && !preferredHost
        ? await window.api.duo.stop()
        : await window.api.duo.start(preferredHost)
      setDuo(next)
      showToast(next.running ? '手机副屏已开启（纯内网）' : '手机副屏已关闭', 'info')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '手机副屏操作失败', 'error')
    } finally {
      setDuoBusy(false)
    }
  }

  const refreshDuo = async (): Promise<void> => {
    const next = await window.api.duo.refreshToken()
    setDuo(next)
    showToast('已刷新访问令牌，旧连接已断开', 'success')
  }

  const copyDuoUrl = async (): Promise<void> => {
    if (!duo?.url) return
    try {
      await navigator.clipboard.writeText(duo.url)
      showToast('已复制局域网链接', 'success')
    } catch {
      showToast('复制失败，请手动选中复制', 'error')
    }
  }

  const toggleClickThrough = async (): Promise<void> => {
    const next = await window.api.overlay.setClickThrough(!clickThrough)
    setClickThrough(next)
    showToast(
      next
        ? `已开启鼠标穿透（按 ${formatAccelerator(CLICK_THROUGH_SHORTCUT)} 恢复交互）`
        : '已关闭鼠标穿透，提示板恢复可点击',
      'info'
    )
  }

  if (!settings) return <div className="text-sm text-app-muted">加载中…</div>

  const toggleVisible = async (): Promise<void> => {
    const visible = (await window.api.overlay.toggle()) as boolean
    setOverlayVisible(visible)
    showToast(visible ? '提示板已显示' : '提示板已隐藏', 'info')
  }

  const toggleContentProtection = async (): Promise<void> => {
    const next = !settings.hiddenFromScreenCapture
    await window.api.overlay.setContentProtection(next)
    await reloadSettings()
    showToast(next ? '提示板已从屏幕捕获中排除' : '提示板恢复可见', 'success')
  }

  const toggleSpeakerGating = async (): Promise<void> => {
    const next = !settings.speakerGating
    await window.api.overlay.setSpeakerGating(next)
    await reloadSettings()
    showToast(next ? '已开启说话人判定' : '已关闭说话人判定', 'success')
  }

  /**
   * 自答内容过滤档位（off / relaxed / standard / strict）。
   *
   * 与上面的电平门控是两条独立防线：凡是出现「我在回答却被当成新问题再答一遍」
   * 的情况，都先动这里——它不依赖麦克风电平，笔记本内置麦和外放环境一样有效。
   */
  const changeAnswerFilter = async (level: string): Promise<void> => {
    const applied = await window.api.asr.setAnswerFilterLevel(level)
    await reloadSettings()
    showToast(
      applied === 'off'
        ? '已关闭自答过滤'
        : `自答过滤：${ANSWER_FILTER_LABELS[applied] ?? applied}`,
      'success'
    )
  }

  const toggleOpaque = async (): Promise<void> => {
    const next = !settings.overlayOpaque
    const updated = await window.api.settings.patch({ overlayOpaque: next })
    if (updated) applySettings(updated)
    // 透明度只在窗口创建时生效，所以这里要重建提示板窗口
    await window.api.overlay.applyRenderMode()
    await reloadSettings()
    showToast(next ? '已切换为不透明窗口' : '已恢复透明窗口', 'success')
  }

  const patchOverlay = async (patch: Record<string, unknown>): Promise<void> => {
    const updated = await window.api.settings.patch(patch)
    if (updated) applySettings(updated)
  }

  const effectiveOpacity = Math.max(
    0.2,
    Math.min(1, (settings.overlayOpacity ?? 0.94) * (settings.overlayVisibility ?? 1))
  )

  return (
    <div className="mx-auto max-w-[1040px] px-8 py-8">
      <div className="mb-8">
        <h1 className="text-[24px] font-semibold leading-tight tracking-tight">提示板</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-app-muted">
          悬浮窗不抢焦点（focusable: false），以下快捷键在会议软件全屏或聚焦时同样生效。
        </p>
      </div>

      {/* 左控右看 1:1 实时预览沙盒 */}
      <Section
        title="实时预览沙盒"
        description="左侧调整实时同步到真实提示板，右侧在模拟会议背景下渲染真实 OverlayAnswer 组件"
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(340px,440px)]">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[13px] text-app-text">问题标题字号</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={11}
                  max={20}
                  step={1}
                  className="w-[140px]"
                  value={settings.overlayTitleFontSize}
                  onChange={(event) =>
                    void patchOverlay({ overlayTitleFontSize: Number(event.target.value) })
                  }
                />
                <span className="w-11 text-right font-mono text-xs tabular-nums text-app-muted">
                  {settings.overlayTitleFontSize}px
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-[13px] text-app-text">正文字号</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={14}
                  max={28}
                  step={1}
                  className="w-[140px]"
                  value={settings.overlayBodyFontSize}
                  onChange={(event) =>
                    void patchOverlay({ overlayBodyFontSize: Number(event.target.value) })
                  }
                />
                <span className="w-11 text-right font-mono text-xs tabular-nums text-app-muted">
                  {settings.overlayBodyFontSize}px
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-[13px] text-app-text">不透明度</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0.5}
                  max={1}
                  step={0.02}
                  className="w-[140px]"
                  value={settings.overlayOpacity}
                  onChange={(event) =>
                    void patchOverlay({ overlayOpacity: Number(event.target.value) })
                  }
                />
                <span className="w-11 text-right font-mono text-xs tabular-nums text-app-muted">
                  {Math.round(settings.overlayOpacity * 100)}%
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-app-border/[0.06] pt-3">
              <div>
                <div className="text-[13px] text-app-text">仅答案模式</div>
                <div className="text-xs text-app-muted">剥离「*解析：*」类元说明</div>
              </div>
              <Toggle
                on={Boolean(settings.answerOnlyMode)}
                onChange={() => void patchOverlay({ answerOnlyMode: !settings.answerOnlyMode })}
                label="切换预览仅答案模式"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                className="btn-secondary h-8 px-3 text-xs"
                onClick={() => setPage('settings')}
              >
                打开完整配色与尺寸设置
              </button>
              <span className="font-mono text-[11px] tabular-nums text-app-muted">
                底色 {settings.overlayBgColor} · 文字 {settings.overlayTextColor}
              </span>
            </div>
          </div>

          {/* 模拟视频会议底图 */}
          <div className="relative overflow-hidden rounded-xl border border-app-border/15 bg-[radial-gradient(circle_at_20%_20%,rgba(201,138,50,0.18),transparent_48%),linear-gradient(135deg,#242933_0%,#191d24_55%,#27211d_100%)] p-3.5">
            <div className="mb-2 flex items-center justify-between text-[10px] text-white/55">
              <span>模拟视频会议画面</span>
              <span className="tabular-nums">
                {settings.overlayWidth} × {settings.overlayHeight}
              </span>
            </div>
            <div
              className="overflow-hidden rounded-xl border border-white/15 shadow-lg"
              style={{
                ['--app-text' as string]: hexToRgbTriplet(settings.overlayTextColor || '#FFFFFF'),
                background: hexToRgba(settings.overlayBgColor || '#000000', effectiveOpacity),
                color: settings.overlayTextColor || '#FFFFFF'
              }}
            >
              <div className="glass-chrome flex items-center justify-between border-b border-white/10 px-3 py-1.5 text-[11px]">
                <span className="font-medium opacity-90">监听中 · 系统音频</span>
                <span className="font-mono text-[10px] opacity-65 tabular-nums">126 字 · 约 25s</span>
              </div>
              <div className="border-l-2 border-accent px-3.5 py-2.5">
                <div
                  className="mb-1.5 font-medium opacity-75"
                  style={{ fontSize: `${settings.overlayTitleFontSize}px` }}
                >
                  高并发场景下怎么防止缓存击穿和缓存穿透？
                </div>
                <OverlayAnswer
                  text={PREVIEW_SAMPLE_ANSWER}
                  fontSize={settings.overlayBodyFontSize}
                  answerOnly={Boolean(settings.answerOnlyMode)}
                  onLinkBlocked={() => undefined}
                />
              </div>
            </div>
          </div>
        </div>
      </Section>

      <div className="mb-8">
        <h2 className="mb-2.5 text-[13px] font-semibold text-app-text/85">全局热键</h2>
        <div className="overflow-hidden rounded-xl border border-app-border/[0.08] bg-app-surface">
          <table className="w-full border-collapse text-[13px]">
            <tbody>
              {groupHotkeyEntries(
                buildHotkeyEntries({
                  screenshotShortcut: settings.screenshotShortcut,
                  asrShortcuts: settings.asrShortcuts
                })
              ).map((section) =>
                [
                  <tr key={`group-${section.group}`} className="bg-app-border/[0.03]">
                    <td
                      colSpan={2}
                      className="px-5 pb-1.5 pt-3.5 text-xs font-medium text-app-muted"
                    >
                      {section.title}
                    </td>
                  </tr>,
                  ...section.items.map((entry) => (
                    <tr
                      key={`${section.group}-${entry.accelerator}`}
                      className="border-b border-app-border/[0.06] last:border-b-0"
                    >
                      <td className="px-5 py-3 leading-relaxed text-app-text/85">{entry.label}</td>
                      <td className="whitespace-nowrap px-5 py-3 text-right align-top">
                        <Keycap>{entry.keys}</Keycap>
                      </td>
                    </tr>
                  ))
                ]
              )}
            </tbody>
          </table>
        </div>
        <p className="mt-2.5 text-xs leading-relaxed text-app-muted">
          面试中随时按 <Keycap>{formatAccelerator(SHORTCUT_SHEET_SHORTCUT)}</Keycap>{' '}
          弹出快捷键速查窗，无需切回主窗口。
        </p>
      </div>

      <Section title="当前状态">
        <Field label="提示板是否显示">
          <div className="flex items-center gap-3">
            <Toggle on={overlayVisible} onChange={() => void toggleVisible()} label="切换提示板显示" />
            <span className="text-[13px] text-app-muted">{overlayVisible ? '已显示' : '已隐藏'}</span>
          </div>
        </Field>
        <Field
          label="鼠标穿透（写代码不挡点击）"
          hint={`开启后提示板悬浮可见但点击/滚轮直达底层窗口。随时按 ${formatAccelerator(CLICK_THROUGH_SHORTCUT)} 或在此处关闭。`}
        >
          <div className="flex items-center gap-3">
            <Toggle
              on={clickThrough}
              onChange={() => void toggleClickThrough()}
              label="切换提示板鼠标穿透"
            />
            <span className="text-[13px] text-app-muted">{clickThrough ? '穿透中' : '可交互'}</span>
          </div>
        </Field>
      </Section>

      <Section
        title="手机副屏（Duo Mode）"
        description="默认关闭；仅在同一可信局域网 Wi-Fi 下镜像答案到手机/平板，零云端中转"
      >
        <Field
          label="开启局域网副屏"
          hint="开启后监听随机端口与 128-bit 一次性令牌；Windows 首次弹防火墙提示时请仅勾选「专用网络」。"
        >
          <div className="flex items-center gap-3">
            <Toggle
              on={Boolean(duo?.running)}
              onChange={() => void toggleDuo()}
              label="切换手机副屏"
            />
            <span className="text-[13px] text-app-muted">
              {duo?.running ? `运行中 · 已连接 ${duo.connectedClients} 台设备` : '已关闭'}
            </span>
          </div>
        </Field>

        {duo?.running && duo.url && (
          <div className="mt-3 flex flex-wrap items-start gap-4 rounded-xl border border-app-border/[0.08] bg-app-surface-2/60 p-4">
            {duo.qrSvg ? (
              <div className="shrink-0 overflow-hidden rounded-lg bg-white p-1">
                <img
                  src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(duo.qrSvg)}`}
                  alt="双机连接二维码"
                  className="block h-[180px] w-[180px]"
                />
              </div>
            ) : (
              <div className="flex h-[180px] w-[180px] shrink-0 items-center justify-center rounded-lg border border-app-border/15 text-xs text-app-muted">
                请复制下方链接打开
              </div>
            )}
            <div className="min-w-0 flex-1 space-y-2.5 text-[13px]">
              <div className="break-all rounded-lg border border-app-border/10 bg-app-bg px-3 py-2 font-mono text-xs text-app-text">
                {duo.url}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="btn-secondary" onClick={() => void copyDuoUrl()}>
                  复制链接
                </button>
                <button type="button" className="btn-secondary" onClick={() => void refreshDuo()}>
                  刷新令牌
                </button>
                {(duo.hosts?.length ?? 0) > 1 && (
                  <select
                    className="h-9 rounded-lg border border-app-border/20 bg-app-surface-2 px-2 text-xs text-app-text"
                    value={duo.host ?? ''}
                    onChange={(event) => void toggleDuo(event.target.value)}
                    aria-label="选择局域网网卡"
                  >
                    {duo.hosts.map((ip) => (
                      <option key={ip} value={ip}>
                        {ip}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          </div>
        )}
      </Section>

      <Section
        title="屏幕共享"
        description="面试时如果屏幕共享给面试官，这里决定提示板要不要藏起来"
      >
        <Field
          label="屏幕共享时隐藏提示板"
          hint="通过系统级内容保护实现，Zoom / Teams / 腾讯会议等主流软件有效；你自己屏幕上仍然看得到。默认开启，防止共享屏幕时提示板被面试官看到。如需录制提词板，请手动关闭。"
        >
          <div className="flex items-center gap-3">
            <Toggle
              on={settings.hiddenFromScreenCapture}
              onChange={() => void toggleContentProtection()}
              label="切换屏幕共享隐藏"
            />
            <span className="text-[13px] text-app-muted">
              {settings.hiddenFromScreenCapture ? '已开启（共享时看不到）' : '已关闭（共享时可见）'}
            </span>
          </div>
        </Field>
      </Section>


      <Section
        title="说话人判定"
        description="实验性功能，默认关闭；若出现回答不触发，请关闭此项"
      >
        <Field
          label="忽略候选人自己说话"
          hint="实验性功能：麦克风明显高于系统回环时，认为这句是你在说，不触发模型。若出现回答不触发，请关闭此项。"
        >
          <div className="flex items-center gap-3">
            <Toggle
              on={settings.speakerGating}
              onChange={() => void toggleSpeakerGating()}
              label="切换说话人判定"
            />
            <span className="text-[13px] text-app-muted">
              {settings.speakerGating
                ? '已开启（自己的话不触发）'
                : '已关闭（所有转写都按问题处理）'}
            </span>
          </div>
        </Field>
        <Field
          label="过滤「自己的回答」"
          hint="按字面证据（「我负责…」「然后我们用了…」、复述屏幕上的建议）判断这句是你在回答，不触发模型。不依赖麦克风电平，笔记本内置麦 / 外放环境下同样有效。标准档只丢证据明确的句子；严格档更积极；宽松档最保守。"
        >
          <div className="flex items-center gap-3">
            <select
              // 原来是 `bg-app-panel`——tailwind 的 app 色板里没有 panel，
              // 这个 class 从来没生成过，暗色下 select 一直是浏览器默认白底。
              className="h-10 rounded-xl border border-app-border/50 bg-app-surface-2 px-3 text-[14px] text-app-text"
              value={settings.answerFilterLevel}
              onChange={(event) => void changeAnswerFilter(event.target.value)}
              aria-label="自答内容过滤档位"
            >
              <option value="off">关闭</option>
              <option value="relaxed">宽松</option>
              <option value="standard">标准（推荐）</option>
              <option value="strict">严格</option>
            </select>
            <span className="text-[13px] text-app-muted">
              {settings.answerFilterLevel === 'off'
                ? '所有转写都按问题处理'
                : '自己的话不触发回答'}
            </span>
          </div>
        </Field>
      </Section>

      <Section
        title="兼容性"
        description="只在提示板出问题时才需要动"
      >
        <Field
          label="提示板兼容模式（不透明）"
          hint="提示板看得到、但点任何按钮都没反应时打开它。透明窗口在部分显卡/驱动状态下会收不到鼠标事件；不透明窗口走普通窗口路径，不受影响。开启后提示板变成不透明面板。"
        >
          <div className="flex items-center gap-3">
            <Toggle
              on={settings.overlayOpaque}
              onChange={() => void toggleOpaque()}
              label="切换兼容模式"
            />
            <span className="text-[13px] text-app-muted">
              {settings.overlayOpaque ? '已开启（不透明）' : '已关闭（透明）'}
            </span>
          </div>
        </Field>
      </Section>

      <p className="text-[13px] leading-relaxed text-app-muted">
        字号、不透明度、宽高、静音判定时长与语音源快捷键，在左侧「设置 → 提示板」里。
      </p>
    </div>
  )
}

