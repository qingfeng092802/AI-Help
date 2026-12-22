import fs from 'fs'
import os from 'os'
import path from 'path'
import { gzipSync } from 'zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AsrManager } from '../src/main/asr'
import { VolcanoASREngine } from '../src/main/asr/volcano'
import { ScreenshotStore } from '../src/main/store/shots'
import { findKbMatch, getBm25CacheStats, resetBm25Cache } from '../src/shared/kbMatch'
import type { KnowledgeBase } from '../src/shared/types'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.restoreAllMocks()
  resetBm25Cache()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

function makeKb(id: string, title: string, content: string, updatedAt = 100): KnowledgeBase {
  return {
    id,
    name: `KB-${id}`,
    desc: '',
    createdAt: updatedAt,
    updatedAt,
    entries: [
      {
        id: `e-${id}`,
        title,
        content,
        source: 'manual',
        createdAt: updatedAt,
        updatedAt,
        isEnabled: true
      }
    ]
  }
}

describe('Phase B2: KB 多槽 LRU BM25 缓存与条目级指纹', () => {
  it('两组 activeIds 交替查询 20 次只构建 2 次索引', () => {
    resetBm25Cache()
    const kbA = makeKb('a', '缓存雪崩', '大面积 key 同时失效导致数据库被打穿，可用随机过期时间与互斥锁')
    const kbB = makeKb('b', '数据库事务隔离', '读未提交、读已提交、可重复读、串行化四个隔离级别与幻读防护')
    const all = [kbA, kbB]

    for (let i = 0; i < 10; i += 1) {
      findKbMatch('key 失效怎么防数据库打穿', all, ['a'], { enableBM25: true })
      findKbMatch('幻读防护和可重复读怎么处理', all, ['b'], { enableBM25: true })
    }
    expect(getBm25CacheStats()).toEqual({ size: 2, builds: 2 })
  })

  it('绕过 kb.updatedAt 直接禁用条目时缓存签名失效并重新构建', () => {
    resetBm25Cache()
    const kb = makeKb('x', '缓存穿透', '查询不存在的数据会绕过缓存打到数据库，可用布隆过滤器解决')
    const r1 = findKbMatch('布隆过滤器解决什么问题', [kb], ['x'], { enableBM25: true })
    expect(r1).not.toBeNull()
    expect(getBm25CacheStats().builds).toBe(1)

    // 模拟外部直接修改条目 enabled 状态而不更新 kb.updatedAt
    kb.entries[0].isEnabled = false
    const r2 = findKbMatch('布隆过滤器解决什么问题', [kb], ['x'], { enableBM25: true })
    expect(r2).toBeNull()
  })
})

describe('Phase B3: VolcanoASREngine 异步压缩保序与取消安全', () => {
  it('并发 sendAudio 3 帧按严格递增序列号 1,2,3 发出，cleanup 后旧帧作废', async () => {
    const sentSeqs: number[] = []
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
        onUtterance: () => {}
      }
    )

    const e = engine as unknown as {
      connected: boolean
      socket: { readyState: number; bufferedAmount: number; send: (buf: Buffer, cb?: () => void) => void; close: () => void; terminate: () => void } | null
      sendChain: Promise<void>
    }
    e.connected = true
    e.socket = {
      readyState: 1,
      bufferedAmount: 0,
      send: (buf: Buffer, cb?: () => void) => {
        sentSeqs.push(buf.readInt32BE(4))
        cb?.()
      },
      close: () => {},
      terminate: () => {}
    }

    const pcm = Buffer.alloc(6400, 1)
    engine.sendAudio(pcm)
    engine.sendAudio(pcm)
    engine.sendAudio(pcm)
    await e.sendChain
    expect(sentSeqs).toEqual([1, 2, 3])

    // 再次入队后立刻 cleanup，已入队帧不得发送
    engine.sendAudio(pcm)
    engine.cleanup()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(sentSeqs).toEqual([1, 2, 3])
  })

  it('连续 2 个 gzip 压缩响应包经异步解压后严格保序输出', async () => {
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

    const makeGzipPacket = (body: object): Buffer => {
      const payload = gzipSync(Buffer.from(JSON.stringify(body), 'utf-8'))
      const frame = Buffer.alloc(8 + payload.length)
      frame[0] = 0x11
      frame[1] = 0x90
      frame[2] = 0x11 // JSON + gzip
      frame[3] = 0x00
      frame.writeInt32BE(payload.length, 4)
      payload.copy(frame, 8)
      return frame
    }

    const e = engine as unknown as {
      handleResponse: (b: Buffer) => void
      recvChain: Promise<void>
    }
    e.handleResponse(
      makeGzipPacket({ result: { utterances: [{ text: '异步一', definite: true }] } })
    )
    e.handleResponse(
      makeGzipPacket({
        result: {
          utterances: [
            { text: '异步一', definite: true },
            { text: '异步二', definite: true }
          ]
        }
      })
    )
    await e.recvChain
    expect(utterances).toEqual(['异步一', '异步二'])
  })
})

describe('Phase B4: ScreenshotStore 异步写删串行队列', () => {
  it('saveAsync 与 removeAsync 并发执行时最终状态为已删除且不留脏缓存', async () => {
    const dir = makeTempDir('ia-shot-async-')
    const store = new ScreenshotStore(dir)
    const dataUrl = `data:image/png;base64,${Buffer.from('fake-png-bytes').toString('base64')}`

    const savePromise = store.saveAsync('turn-1', dataUrl)
    const removePromise = store.removeAsync('shots/turn-1.png')
    const rel = await savePromise
    await removePromise

    expect(rel).toBe('shots/turn-1.png')
    expect(await store.readAsync('shots/turn-1.png')).toBeNull()
  })
})

describe('Phase B5: ChunkAccumulator 非对齐切片精确拼块', () => {
  it('多段不规则 PCM 精确切出 3 个 6400B 整块且逐字节一致', () => {
    const manager = new AsrManager({
      onStatus: () => {},
      onUtterance: () => {},
      onLevel: () => {}
    })
    const received: Buffer[] = []
    const m = manager as unknown as {
      running: boolean
      handleChunk: (chunk: Buffer) => void
    }
    m.running = true
    m.handleChunk = (chunk: Buffer) => received.push(chunk)

    const source = Buffer.alloc(19_200)
    for (let i = 0; i < source.length; i += 1) source[i] = i % 251

    manager.pushAudio(source.subarray(0, 1000))
    manager.pushAudio(source.subarray(1000, 6400))
    manager.pushAudio(source.subarray(6400, 12800))
    manager.pushAudio(source.subarray(12800, 16000))
    manager.pushAudio(source.subarray(16000, 19200))

    expect(received.length).toBe(3)
    expect(received[0].equals(source.subarray(0, 6400))).toBe(true)
    expect(received[1].equals(source.subarray(6400, 12800))).toBe(true)
    expect(received[2].equals(source.subarray(12800, 19200))).toBe(true)
  })
})
