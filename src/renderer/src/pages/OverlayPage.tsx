import {
  SHORTCUT_SHEET_SHORTCUT,
  buildHotkeyEntries,
  formatAccelerator,
  groupHotkeyEntries
} from '@shared/hotkeys'
import { Field, Section, Toggle } from '../components/SettingsSection'
import { useAppStore } from '../lib/store'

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
  const showToast = useAppStore((state) => state.showToast)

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

  return (
    // 视觉对齐远端 v1.3.0 设置页：内容列收窄居中、页标题 28px、下面一行灰字说明。
    // 原来这里只有 `<>`，页面直接贴在窗口边上（`App.tsx:55` 的 main 没有 padding）。
    <div className="mx-auto max-w-[820px] px-10 py-10">
      <div className="mb-9">
        <h1 className="text-[28px] font-semibold leading-tight">提示板</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-app-muted">
          悬浮板的显示与兼容设置。提示板本身不抢焦点（focusable: false），
          所以下面这些都是全局热键，在会议软件里直接按就生效。
        </p>
      </div>

      <div className="mb-9">
        <h2 className="mb-3 px-1 text-[13px] font-semibold tracking-[0.01em] text-app-muted">
          全局热键
        </h2>
        {/*
          清单来自 `@shared/hotkeys`（唯一真相源），不再本地维护：
          原来这里硬编码 10 行，已经漂过两次 —— Alt+5 能用但没列、截图键与
          语音作答键完全不在表里。现在与快捷键提示窗读同一份数据。
        */}
        <div className="overflow-hidden rounded-[20px] border border-app-border/[0.07] bg-app-surface">
          <table className="w-full border-collapse text-[13px]">
            <tbody>
              {groupHotkeyEntries(
                buildHotkeyEntries({
                  screenshotShortcut: settings.screenshotShortcut,
                  asrShortcuts: settings.asrShortcuts
                })
              ).map((section) =>
                [
                  <tr key={`group-${section.group}`} className="bg-app-border/[0.04]">
                    <td
                      colSpan={2}
                      className="px-7 pb-1.5 pt-4 text-[11px] font-semibold uppercase tracking-[0.08em] text-app-muted"
                    >
                      {section.title}
                    </td>
                  </tr>,
                  ...section.items.map((entry) => (
                    <tr
                      key={`${section.group}-${entry.accelerator}`}
                      className="border-b border-app-border/[0.06] last:border-b-0"
                    >
                      <td className="px-7 py-3.5 leading-relaxed text-app-muted">{entry.label}</td>
                      <td className="whitespace-nowrap px-7 py-3.5 text-right align-top">
                        <span className="rounded-md bg-app-border/[0.14] px-2 py-1 font-mono text-[12px] text-app-text">
                          {entry.keys}
                        </span>
                      </td>
                    </tr>
                  ))
                ]
              )}
            </tbody>
          </table>
        </div>
        {/*
          告诉用户「有张随身的清单」：面试中卡壳想找某个键，翻设置页已经来不及了。
          这张清单本身由 Alt+Shift+K 唤起（独立浮窗，不抢焦点）。
        */}
        <p className="mt-2 px-1 text-[12px] leading-relaxed text-app-muted">
          面试中随时按{' '}
          <span className="rounded-md bg-app-border/[0.14] px-1.5 py-0.5 font-mono text-[11px] text-app-text">
            {formatAccelerator(SHORTCUT_SHEET_SHORTCUT)}
          </span>{' '}
          弹出同样这份清单，不用切回本窗口。
        </p>
      </div>

      <Section title="当前状态">
        <Field label="提示板是否显示">
          <div className="flex items-center gap-3">
            <Toggle on={overlayVisible} onChange={() => void toggleVisible()} label="切换提示板显示" />
            <span className="text-[13px] text-app-muted">{overlayVisible ? '已显示' : '已隐藏'}</span>
          </div>
        </Field>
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

