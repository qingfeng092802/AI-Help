import { describe, expect, it } from 'vitest'
import {
  ASK_COMMAND_SHORTCUTS,
  DEFAULT_ASR_SHORTCUTS,
  DEFAULT_SCREENSHOT_SHORTCUT,
  HOTKEY_GROUP_ORDER,
  OVERLAY_TOGGLE_SHORTCUT,
  OVERRIDE_SHORTCUTS,
  SHORTCUT_SHEET_SHORTCUT,
  SILENT_ABORT_SHORTCUT,
  buildHotkeyEntries,
  formatAccelerator,
  groupHotkeyEntries,
  panicAccelerator
} from '../src/shared/hotkeys'
import { PANIC_SLOTS } from '../src/shared/rescueCards'

/**
 * 热键清单的唯一真相源。
 *
 * 这些用例的存在理由不是「测函数」，而是把两次真实漂移钉死：
 *   1. Alt+5（坦诚换题）能用，但提示板页只列到 Alt+4 —— 用户不知道它存在；
 *   2. 截图键与语音源三键根本不在清单里，改了设置界面仍是写死的旧值。
 * 所以下面的断言直接对准「清单必须覆盖主进程真正注册的全部热键」。
 */
describe('formatAccelerator', () => {
  it('把 CommandOrControl 说成人话', () => {
    expect(formatAccelerator('CommandOrControl+Shift+S')).toBe('Ctrl+Shift+S')
    expect(formatAccelerator('CmdOrCtrl+E')).toBe('Ctrl+E')
  })

  it('把 Control 也统一成 Ctrl', () => {
    expect(formatAccelerator('Control+Enter')).toBe('Ctrl+Enter')
  })

  it('Alt 组合原样保留', () => {
    expect(formatAccelerator('Alt+Shift+M')).toBe('Alt+Shift+M')
    expect(formatAccelerator('Alt+1')).toBe('Alt+1')
  })

  it('空值不会崩', () => {
    expect(formatAccelerator('')).toBe('')
    expect(formatAccelerator(undefined as unknown as string)).toBe('')
  })
})

describe('buildHotkeyEntries', () => {
  const entries = buildHotkeyEntries({
    screenshotShortcut: DEFAULT_SCREENSHOT_SHORTCUT,
    asrShortcuts: DEFAULT_ASR_SHORTCUTS
  })

  /** 全部按键串，断言覆盖度时反复要用 */
  const keys = entries.map((entry) => entry.keys)

  it('覆盖主进程真正注册的每一条热键', () => {
    // 提示板
    expect(keys).toContain(formatAccelerator(OVERLAY_TOGGLE_SHORTCUT))
    expect(keys).toContain(formatAccelerator(SILENT_ABORT_SHORTCUT))
    expect(keys).toContain(OVERRIDE_SHORTCUTS.join(' / '))
    for (const [accelerator] of ASK_COMMAND_SHORTCUTS) {
      expect(keys).toContain(formatAccelerator(accelerator))
    }
    // 急救卡：**五张都要在**，这是历史 bug 的回归点
    for (const spec of PANIC_SLOTS) {
      expect(keys).toContain(formatAccelerator(panicAccelerator(spec.slot)))
    }
    // 语音源三键
    expect(keys).toContain(formatAccelerator(DEFAULT_ASR_SHORTCUTS.microphone))
    expect(keys).toContain(formatAccelerator(DEFAULT_ASR_SHORTCUTS.system))
    expect(keys).toContain(formatAccelerator(DEFAULT_ASR_SHORTCUTS.mute))
    // 截图键（历史遗漏项）
    expect(keys).toContain(formatAccelerator(DEFAULT_SCREENSHOT_SHORTCUT))
  })

  it('急救卡张数与 PANIC_SLOTS 一致，不会漏也不会多编', () => {
    const panicEntries = entries.filter((entry) => entry.group === 'rescue')
    expect(panicEntries).toHaveLength(PANIC_SLOTS.length)
    expect(panicEntries.map((entry) => entry.label)).toEqual(PANIC_SLOTS.map((spec) => spec.label))
  })

  it('急救卡只暴露短标签，不带任何会穿帮的整句', () => {
    // PANIC_SLOTS 的 hint 写着「被问『是不是全靠 AI 写的』」，屏幕共享直接穿帮
    const panicEntries = entries.filter((entry) => entry.group === 'rescue')
    for (const entry of panicEntries) {
      expect(entry.label.length).toBeLessThanOrEqual(8)
      expect(entry.label).not.toContain('？')
    }
  })

  it('每条都有可读的说明，且按键串非空', () => {
    for (const entry of entries) {
      expect(entry.label.trim().length).toBeGreaterThan(0)
      expect(entry.keys.trim().length).toBeGreaterThan(0)
    }
  })

  it('截图键留空时退回默认值，而不是从清单里消失', () => {
    const fallback = buildHotkeyEntries({ screenshotShortcut: '', asrShortcuts: DEFAULT_ASR_SHORTCUTS })
    expect(fallback.map((entry) => entry.keys)).toContain(
      formatAccelerator(DEFAULT_SCREENSHOT_SHORTCUT)
    )
  })

  it('语音键留空等于不注册，因此不出现在清单里', () => {
    const muted = buildHotkeyEntries({
      screenshotShortcut: DEFAULT_SCREENSHOT_SHORTCUT,
      asrShortcuts: { ...DEFAULT_ASR_SHORTCUTS, mute: '' }
    })
    const asrKeys = muted.filter((entry) => entry.group === 'asr').map((entry) => entry.keys)
    expect(asrKeys).toHaveLength(2)
    expect(asrKeys).not.toContain(formatAccelerator(DEFAULT_ASR_SHORTCUTS.mute))
  })

  it('settings 为 null 也能给出完整清单（窗口刚开还没读到设置时不闪空白）', () => {
    const empty = buildHotkeyEntries(null)
    expect(empty.length).toBeGreaterThan(10)
    expect(empty.map((entry) => entry.keys)).toContain(
      formatAccelerator(DEFAULT_SCREENSHOT_SHORTCUT)
    )
  })
})

describe('groupHotkeyEntries', () => {
  const entries = buildHotkeyEntries({
    screenshotShortcut: DEFAULT_SCREENSHOT_SHORTCUT,
    asrShortcuts: DEFAULT_ASR_SHORTCUTS
  })

  it('按固定顺序分组，不依赖对象键顺序', () => {
    const groups = groupHotkeyEntries(entries).map((section) => section.group)
    expect(groups).toEqual(HOTKEY_GROUP_ORDER.filter((group) => groups.includes(group)))
  })

  it('每组都有中文标题，且条目非空', () => {
    for (const section of groupHotkeyEntries(entries)) {
      expect(section.title.trim().length).toBeGreaterThan(0)
      expect(section.items.length).toBeGreaterThan(0)
    }
  })

  it('分组不会丢条目', () => {
    const total = groupHotkeyEntries(entries).reduce((sum, section) => sum + section.items.length, 0)
    expect(total).toBe(entries.length)
  })
})

describe('快捷键提示窗自身的按键', () => {
  it('不与任何已注册热键撞车', () => {
    const registered = [
      OVERLAY_TOGGLE_SHORTCUT,
      SILENT_ABORT_SHORTCUT,
      ...OVERRIDE_SHORTCUTS,
      ...ASK_COMMAND_SHORTCUTS.map(([accelerator]) => accelerator),
      ...PANIC_SLOTS.map((spec) => panicAccelerator(spec.slot)),
      DEFAULT_ASR_SHORTCUTS.microphone,
      DEFAULT_ASR_SHORTCUTS.system,
      DEFAULT_ASR_SHORTCUTS.mute,
      DEFAULT_SCREENSHOT_SHORTCUT
    ]
    // 撞车意味着 globalShortcut.register 必然失败，提示窗永远打不开
    expect(registered).not.toContain(SHORTCUT_SHEET_SHORTCUT)
  })
})
