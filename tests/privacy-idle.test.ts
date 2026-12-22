/**
 * 隐私门禁（R8）——「待机不出网」必须可断言，而不是靠自觉。
 *
 * 覆盖三段最容易被顺手写出流量、又最不容易被发现的代码：
 *  1. 存储构造（Database / SettingsStore / SecretStore）——启动即跑；
 *  2. 答题前置链路（检索 + 服务商解析）——纯计算，不该碰网；
 *  3. AI 模块加载——不该在模块顶层发任何请求。
 *
 * 每条用例前装探针：所有出网入口（fetch / http(s) / socket / tls / dns /
 * WebSocket）被替换成「计数 + 抛错」。0 次 = 通过；真出网 = 抛
 * `NETWORK_BLOCKED`，测试离线、不产生任何真实流量。
 *
 * 先跑「正对照」证明探针本身不是死的——否则 0 可能只是探针没装对。
 */
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installNetProbe, type NetProbe } from '../_qa/privacy/net-probe'

const { tmpRoot } = vi.hoisted(() => ({
  tmpRoot: `${process.env.TEMP ?? '/tmp'}\\ia-privacy-test-${process.pid}`
}))

/**
 * 主进程存储模块在构造时读 `app.getPath('userData')` 与 `safeStorage`。
 * 这里只提供这两样，且 `isEncryptionAvailable` 返回 false —— 与「Windows
 * 上 DPAPI 不可用」的真实分支一致，顺带覆盖「拒绝降级写入」的路径。
 */
vi.mock('electron', () => ({
  app: { getPath: () => tmpRoot },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: () => '',
    decryptString: () => ''
  }
}))

let probe: NetProbe

beforeEach(() => {
  fs.mkdirSync(tmpRoot, { recursive: true })
  probe = installNetProbe()
})

afterEach(() => {
  probe.restore()
})

describe('探针自检（正对照）', () => {
  it('fetch 被拦下并计数', async () => {
    await expect(fetch('https://example.com/health')).rejects.toThrow('NETWORK_BLOCKED')
    expect(probe.counters.fetch).toBe(1)
    expect(probe.blocked).toEqual(['fetch:https://example.com/health'])
  })

  it('http.request 被拦下并计数', () => {
    expect(() => http.request('http://example.com/api')).toThrow('NETWORK_BLOCKED')
    expect(probe.counters.http).toBe(1)
  })

  it('裸 socket 与 WebSocket 都被拦下', () => {
    expect(() => net.connect(65000, '127.0.0.1')).toThrow('NETWORK_BLOCKED')
    expect(() => new WebSocket('wss://example.com/socket')).toThrow('NETWORK_BLOCKED')
    expect(probe.counters.socket).toBe(1)
    expect(probe.counters.webSocket).toBe(1)
  })
})

describe('待机零出站', () => {
  it('构造三个存储并读取：0 次出网', async () => {
    const { Database } = await import('../src/main/store/database')
    const { SettingsStore } = await import('../src/main/store/settings')
    const { SecretStore } = await import('../src/main/store/secrets')

    const db = new Database(path.join(tmpRoot, 'data'))
    expect(db.listSessions()).toEqual([])
    // 空库会预置两份默认知识库，这里只关心「读它不出网」，不锁预置内容
    expect(Array.isArray(db.listKnowledgeBases())).toBe(true)

    const settings = new SettingsStore()
    expect(typeof settings.get('dataDir')).toBe('string')

    const secrets = new SecretStore()
    expect(secrets.read('openai')).toBe('')

    expect(probe.counters.total).toBe(0)
    db.close()
  })

  it('知识库检索 + 服务商解析：0 次出网', async () => {
    const { findKbMatch } = await import('../src/shared/kbMatch')
    const { PROVIDERS, normalizeAPIBase } = await import('../src/shared/providers')

    const kb = [
      {
        id: 'kb1',
        name: '后端',
        entries: [{ id: 'e1', title: '闭包', content: '闭包是函数与其词法环境的组合', isEnabled: true }]
      }
    ] as never
    findKbMatch('什么是闭包', kb, ['kb1'])
    normalizeAPIBase('https://api.deepseek.com/v1/')
    PROVIDERS.openai.defaultModel

    expect(probe.counters.total).toBe(0)
  })

  it('加载 AI 模块：模块顶层不发请求', async () => {
    await import('../src/main/ai/index')
    expect(probe.counters.total).toBe(0)
  })

  it('更新器控制器不会自动检查更新（只有用户点击才 check）', async () => {
    const { createUpdaterController } = await import('../src/shared/updaterController')
    const calls: string[] = []
    createUpdaterController({
      updater: {
        on: () => {},
        checkForUpdates: async () => {
          calls.push('check')
        },
        downloadUpdate: async () => {},
        quitAndInstall: () => {}
      } as never,
      broadcast: () => {},
      getVersion: () => '2.0.27',
      isPackaged: true
    })
    expect(calls).toEqual([])
    expect(probe.counters.total).toBe(0)
  })
})

describe('探针生命周期', () => {
  it('restore 之后 fetch 恢复原实现（不会把桩留给下个用例）', () => {
    const original = globalThis.fetch
    probe.restore()
    expect(globalThis.fetch).not.toBe(original)
    expect(String(globalThis.fetch)).not.toContain('NETWORK_BLOCKED')
    expect(() => probe.restore()).not.toThrow()
  })
})