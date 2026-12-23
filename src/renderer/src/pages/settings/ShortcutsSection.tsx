import type { AppSettings } from '@shared/types'
import { Field, Row, Section } from '../../components/SettingsSection'
import { Keycap } from '../../components/ui/Keycap'
import { toAccelerator } from './settingsShared'

interface ShortcutsSectionProps {
  settings: AppSettings
  recordingShortcut: boolean
  setRecordingShortcut: (v: boolean) => void
  recordingAsrKey: 'microphone' | 'system' | 'mute' | null
  setRecordingAsrKey: (v: 'microphone' | 'system' | 'mute' | null) => void
  patch: (value: Record<string, unknown>) => Promise<void>
  reloadSettings: () => Promise<void>
  showToast: (text: string, type: 'success' | 'error') => void
}

export function ShortcutsSection({
  settings,
  recordingShortcut,
  setRecordingShortcut,
  recordingAsrKey,
  setRecordingAsrKey,
  patch,
  reloadSettings,
  showToast
}: ShortcutsSectionProps): JSX.Element {
  return (
    <div id="settings-cat-shortcuts" className="scroll-mt-6">
      <Section title="截图与全局热键" description="在会议软件/浏览器里直接按，无需切换窗口">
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

        <Row label="截图全局快捷键" hint="点击右侧按钮后直接按下想要的组合键">
          <button
            type="button"
            className={`input flex w-[220px] items-center justify-between text-left ${recordingShortcut ? 'border-accent/50 ring-2 ring-accent/25' : ''}`}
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
            {recordingShortcut ? (
              <span className="text-app-muted">请按下组合键…</span>
            ) : (
              <Keycap>{settings.screenshotShortcut}</Keycap>
            )}
          </button>
        </Row>

        {settings.screenshotRegion && (
          <Row label="当前预设区域" hint="下次手动框选会覆盖它">
            <span className="font-mono text-[13px] tabular-nums text-app-muted">
              {`${settings.screenshotRegion.width}×${settings.screenshotRegion.height} @ (${settings.screenshotRegion.x}, ${settings.screenshotRegion.y})`}
            </span>
          </Row>
        )}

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
            ).map(([key, label]) => {
              const current = settings.asrShortcuts[key]
              return (
                <div key={key} className="flex items-center gap-2">
                  <span className="w-16 shrink-0 text-xs text-app-muted">{label}</span>
                  <button
                    type="button"
                    className={`input flex flex-1 items-center text-left ${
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
                    {recordingAsrKey === key ? (
                      <span className="text-app-muted">请按下组合键…</span>
                    ) : current ? (
                      <Keycap>{current}</Keycap>
                    ) : (
                      <span className="text-app-muted">未设置</span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary shrink-0 px-2 py-1 text-xs"
                    onClick={() =>
                      void (async () => {
                        await window.api.settings.patch({
                          asrShortcuts: { ...settings.asrShortcuts, [key]: '' }
                        })
                        await window.api.app.applyAsrShortcuts()
                        await reloadSettings()
                        showToast(`${label} 热键已清除`, 'success')
                      })()
                    }
                  >
                    清除
                  </button>
                </div>
              )
            })}
          </div>
        </Field>
      </Section>
    </div>
  )
}
