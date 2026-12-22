/**
 * 全局热键的**唯一真相源**。
 *
 * 为什么要有这个文件（v2.0.42 的 P3）：热键清单原来散在三处，各自维护、
 * 各自漂移，实测已经漂过两次：
 *   · `pages/OverlayPage.tsx` 的 `HOTKEYS` 表只列到 `Alt+4`，
 *     而主进程 `PANIC_ACCELERATORS` 注册的是 `Alt+1..5` —— 第 5 张急救卡
 *     （坦诚换题）能用，但**用户永远不知道它存在**；
 *   · 截图热键 `CommandOrControl+Shift+S` 和语音源三键根本不在表里，
 *     改了设置之后屏幕上显示的仍是写死的旧值。
 *
 * 所以把「按键常量」与「说明文案」一起搬到 shared：
 *   · 主进程只 import 常量去 `globalShortcut.register`；
 *   · 设置页（提示板页）与新的快捷键提示窗都只 import `buildHotkeyEntries()`
 *     来渲染 —— 两端渲染同一份数据，物理上不可能再漂移。
 *
 * 纯函数 + 纯数据，无 Electron / DOM 依赖，Vitest 直接跑。
 */

import type { AskCommand } from './askCommands'
import { ASK_COMMAND_LABELS } from './askCommands'
import { PANIC_SLOTS } from './rescueCards'
import type { AppSettings } from './types'

/* ==========================================================================
 * 按键常量：主进程注册与渲染端展示共用
 * ========================================================================== */

/** 收起 / 展开提示板。提示板 focusable:false 收不到键盘，只能是全局热键 */
export const OVERLAY_TOGGLE_SHORTCUT = 'Control+Enter'

/** 静默中止：掐断在途生成并留一句收尾垫话 */
export const SILENT_ABORT_SHORTCUT = 'Alt+X'

/** 切换提示板鼠标穿透（写代码不挡点击，Alt+Shift+P 恢复可交互） */
export const CLICK_THROUGH_SHORTCUT = 'Alt+Shift+P'

/** 多图截图队列与 Debug 模式热键（保留原有 Ctrl+Shift+S 单图即问不变） */
export const CAPTURE_QUEUE_ADD_SHORTCUT = 'Alt+Shift+A'
export const CAPTURE_QUEUE_SEND_SHORTCUT = 'Alt+Shift+G'
export const CAPTURE_DEBUG_SHORTCUT = 'Alt+Shift+B'

/**
 * 极速纠偏。同时注册两个：`Alt+E` 在 Chrome / Edge 里是「打开主菜单」，
 * 全局热键会把它吞掉，个别机器上还可能注册不上。
 */
export const OVERRIDE_SHORTCUTS = ['Alt+E', 'Alt+Shift+E'] as const

/** 免鼠标重答两条（提示板不抢焦点，用户没法点按钮） */
export const ASK_COMMAND_SHORTCUTS: ReadonlyArray<readonly [string, AskCommand]> = [
  ['Alt+Shift+R', 'regenerate'],
  ['Alt+Shift+D', 'expand']
]

/**
 * 快捷键提示窗自己的热键。
 *
 * 选 `Alt+Shift+K`（K = key）的理由：要避开已占用的 Alt+Shift+M/S/X/R/D/E，
 * 也要避开 `Alt+1..5`（急救卡）。`F1` 看着更像「帮助」，但它在很多软件里
 * 是「打开本程序帮助」的原生热键，全局抢占会让用户在那个软件里按不出 F1。
 */
export const SHORTCUT_SHEET_SHORTCUT = 'Alt+Shift+K'

/** 急救卡热键前缀：槽位 1..5（与 PANIC_SLOTS 一一对应） */
export const PANIC_ACCELERATOR_PREFIX = 'Alt+'

export function panicAccelerator(slot: number): string {
  return `${PANIC_ACCELERATOR_PREFIX}${slot}`
}

/* ==========================================================================
 * 默认值：设置存储与应用启动兜底共用同一份
 * ========================================================================== */

export const DEFAULT_SCREENSHOT_SHORTCUT = 'CommandOrControl+Shift+S'

/** 默认避开常见软件的占用；留空字符串表示不注册 */
export const DEFAULT_ASR_SHORTCUTS: AppSettings['asrShortcuts'] = {
  microphone: 'Alt+Shift+M',
  system: 'Alt+Shift+S',
  mute: 'Alt+Shift+X'
}

/* ==========================================================================
 * 清单
 * ========================================================================== */

export type HotkeyGroup = 'panel' | 'rescue' | 'asr' | 'capture'

export interface HotkeyEntry {
  group: HotkeyGroup
  /** Electron accelerator 原值（`CommandOrControl+Shift+S` 这种） */
  accelerator: string
  /** 展示用的按键串（已把 CommandOrControl 换成人话） */
  keys: string
  /** 一句话说明：按下去会发生什么 */
  label: string
}

export const HOTKEY_GROUP_LABELS: Record<HotkeyGroup, string> = {
  panel: '提示板',
  rescue: '嘴瓢急救',
  asr: '语音源',
  capture: '截图'
}

/** 分组展示顺序：越常用越靠前 */
export const HOTKEY_GROUP_ORDER: HotkeyGroup[] = ['panel', 'rescue', 'asr', 'capture']

/**
 * 把 Electron 的 accelerator 变成屏幕上好认的写法。
 *
 * 只做一件事：`CommandOrControl` → `Ctrl`。面试场景全是 Windows，
 * 写 `CommandOrControl` 只会让人愣一下「我该按哪个」。
 */
export function formatAccelerator(accelerator: string): string {
  return String(accelerator ?? '')
    .replace(/CommandOrControl|CmdOrCtrl/gi, 'Ctrl')
    .replace(/Control/gi, 'Ctrl')
    .trim()
}

/**
 * 造出完整的清单。
 *
 * 传入 `settings` 而不是读全局：截图键与语音三键都是用户可改的，
 * 提示窗每次显示都重新读一遍，改完立刻反映。
 */
export function buildHotkeyEntries(
  settings: {
    readonly screenshotShortcut?: string | null
    readonly asrShortcuts?: Partial<AppSettings['asrShortcuts']> | null
  } | null | undefined
): HotkeyEntry[] {
  const screenshot = String(settings?.screenshotShortcut ?? '').trim() || DEFAULT_SCREENSHOT_SHORTCUT
  const asr = { ...DEFAULT_ASR_SHORTCUTS, ...(settings?.asrShortcuts ?? {}) }

  const entries: HotkeyEntry[] = []

  const push = (group: HotkeyGroup, accelerator: string, label: string): void => {
    const acc = String(accelerator ?? '').trim()
    if (!acc) return // 留空 = 没注册，不该出现在清单里
    entries.push({ group, accelerator: acc, keys: formatAccelerator(acc), label })
  }

  /* ------------------------------ 提示板 ------------------------------ */
  push(
    'panel',
    OVERLAY_TOGGLE_SHORTCUT,
    '收起 / 展开提示板（收起后是透明小圆环，点它即可展开）'
  )
  push('panel', SILENT_ABORT_SHORTCUT, '静默中止：掐断正在生成的答案，留一句收尾垫话')
  push('panel', CLICK_THROUGH_SHORTCUT, '鼠标穿透：开关提示板点击穿透（写代码不挡操作）')
  push(
    'panel',
    OVERRIDE_SHORTCUTS.join(' / '),
    '极速纠偏：口头更正（如「其实是 Codex」），回车重刷'
  )
  for (const [accelerator, action] of ASK_COMMAND_SHORTCUTS) {
    push('panel', accelerator, ASK_COMMAND_LABELS[action] ?? action)
  }

  /* ------------------------------ 嘴瓢急救 ------------------------------ */
  /**
   * 刻意**只放 `label`**：`PANIC_SLOTS` 的 `hint` 写着「被问『是不是全靠 AI
   * 写的』」这种整句，屏幕共享时被面试官看到就是当场穿帮。
   * 与 OverlayApp 里不用 `title={spec.hint}` 是同一条纪律。
   */
  for (const spec of PANIC_SLOTS) {
    push('rescue', panicAccelerator(spec.slot), spec.label)
  }

  /* ------------------------------ 语音源 ------------------------------ */
  push('asr', asr.microphone, '麦克风：切到候选人麦克风')
  push('asr', asr.system, '系统音频：切到系统回环（听面试官）')
  push('asr', asr.mute, '静音：两路都不听')

  /* ------------------------------ 截图 ------------------------------ */
  push('capture', screenshot, '截图提问：把屏幕这块发给模型看')
  push('capture', CAPTURE_QUEUE_ADD_SHORTCUT, '截图入队：滚屏长题追加到暂存队列（最多 4 张）')
  push('capture', CAPTURE_QUEUE_SEND_SHORTCUT, '队列求解：合并已暂存的多张截图一起发问')
  push('capture', CAPTURE_DEBUG_SHORTCUT, '报错排错：截当前报错（含队列图）定位 Bug 并给最小修复')

  return entries
}

/** 按分组切好，渲染端直接 map 就能出分节列表 */
export function groupHotkeyEntries(
  entries: readonly HotkeyEntry[]
): Array<{ group: HotkeyGroup; title: string; items: HotkeyEntry[] }> {
  const buckets = new Map<HotkeyGroup, HotkeyEntry[]>()
  for (const entry of entries) {
    const list = buckets.get(entry.group)
    if (list) list.push(entry)
    else buckets.set(entry.group, [entry])
  }
  const result: Array<{ group: HotkeyGroup; title: string; items: HotkeyEntry[] }> = []
  for (const group of HOTKEY_GROUP_ORDER) {
    const items = buckets.get(group)
    if (items?.length) result.push({ group, title: HOTKEY_GROUP_LABELS[group], items })
  }
  return result
}
