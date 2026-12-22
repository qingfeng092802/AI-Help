import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mockState = vi.hoisted(() => ({
  userData: '',
  encryptionAvailable: true
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => mockState.userData
  },
  safeStorage: {
    isEncryptionAvailable: () => mockState.encryptionAvailable,
    encryptString: (text: string) => Buffer.from(`ENC(${text})`, 'utf-8'),
    decryptString: (buf: Buffer) => {
      const s = buf.toString('utf-8')
      if (!s.startsWith('ENC(') || !s.endsWith(')')) throw new Error('bad cipher')
      return s.slice(4, -1)
    }
  },
  BrowserWindow: {
    getAllWindows: () => []
  },
  ipcMain: {
    handle: vi.fn(),
    on: vi.fn()
  }
}))

import { extractSseData, formatCacheUsage } from '../src/main/ai'
import { toPcmBuffer } from '../src/main/ipc/handlers/asr.ipc'
import {
  assertValidProvider,
  assertValidSecretKey,
  isTrustedFrameUrl,
  pickWritable,
  TURN_WRITABLE_KEYS
} from '../src/main/ipc/guards'
import { extractDocument } from '../src/main/knowledge/importer'
import http from 'node:http'
import https from 'node:https'
import { EventEmitter } from 'node:events'
import { fetchWebPage, htmlToText } from '../src/main/knowledge/web'
import { writeFileAtomicSync } from '../src/main/store/atomicWrite'
import { Database } from '../src/main/store/database'
import { migrateDataDir } from '../src/main/store/migrate'
import { SecretStore } from '../src/main/store/secrets'
import { VolcanoASREngine } from '../src/main/asr/volcano'
import { AsrManager } from '../src/main/asr'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.restoreAllMocks()
  mockState.encryptionAvailable = true
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('Phase A1: toPcmBuffer 正确处理 ArrayBufferView 偏移与宽类型', () => {
  it('保留 Uint8Array 子视图的 byteOffset 与 byteLength', () => {
    const backing = new Uint8Array([0xaa, 0xbb, 0x01, 0x02, 0x03, 0x04, 0xcc])
    const view = new Uint8Array(backing.buffer, 2, 4)
    expect([...(toPcmBuffer(view) ?? [])]).toEqual([0x01, 0x02, 0x03, 0x04])
  })

  it('保留 Int16Array 的完整双字节小端序而非截断为 uint8', () => {
    const samples = new Int16Array([300, -300])
    const buf = toPcmBuffer(samples)
    expect(buf).not.toBeNull()
    expect(buf?.byteLength).toBe(4)
    expect(buf?.readInt16LE(0)).toBe(300)
    expect(buf?.readInt16LE(2)).toBe(-300)
  })

  it('拒绝非法输入与空视图', () => {
    expect(toPcmBuffer(null)).toBeNull()
    expect(toPcmBuffer('pcm')).toBeNull()
    expect(toPcmBuffer(new Uint8Array(0))).toBeNull()
  })
})

describe('Phase A3/C1: SQLite 存储、自动迁移与损坏恢复', () => {
  it('行级写入重开后完整保留，且自动从旧版 JSON 迁移并保留 .migrated-*.bak', () => {
    const dir = makeTempDir('ia-db-migrate-')
    const legacy = {
      knowledgeBases: [
        {
          id: 'kb-legacy',
          name: '旧库',
          desc: 'desc',
          createdAt: 1,
          updatedAt: 2,
          entries: [
            {
              id: 'e-1',
              title: '旧条目',
              content: '旧正文',
              source: 'manual',
              aliases: ['别名A'],
              verbatim: true,
              isEnabled: true,
              createdAt: 1,
              updatedAt: 2
            }
          ]
        }
      ],
      sessions: [
        {
          id: 's-legacy',
          title: '旧场次',
          role: '后端',
          context: 'ctx',
          activeKBIds: ['kb-legacy'],
          kind: 'formal',
          overallScore: 80,
          summaryFeedback: '',
          strengthsText: '',
          improvementsText: '',
          startedAt: 1,
          endedAt: 5,
          updatedAt: 5,
          turns: [
            {
              id: 't-1',
              question: '什么是事务',
              answer: 'ACID',
              category: '',
              feedback: '',
              suggestedAnswer: '',
              score: 0,
              dimensions: null,
              speakerLabel: 'interviewer',
              screenshotData: null,
              truthSource: 'ai_assumed',
              isTruncated: true,
              createdAt: 3
            }
          ]
        }
      ]
    }
    fs.writeFileSync(path.join(dir, 'interview-assistant.json'), JSON.stringify(legacy), 'utf-8')

    const db = new Database(dir)
    try {
      expect(fs.existsSync(path.join(dir, 'interview-assistant.sqlite'))).toBe(true)
      const baks = fs.readdirSync(dir).filter((f) => f.includes('.migrated-'))
      expect(baks.length).toBe(1)
      expect(db.listKnowledgeBases()[0].entries[0].verbatim).toBe(true)
      expect(db.listKnowledgeBases()[0].entries[0].aliases).toEqual(['别名A'])
      expect(db.listSessions()[0].turns[0].isTruncated).toBe(true)

      db.createKnowledgeBase('版本二', 'v2')
      db.flush()
    } finally {
      db.close()
    }

    const reopened = new Database(dir)
    try {
      expect(reopened.listKnowledgeBases().some((kb) => kb.name === '版本二')).toBe(true)
    } finally {
      reopened.close()
    }
  })

  it('损坏 JSON 恢复暴露告警文案，且首次用户改动会安全落盘默认 KB 与新数据', () => {
    const dir = makeTempDir('ia-db-corrupt-')
    fs.writeFileSync(path.join(dir, 'interview-assistant.json'), '{bad json', 'utf-8')
    const db = new Database(dir)
    try {
      expect(db.getRecoveryWarning()).toMatch(/损坏/)
      expect(fs.existsSync(path.join(dir, 'interview-assistant.sqlite'))).toBe(false)
      db.createKnowledgeBase('新库', 'ok')
      db.flush()
      expect(fs.existsSync(path.join(dir, 'interview-assistant.sqlite'))).toBe(true)
    } finally {
      db.close()
    }
  })

  it('损坏 SQLite 文件被备份为 .corrupt-* 并暴露告警文案', () => {
    const dir = makeTempDir('ia-db-corrupt-sqlite-')
    fs.writeFileSync(path.join(dir, 'interview-assistant.sqlite'), 'not a sqlite db', 'utf-8')
    const db = new Database(dir)
    try {
      expect(db.getRecoveryWarning()).toMatch(/损坏/)
      const backups = fs.readdirSync(dir).filter((f) => f.includes('.corrupt-'))
      expect(backups.length).toBe(1)
      expect(db.listSessions().length).toBe(0)
      expect(db.listKnowledgeBases().length).toBe(2)
    } finally {
      db.close()
    }
  })
})

describe('Phase A4: SecretStore 防假成功与 atomicWrite Windows 回退', () => {
  it('safeStorage 不可用时抛错且不污染内存旧值', () => {
    mockState.userData = makeTempDir('ia-secret-')
    mockState.encryptionAvailable = true
    const store = new SecretStore()
    store.write('api-key-openai', 'sk-old-123456')

    mockState.encryptionAvailable = false
    expect(() => store.write('api-key-openai', 'sk-new-999999')).toThrow(/安全存储/)
    expect(store.read('api-key-openai')).toBe('sk-old-123456')
    expect(store.wasLastWriteBlocked()).toBe(true)
  })

  it('renameSync 遇到 EPERM 时回退 copyFileSync 并清理临时文件', () => {
    const dir = makeTempDir('ia-atomic-')
    const target = path.join(dir, 'data.json')
    fs.writeFileSync(target, 'old', 'utf-8')
    const err = Object.assign(new Error('busy'), { code: 'EPERM' })
    vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw err
    })

    writeFileAtomicSync(target, 'new-content')
    expect(fs.readFileSync(target, 'utf-8')).toBe('new-content')
    expect(fs.readdirSync(dir)).toEqual(['data.json'])
  })
})

describe('Phase A5/A6: IPC 白名单、字段权责与来源 URL 校验', () => {
  it('拦截原型链与未知 provider / secret key', () => {
    expect(assertValidProvider('deepseek')).toBe('deepseek')
    expect(() => assertValidProvider('__proto__')).toThrow()
    expect(() => assertValidProvider('unknown')).toThrow()

    expect(assertValidSecretKey('asr-volcano-api-key')).toBe('asr-volcano-api-key')
    expect(assertValidSecretKey('search-api-key-deepseek')).toBe('search-api-key-deepseek')
    expect(() => assertValidSecretKey('api-key-openai')).toThrow()
    expect(() => assertValidSecretKey('search-api-key-off')).toThrow()
  })

  it('pickWritable 阻止覆写 screenshotData/actualSpokenAnswer 并截断超长文本', () => {
    const out = pickWritable(
      {
        screenshotData: '../../secret',
        actualSpokenAnswer: 'forged',
        truthSource: 'manual_override',
        answer: 'a'.repeat(25_000),
        score: 88
      },
      TURN_WRITABLE_KEYS
    )
    expect(out).not.toHaveProperty('screenshotData')
    expect(out).not.toHaveProperty('actualSpokenAnswer')
    expect(out).not.toHaveProperty('truthSource')
    expect((out.answer as string).length).toBe(20_000)
    expect(out.score).toBe(88)
  })

  it('isTrustedFrameUrl 仅放行 file:// 与同源 devUrl', () => {
    expect(isTrustedFrameUrl('file:///app/index.html')).toBe(true)
    expect(isTrustedFrameUrl('http://localhost:5173/overlay.html', 'http://localhost:5173')).toBe(
      true
    )
    expect(isTrustedFrameUrl('https://evil.example/x', 'http://localhost:5173')).toBe(false)
    expect(isTrustedFrameUrl('http://localhost:5173.evil.com/', 'http://localhost:5173')).toBe(
      false
    )
  })
})

describe('Phase A7: web.ts 实体解码、嵌套 div 提取与流式体积限制', () => {
  it('正确解码大于 0xFFFF 的十进制与十六进制实体，且不被嵌套 div 提前截断', () => {
    const html =
      '<div class="content"><div>头</div><p>中段正文 &#128512; &#x1F601;</p></div><p>尾部不能丢</p>'
    const text = htmlToText(html)
    expect(text).toContain('😀')
    expect(text).toContain('😁')
    expect(text).toContain('尾部不能丢')
  })

  it('无 content-length 的 chunked 超大流会被中途 destroy', async () => {
    let destroyed = false
    const chunk = Buffer.alloc(600 * 1024)
    const reqMock = Object.assign(new EventEmitter(), {
      end() {
        process.nextTick(() => {
          const resMock = Object.assign(new EventEmitter(), {
            statusCode: 200,
            headers: { 'content-type': 'text/html' },
            pause() {
              return this
            },
            resume() {
              setImmediate(() => {
                for (let i = 0; i < 10; i += 1) {
                  if (destroyed) break
                  resMock.emit('data', chunk)
                }
                if (!destroyed) resMock.emit('end')
              })
              return this
            },
            destroy() {
              destroyed = true
            }
          })
          cb(resMock as unknown as http.IncomingMessage)
        })
      },
      destroy() {
        destroyed = true
        return this
      }
    })
    let cb: (res: http.IncomingMessage) => void = () => {}
    vi.spyOn(https, 'request').mockImplementationOnce(((_opts: unknown, callback: unknown) => {
      cb = callback as (res: http.IncomingMessage) => void
      return reqMock as unknown as http.ClientRequest
    }) as typeof https.request)

    await expect(fetchWebPage('https://93.184.216.34/huge')).rejects.toThrow(/体积过大/)
    expect(destroyed).toBe(true)
  })
})

describe('Phase A8: importer.ts 畸形 ZIP 边界保护', () => {
  it('截断的中央目录抛出可读错误而非 RangeError', async () => {
    const dir = makeTempDir('ia-zip-')
    const file = path.join(dir, 'broken.docx')
    const buf = Buffer.alloc(32)
    // 写入 EOCD 签名，声称有 1 个目录项但偏移越界
    buf.writeUInt32LE(0x06054b50, 10)
    buf.writeUInt16LE(1, 20)
    buf.writeUInt32LE(999, 26)
    fs.writeFileSync(file, buf)

    await expect(extractDocument(file)).rejects.toThrow(/ZIP/)
  })
})

describe('Phase A9: VolcanoASREngine utterances 重置自愈', () => {
  it('服务端裁剪 utterances 数组导致长度变短时，复位游标继续输出新定稿句', () => {
    const utterances: string[] = []
    const engine = new VolcanoASREngine(
      {
        appId: 'a',
        accessToken: 't',
        apiKey: '',
        resourceId: 'volc.bigasr.sauc.duration',
        language: 'zh-CN',
        hotwords: [],
        corrections: []
      },
      {
        onStatus: () => {},
        onUtterance: (text) => utterances.push(text)
      }
    )

    const makePacket = (body: object): Buffer => {
      const payload = Buffer.from(JSON.stringify(body), 'utf-8')
      const frame = Buffer.alloc(8 + payload.length)
      frame[0] = 0x11
      frame[1] = 0x90 // server full response, flags = 0
      frame[2] = 0x10 // JSON, no compression
      frame[3] = 0x00
      frame.writeInt32BE(payload.length, 4)
      payload.copy(frame, 8)
      return frame
    }

    const handle = (engine as unknown as { handleResponse: (b: Buffer) => void }).handleResponse.bind(
      engine
    )
    handle(
      makePacket({
        result: {
          utterances: [
            { text: '第一句', definite: true },
            { text: '第二句', definite: true },
            { text: '第三句', definite: true }
          ]
        }
      })
    )
    // 服务端重置为仅剩 1 条新定稿
    handle(
      makePacket({
        result: {
          utterances: [{ text: '重置后的新句', definite: true }]
        }
      })
    )

    expect(utterances).toEqual(['第一句', '第二句', '第三句', '重置后的新句'])
  })
})

describe('Phase A10: Whisper 主路静音阈值不误丢有效语音', () => {
  it('silenceDurationSeconds=1 时说完 1s 人声停顿 1.2s 仍触发 flush 而非丢弃', () => {
    const manager = new AsrManager({
      onStatus: () => {},
      onUtterance: () => {},
      onLevel: () => {}
    })
    const flushSpy = vi
      .spyOn(manager as unknown as { flushWhisperSegment: () => Promise<void> }, 'flushWhisperSegment')
      .mockResolvedValue(undefined)

    const m = manager as unknown as {
      provider: string
      running: boolean
      silenceDurationSeconds: number
      handleChunk: (chunk: Buffer) => void
    }
    m.provider = 'whisper'
    m.running = true
    m.silenceDurationSeconds = 1

    const loud = Buffer.alloc(6400)
    for (let i = 0; i < 3200; i += 1) loud.writeInt16LE(2000, i * 2)
    const silence = Buffer.alloc(6400)

    for (let i = 0; i < 5; i += 1) m.handleChunk(loud)
    for (let i = 0; i < 6; i += 1) m.handleChunk(silence)

    expect(flushSpy).toHaveBeenCalledTimes(1)
  })
})

describe('Phase A11: SSE 无空格 data: 与缓存诊断 NaN 防护', () => {
  it('extractSseData 同时兼容有空格与无空格前缀', () => {
    expect(extractSseData('data: {"a":1}')).toBe('{"a":1}')
    expect(extractSseData('data:{"a":1}')).toBe('{"a":1}')
    expect(extractSseData('event: ping')).toBeNull()
  })

  it('formatCacheUsage 遇到非法数字返回 null 而非 NaN%', () => {
    expect(
      formatCacheUsage({ prompt_tokens: 100, prompt_cache_hit_tokens: 'not-a-number' }, 'test')
    ).toBeNull()
  })
})

describe('Phase A14: migrateDataDir 子目录防护与时间戳备份', () => {
  it('拒绝迁移到原数据目录内部', () => {
    const oldDir = makeTempDir('ia-mig-')
    expect(() => migrateDataDir(oldDir, path.join(oldDir, 'nested'))).toThrow(/内部/)
  })

  it('目标已有 JSON 时生成带时间戳的 .bak 且不覆盖历史备份', () => {
    const oldDir = makeTempDir('ia-mig-old-')
    const newDir = makeTempDir('ia-mig-new-')
    fs.writeFileSync(path.join(oldDir, 'interview-assistant.json'), '{"v":2}', 'utf-8')
    fs.writeFileSync(path.join(newDir, 'interview-assistant.json'), '{"v":1}', 'utf-8')

    migrateDataDir(oldDir, newDir)
    expect(fs.readFileSync(path.join(newDir, 'interview-assistant.json'), 'utf-8')).toBe('{"v":2}')
    const baks = fs.readdirSync(newDir).filter((name) => name.includes('.bak-'))
    expect(baks.length).toBe(1)
    expect(fs.readFileSync(path.join(newDir, baks[0]), 'utf-8')).toBe('{"v":1}')
  })
})
