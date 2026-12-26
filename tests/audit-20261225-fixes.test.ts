import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { formatAiErrorMessage } from '../src/shared/errorMessage'

const ROOT = path.resolve(__dirname, '..')
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf-8')

describe('P2: formatAiErrorMessage 异常中文化', () => {
  it('剥离 Electron IPC 前缀并把 fetch failed 映射为中文可操作文案', () => {
    const raw = new Error("Error invoking remote method 'ai:generateIntro': TypeError: fetch failed")
    const formatted = formatAiErrorMessage(raw)
    expect(formatted).toBe('无法连接到模型服务，请检查接口地址、端口或本地服务是否已启动后重试')
    expect(formatted).not.toContain('Error invoking remote method')
    expect(formatted).not.toContain('fetch failed')
  })

  it('将常见网络/鉴权/限流/模型不存在异常映射为中文', () => {
    expect(formatAiErrorMessage('fetch failed')).toContain('无法连接到模型服务')
    expect(formatAiErrorMessage('connect ECONNREFUSED 127.0.0.1:59999')).toContain('无法连接到模型服务')
    expect(formatAiErrorMessage('Request timed out after 30000ms')).toContain('超时')
    expect(formatAiErrorMessage('HTTP 401 Unauthorized')).toContain('API Key')
    expect(formatAiErrorMessage('HTTP 429 rate limit exceeded')).toContain('限流')
    expect(formatAiErrorMessage('HTTP 404 model not found')).toContain('模型名称不存在')
  })

  it('保留已中文化的错误文案，只剥离外层 IPC 前缀', () => {
    const raw = "Error invoking remote method 'ai:generateIntro': Error: 请先配置模型 API Key"
    expect(formatAiErrorMessage(raw)).toBe('请先配置模型 API Key')
  })
})

describe('P1: 静态热键占用冲突透出与界面提示契约', () => {
  it('hotkeyManager 记录并导出 getStaticShortcutConflicts，IPC 与 App.tsx 接线完整', () => {
    const manager = read('src/main/services/hotkeyManager.ts')
    expect(manager).toContain('export function getStaticShortcutConflicts()')
    expect(manager).toContain('staticShortcutConflicts = []')
    expect(manager).toContain('recordStaticShortcutConflict(')

    const ipc = read('src/main/ipc/handlers/window.ipc.ts')
    expect(ipc).toContain("handleTyped('app:getStaticShortcutConflicts'")

    const contract = read('src/shared/ipcContract.ts')
    expect(contract).toContain("'app:getStaticShortcutConflicts'")

    const preload = read('src/preload/index.ts')
    expect(preload).toContain("getStaticShortcutConflicts: () => invoke('app:getStaticShortcutConflicts')")

    const app = read('src/renderer/src/App.tsx')
    expect(app).toContain('getStaticShortcutConflicts()')
    expect(app).toContain('被其他程序占用')
  })
})

describe('P3 / P4 / P6: 文档与清空确认文案', () => {
  it('MANUAL_TEST.md 已更新为五项与 42 passed', () => {
    const manual = read('MANUAL_TEST.md')
    expect(manual).toContain('下面五项必须由人在真实 Windows 桌面上跑一遍')
    expect(manual).toContain('期望：`42 passed`')
    expect(manual).not.toContain('期望：`13 passed`')
  })

  it('SettingsPage 清空全部数据确认文案说明保留内置预设知识库', () => {
    const settings = read('src/renderer/src/pages/SettingsPage.tsx')
    expect(settings).toContain('内置预设知识库将保留')
    expect(settings).toContain('clearSetupDraft()')
  })
})
