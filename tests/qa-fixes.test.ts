import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { handleDialogKeyDown } from '../src/renderer/src/hooks/useDialogFocus'

const ROOT = path.resolve(__dirname, '..')
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf-8')

function makeMockElement(id: string) {
  return {
    id,
    focus: vi.fn(),
    hasAttribute: (name: string) => name === 'disabled' && false,
    getAttribute: () => null,
    style: { display: '', visibility: '' }
  }
}

function makeMockContainer(ids: string[]) {
  const els = ids.map((id) => makeMockElement(id))
  const container = {
    focus: vi.fn(),
    contains: (el: unknown) => els.includes(el as (typeof els)[number]),
    querySelectorAll: () => els
  }
  return { container: container as unknown as HTMLElement, els }
}

describe('QA-01 / QA-04: useDialogFocus 键盘与焦点陷阱', () => {
  it('Escape 在非输入法组合态下触发 onClose 并 preventDefault', () => {
    const { container, els } = makeMockContainer(['a', 'b'])
    const onClose = vi.fn()
    const preventDefault = vi.fn()
    const res = handleDialogKeyDown(
      { key: 'Escape', isComposing: false, preventDefault },
      { container, activeElement: els[0] as unknown as Element, onClose }
    )
    expect(res).toBe('closed')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(preventDefault).toHaveBeenCalledTimes(1)
  })

  it('Escape 在中文 IME 组合态（isComposing: true）下不误关弹窗', () => {
    const { container, els } = makeMockContainer(['a', 'b'])
    const onClose = vi.fn()
    const preventDefault = vi.fn()

    expect(
      handleDialogKeyDown(
        { key: 'Escape', isComposing: true, preventDefault },
        { container, activeElement: els[0] as unknown as Element, onClose }
      )
    ).toBe('ignored')
    expect(
      handleDialogKeyDown(
        { key: 'Escape', nativeEvent: { isComposing: true }, preventDefault },
        { container, activeElement: els[0] as unknown as Element, onClose }
      )
    ).toBe('ignored')
    expect(onClose).not.toHaveBeenCalled()
    expect(preventDefault).not.toHaveBeenCalled()
  })

  it('Tab 在最后一个可聚焦元素上循环回到第一个', () => {
    const { container, els } = makeMockContainer(['first', 'mid', 'last'])
    const preventDefault = vi.fn()
    const res = handleDialogKeyDown(
      { key: 'Tab', shiftKey: false, preventDefault },
      { container, activeElement: els[2] as unknown as Element, onClose: vi.fn() }
    )
    expect(res).toBe('trapped')
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(els[0].focus).toHaveBeenCalledTimes(1)
  })

  it('Shift+Tab 在第一个可聚焦元素上循环跳到最后一个', () => {
    const { container, els } = makeMockContainer(['first', 'mid', 'last'])
    const preventDefault = vi.fn()
    const res = handleDialogKeyDown(
      { key: 'Tab', shiftKey: true, preventDefault },
      { container, activeElement: els[0] as unknown as Element, onClose: vi.fn() }
    )
    expect(res).toBe('trapped')
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(els[2].focus).toHaveBeenCalledTimes(1)
  })

  it('焦点逃逸至容器外时，Tab / Shift+Tab 拉回容器首尾', () => {
    const { container, els } = makeMockContainer(['first', 'last'])
    const outside = makeMockElement('outside') as unknown as Element

    handleDialogKeyDown(
      { key: 'Tab', shiftKey: false, preventDefault: vi.fn() },
      { container, activeElement: outside, onClose: vi.fn() }
    )
    expect(els[0].focus).toHaveBeenCalledTimes(1)

    handleDialogKeyDown(
      { key: 'Tab', shiftKey: true, preventDefault: vi.fn() },
      { container, activeElement: outside, onClose: vi.fn() }
    )
    expect(els[1].focus).toHaveBeenCalledTimes(1)
  })

  it('QaImportModal 与 CommandPalette 均已接入 useDialogFocus 与遮罩关闭', () => {
    const qaModal = read('src/renderer/src/components/QaImportModal.tsx')
    expect(qaModal).toContain('useDialogFocus')
    expect(qaModal).toContain('event.target === event.currentTarget')
    expect(qaModal).toContain('tabIndex={-1}')
    expect(qaModal).toContain('aria-modal="true"')

    const palette = read('src/renderer/src/components/ui/CommandPalette.tsx')
    expect(palette).toContain('useDialogFocus')
    expect(palette).toContain('initialFocusRef: inputRef')
    expect(palette).toContain('tabIndex={-1}')
    expect(palette).toContain('aria-modal="true"')
    expect(palette).toContain('onMouseDown={onClose}')

    const hook = read('src/renderer/src/hooks/useDialogFocus.ts')
    expect(hook).toContain('previousFocus.isConnected')
    expect(hook).toContain('previousFocus.focus()')
  })
})

describe('QA-02: clearSetupDraft 与 settings:clearAllData 联动清理', () => {
  it('clearSetupDraft 清空 localStorage 草稿键与内存草稿状态', async () => {
    const memory = new Map<string, string>()
    const mockLocalStorage = {
      getItem: (k: string) => (memory.has(k) ? memory.get(k)! : null),
      setItem: (k: string, v: string) => {
        memory.set(k, v)
      },
      removeItem: (k: string) => {
        memory.delete(k)
      }
    }
    vi.stubGlobal('localStorage', mockLocalStorage)
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) })

    const { DRAFT_KEY, EMPTY_DRAFT, clearSetupDraft, loadDraft, useAppStore } = await import(
      '../src/renderer/src/lib/store'
    )

    useAppStore.getState().patchDraft({
      role: 'Senior AI Engineer',
      resume: '构造测试简历内容',
      jd: '构造测试 JD 内容',
      companyName: '测试公司'
    })
    expect(localStorage.getItem(DRAFT_KEY)).toContain('构造测试简历内容')

    clearSetupDraft()

    expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
    expect(loadDraft()).toEqual(EMPTY_DRAFT)
    expect(useAppStore.getState().draft).toEqual(EMPTY_DRAFT)

    vi.unstubAllGlobals()
  })

  it('SettingsPage 在 clearAllData 成功后同步调用 clearSetupDraft', () => {
    const settingsPage = read('src/renderer/src/pages/SettingsPage.tsx')
    expect(settingsPage).toMatch(/clearAllData\(\)\s*[\r\n]+\s*clearSetupDraft\(\)/)
  })
})

describe('QA-03: OverlayPage 二维码 SVG 安全渲染', () => {
  it('不再包含 dangerouslySetInnerHTML，改用 data:image/svg+xml 编码渲染', () => {
    const overlayPage = read('src/renderer/src/pages/OverlayPage.tsx')
    expect(overlayPage).not.toContain('dangerouslySetInnerHTML')
    expect(overlayPage).toContain('data:image/svg+xml;charset=utf-8,${encodeURIComponent(duo.qrSvg)}')
    expect(overlayPage).toContain('alt="双机连接二维码"')
  })
})
