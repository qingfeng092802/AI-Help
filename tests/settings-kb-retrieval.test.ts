/**
 * 新增设置项的「默认值 + 持久化」测试。
 *
 * 为什么单独开一个文件：设置项的失效方式是静默的——默认值漏加、旧配置文件
 * 读回来缺字段、patch 写了但没读到。这三种都不会报错，只会让用户以为
 * 自己开了某个功能而实际没开。所以对每个新增的布尔设置项都要锁三件事：
 *   1. 默认值就是设计值
 *   2. 从「缺少该字段的旧配置文件」读回来时，补上默认值
 *   3. patch 写进去、重新读出来，值还在
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

const tmpRoot = path.join(os.tmpdir(), `ia-settings-test-${process.pid}`)

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => (name === 'documents' ? tmpRoot : path.join(tmpRoot, 'userData'))
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: () => '',
    decryptString: () => ''
  }
}))

describe('设置项：kbRetrievalEnabled（大库自动检索开关）', () => {
  beforeEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
    fs.mkdirSync(path.join(tmpRoot, 'userData'), { recursive: true })
  })
  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('默认关闭：新装用户不会因为升级悄悄走上检索分支', async () => {
    vi.resetModules()
    const { SettingsStore } = await import('../src/main/store/settings')
    const store = new SettingsStore()
    expect(store.get('kbRetrievalEnabled')).toBe(false)
  })

  it('旧配置文件缺少该字段时补默认值，而不是变成 undefined', async () => {
    const settingsPath = path.join(tmpRoot, 'userData', 'settings.json')
    // 模拟升级前的老配置：完全不知道这个字段
    fs.writeFileSync(settingsPath, JSON.stringify({ apiProvider: 'deepseek', enableBM25: true }), 'utf-8')
    vi.resetModules()
    const { SettingsStore } = await import('../src/main/store/settings')
    const store = new SettingsStore()
    expect(store.get('kbRetrievalEnabled')).toBe(false)
    // 同时不能把用户已有的设置冲掉
    expect(store.get('enableBM25')).toBe(true)
  })

  it('patch 写入后重新读出来仍在（深合并不能丢字段）', async () => {
    vi.resetModules()
    const { SettingsStore } = await import('../src/main/store/settings')
    const store = new SettingsStore()
    store.patch({ kbRetrievalEnabled: true })
    expect(store.get('kbRetrievalEnabled')).toBe(true)

    // 重新实例化 = 模拟重启应用
    vi.resetModules()
    const reloaded = await import('../src/main/store/settings')
    const store2 = new reloaded.SettingsStore()
    expect(store2.get('kbRetrievalEnabled')).toBe(true)
  })
})
