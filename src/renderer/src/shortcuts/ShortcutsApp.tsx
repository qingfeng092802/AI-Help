import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  SHORTCUT_SHEET_SHORTCUT,
  buildHotkeyEntries,
  formatAccelerator,
  groupHotkeyEntries
} from '@shared/hotkeys'
import type { AppSettings } from '@shared/types'
import { applyThemeToDom, watchSystemTheme } from '../lib/theme'

/**
 * 快捷键提示窗（Alt+Shift+K 唤起）。
 *
 * 它和提示板是同一类窗口（透明、置顶、不抢焦点），所以：
 *   · 布局按「一眼扫完」设计：两列、分组、键位用等宽字体右对齐；
 *   · 不显示任何 `hint` —— 那些句子写着「被问是不是全靠 AI 写的」，
 *     屏幕共享时被面试官扫到就是当场穿帮（与提示板同一条纪律）；
 *   · 提供关闭按钮：窗口 `focusable: false` 收不到 Esc，鼠标是唯一可靠的关法。
 */
export default function ShortcutsApp(): JSX.Element {
  const [settings, setSettings] = useState<AppSettings | null>(null)

  const load = useCallback(async (): Promise<void> => {
    const next = await window.api.settings.get()
    setSettings(next)
    applyThemeToDom(next.theme)
  }, [])

  useEffect(() => {
    void load()
    // 主进程每次显示这个窗口都会发一次 refresh：改了截图键/语音键立刻反映，
    // 不用重启也不用关窗重开。
    window.api.on('shortcuts:refresh', () => {
      void load()
    })
    window.api.on('settings:changed', () => {
      void load()
    })
    const unwatch = watchSystemTheme(() => settings?.theme)
    return () => {
      window.api.off('shortcuts:refresh')
      // 不 off('settings:changed')：那个通道可能还有别的订阅者（如更新提示），
      // 这里只是本窗口的清理，removeAllListeners 会连带清掉别人的监听。
      unwatch()
    }
  }, [load, settings?.theme])

  const sections = useMemo(
    () =>
      groupHotkeyEntries(
        buildHotkeyEntries({
          screenshotShortcut: settings?.screenshotShortcut,
          asrShortcuts: settings?.asrShortcuts
        })
      ),
    [settings?.screenshotShortcut, settings?.asrShortcuts]
  )

  const close = (): void => {
    void window.api.shortcuts.hide()
  }

  return (
    // 整窗透明，卡片自己带背景：阴影只画在卡片四周，不会变成一块黑方框
    <div className="flex h-screen w-full items-center justify-center p-3">
      <div className="flex max-h-full w-full flex-col overflow-hidden rounded-[20px] border border-app-border/[0.12] bg-app-surface/[0.98] shadow-2xl">
        <div className="flex items-start justify-between gap-4 px-6 pb-3 pt-5">
          <div>
            <h1 className="text-[17px] font-semibold leading-tight text-app-text">快捷键</h1>
            <p className="mt-1 text-[12px] leading-relaxed text-app-muted">
              再按一次 {formatAccelerator(SHORTCUT_SHEET_SHORTCUT)} 收起，12 秒后自动关闭。
            </p>
          </div>
          <button
            type="button"
            onClick={close}
            className="no-drag rounded-lg border border-app-border/[0.12] px-2.5 py-1 text-[12px] text-app-muted transition hover:bg-app-border/[0.1] hover:text-app-text"
            aria-label="关闭快捷键提示窗"
          >
            关闭
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-5">
          {sections.map((section) => (
            <div key={section.group} className="mb-3 last:mb-0">
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-app-muted">
                {section.title}
              </div>
              <div className="overflow-hidden rounded-[14px] border border-app-border/[0.07]">
                {section.items.map((entry) => (
                  <div
                    key={`${section.group}-${entry.accelerator}`}
                    className="flex items-center justify-between gap-4 border-b border-app-border/[0.06] px-4 py-1.5 last:border-b-0"
                  >
                    <span className="text-[13px] leading-snug text-app-muted">{entry.label}</span>
                    <span className="shrink-0 whitespace-nowrap rounded-md bg-app-border/[0.14] px-2 py-1 font-mono text-[12px] text-app-text">
                      {entry.keys}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}

          {!settings && <div className="py-6 text-center text-[13px] text-app-muted">加载中…</div>}
        </div>
      </div>
    </div>
  )
}
