import { useEffect, useRef, type RefObject } from 'react'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(', ')

export interface UseDialogFocusOptions {
  open: boolean
  containerRef: RefObject<HTMLElement | null>
  onClose: () => void
  initialFocusRef?: RefObject<HTMLElement | null>
}

export function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return []
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
  return candidates.filter((el) => {
    if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') return false
    // 在 jsdom/无布局环境下 offsetParent 可能为 null，这里结合 style 显式不可见判断
    if (el.style?.display === 'none' || el.style?.visibility === 'hidden') return false
    return true
  })
}

export interface DialogKeyEventLike {
  key: string
  shiftKey?: boolean
  isComposing?: boolean
  nativeEvent?: { isComposing?: boolean }
  preventDefault: () => void
}

/**
 * 纯函数弹窗按键处理器：
 * - Escape：在非输入法组合态（!isComposing）下触发关闭
 * - Tab / Shift+Tab：在容器内可见可聚焦元素之间首尾循环（焦点陷阱）
 */
export function handleDialogKeyDown(
  event: DialogKeyEventLike,
  options: {
    container: HTMLElement | null
    activeElement: Element | null
    onClose: () => void
  }
): 'closed' | 'trapped' | 'ignored' {
  const composing = Boolean(event.isComposing || event.nativeEvent?.isComposing)
  if (event.key === 'Escape') {
    if (composing) return 'ignored'
    event.preventDefault()
    options.onClose()
    return 'closed'
  }

  if (event.key !== 'Tab') return 'ignored'

  const focusables = getFocusableElements(options.container)
  if (focusables.length === 0) {
    event.preventDefault()
    options.container?.focus()
    return 'trapped'
  }

  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  const active = options.activeElement
  const insideContainer = Boolean(options.container && active && options.container.contains(active))

  if (event.shiftKey) {
    if (!insideContainer || active === first || active === options.container) {
      event.preventDefault()
      last.focus()
      return 'trapped'
    }
  } else {
    if (!insideContainer || active === last) {
      event.preventDefault()
      first.focus()
      return 'trapped'
    }
  }

  return 'ignored'
}

/**
 * 公共弹窗焦点管理 Hook：
 * 1. 打开时记录触发元素，优先聚焦 initialFocusRef，否则首个可聚焦元素（兜底聚焦容器本身）
 * 2. 监听 Escape（带输入法 isComposing 保护）与 Tab / Shift+Tab 焦点陷阱
 * 3. 关闭时将焦点安全归还给打开前的元素（仅在 isConnected 时恢复）
 */
export function useDialogFocus({
  open,
  containerRef,
  onClose,
  initialFocusRef
}: UseDialogFocusOptions): void {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return

    const previousFocus =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null

    const focusTimer = window.setTimeout(() => {
      const target =
        initialFocusRef?.current ??
        getFocusableElements(containerRef.current)[0] ??
        containerRef.current
      target?.focus()
    }, 0)

    const onKeyDown = (event: KeyboardEvent): void => {
      handleDialogKeyDown(event, {
        container: containerRef.current,
        activeElement: typeof document !== 'undefined' ? document.activeElement : null,
        onClose: () => onCloseRef.current()
      })
    }

    document.addEventListener('keydown', onKeyDown)

    return () => {
      window.clearTimeout(focusTimer)
      document.removeEventListener('keydown', onKeyDown)
      if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
        previousFocus.focus()
      }
    }
  }, [open, containerRef, initialFocusRef])
}
