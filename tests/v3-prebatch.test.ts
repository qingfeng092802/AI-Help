import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { ALLOWED_IPC_EVENTS } from '../src/shared/ipcContract'

const ROOT = path.resolve(__dirname, '..')

describe('V3 Pre-Batch 安全边界与工程卫生回归', () => {
  it('ALLOWED_IPC_EVENTS 包含所有核心事件通道并拒绝未知通道', () => {
    expect(ALLOWED_IPC_EVENTS.has('data:changed')).toBe(true)
    expect(ALLOWED_IPC_EVENTS.has('settings:changed')).toBe(true)
    expect(ALLOWED_IPC_EVENTS.has('shortcut:screenshot')).toBe(true)
    expect(ALLOWED_IPC_EVENTS.has('overlay:capture-queue')).toBe(true)
    expect(ALLOWED_IPC_EVENTS.has('ai:token')).toBe(true)
    expect(ALLOWED_IPC_EVENTS.has('asr:utterance')).toBe(true)
    expect(ALLOWED_IPC_EVENTS.has('__evil__:channel')).toBe(false)
  })

  it('preload/index.ts 的 on() 使用白名单校验且不再调用 removeAllListeners', () => {
    const preloadSrc = fs.readFileSync(path.join(ROOT, 'src/preload/index.ts'), 'utf8')
    expect(preloadSrc).toContain('ALLOWED_IPC_EVENTS.has(channel)')
    const onBlock = preloadSrc.slice(preloadSrc.indexOf('on: (channel: string'), preloadSrc.indexOf('off: (channel: string'))
    expect(onBlock).not.toContain('removeAllListeners')
    expect(onBlock).toContain('removeListener(channel, listener)')
  })

  it('4 个渲染窗口保持 sandbox 默认开启', () => {
    const windowsSrc = fs.readFileSync(path.join(ROOT, 'src/main/windows.ts'), 'utf8')
    expect(windowsSrc).toContain("process.env.INTERVIEW_ASSISTANT_DISABLE_RENDERER_SANDBOX !== '1'")
    expect(windowsSrc).toContain('sandbox: RENDERER_SANDBOX')
  })

  it('tailwind.config.js 包含 shortcuts.html 与 Inter 字体', () => {
    const tw = fs.readFileSync(path.join(ROOT, 'tailwind.config.js'), 'utf8')
    expect(tw).toContain('./src/renderer/shortcuts.html')
    expect(tw).toContain("'Inter'")
  })

  it('styles.css 修复 overlay-resize-grip 为 rgb(var(--app-muted))', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src/renderer/src/styles.css'), 'utf8')
    expect(css).toContain('color: rgb(var(--app-muted));')
    expect(css).not.toContain('color: var(--app-muted')
  })

  it('ErrorBoundary 已创建并接入 App.tsx', () => {
    const ebPath = path.join(ROOT, 'src/renderer/src/components/ErrorBoundary.tsx')
    expect(fs.existsSync(ebPath)).toBe(true)
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/App.tsx'), 'utf8')
    expect(appSrc).toContain('<ErrorBoundary')
  })

  it('根目录存在 MIT LICENSE 文件', () => {
    const license = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8')
    expect(license).toContain('MIT License')
  })
})
