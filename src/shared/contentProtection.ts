/**
 * 内容保护（屏幕共享时把窗口从截图里摘掉）的**落地层**。
 *
 * 为什么单独抽出来：`setContentProtection` 在 Electron 里返回 void，
 * 拿不到「到底有没有生效」；而它并不是在所有平台/窗口形态下都安全——
 * 透明窗口、Wayland、无合成器的 Linux 上可能直接抛异常。
 *
 * 原来的写法是两个窗口连着调两次：
 *
 *   getMainWindow()?.setContentProtection(v)
 *   getOverlayWindow()?.setContentProtection(v)
 *
 * 于是**主窗口一抛，提示板就再也不会被保护**；异常继续往上冒，还会把
 * 「窗口创建」或 IPC 处理器一起带崩。这里把两次调用降级成「逐个尝试、
 * 失败记账、绝不上抛」，调用方拿返回值决定要不要提示用户。
 *
 * 注意：本模块只负责「调用 + 记账」。Electron 没有 `isContentProtected()`，
 * 所以「已生效」只是「调用没抛异常」，不等于系统层面真的排除了该窗口；
 * 真正的验收仍然要人工共享一次屏幕确认（见 _qa/unit 的断言说明）。
 */

export interface ContentProtectionTarget {
  /** 用于在结果里区分是哪个窗口 */
  name: string
  /** 目标窗口；不存在（正在重建/已销毁）时传 null */
  window: {
    setContentProtection(enable: boolean): void
    isDestroyed?(): boolean
  } | null
}

export interface ContentProtectionFailure {
  name: string
  reason: string
}

export interface ContentProtectionOutcome {
  /** 本次请求的开关值 */
  enabled: boolean
  /** 调用成功的目标名 */
  applied: string[]
  /** 窗口不存在或已销毁（重建期间的正常情况，不算失败） */
  skipped: string[]
  /** 调用抛异常的目标名 + 原因 */
  failed: ContentProtectionFailure[]
}

/**
 * 逐个窗口应用内容保护。**任何单个窗口失败都不影响其它窗口，也不上抛。**
 */
export function applyContentProtectionTo(
  targets: readonly ContentProtectionTarget[],
  enabled: boolean
): ContentProtectionOutcome {
  const outcome: ContentProtectionOutcome = { enabled, applied: [], skipped: [], failed: [] }

  for (const target of targets) {
    const window = target.window
    if (!window) {
      outcome.skipped.push(target.name)
      continue
    }
    try {
      if (window.isDestroyed?.()) {
        outcome.skipped.push(target.name)
        continue
      }
      window.setContentProtection(enabled)
      outcome.applied.push(target.name)
    } catch (error) {
      outcome.failed.push({
        name: target.name,
        reason: error instanceof Error ? error.message : String(error)
      })
    }
  }

  return outcome
}

/**
 * 把结果整理成一行给日志/诊断用的文案。
 * 全成功返回 null，调用方据此决定「不打扰用户」。
 */
export function describeProtectionOutcome(outcome: ContentProtectionOutcome): string | null {
  if (outcome.failed.length === 0) return null
  const detail = outcome.failed.map((item) => `${item.name}=${item.reason}`).join('; ')
  return `内容保护未能应用到 ${outcome.failed.length} 个窗口：${detail}`
}