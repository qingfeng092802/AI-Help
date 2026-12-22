import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { AIError, setTransport, streamResponse } from '../src/main/ai'
import { Database } from '../src/main/store/database'
import { ScreenshotStore } from '../src/main/store/shots'
import type { APIConfig } from '../src/shared/types'

function openAIConfig(): APIConfig {
  return {
    provider: 'openai',
    apiKey: 'sk-test-phase1',
    apiURL: 'https://api.example.com/v1',
    model: 'gpt-4o-mini'
  }
}

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  setTransport(null)
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('Phase 1: SSE 流式超时、取消与游标解析加固', () => {
  it('响应头到达后 SSE 半途挂死 → 触发单块空闲超时而非永久挂起', async () => {
    let cancelled = false
    setTransport(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const line = `data: ${JSON.stringify({ choices: [{ delta: { content: '第一段' } }] })}\n\n`
          controller.enqueue(new TextEncoder().encode(line))
          // 故意不 close，也不发下一块，模拟上游 SSE 挂死
        },
        cancel() {
          cancelled = true
        }
      })
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' }
      })
    })

    const tokens: string[] = []
    await expect(
      streamResponse(openAIConfig(), 'SYS', 'Q', 128, {
        onToken: (t) => tokens.push(t),
        timeoutMs: 40
      })
    ).rejects.toThrow(/请求超时/)
    expect(tokens).toEqual(['第一段'])
    expect(cancelled).toBe(true)
  })

  it('响应头到达后外部 signal 中止 → 立即取消 reader 并抛出取消错误', async () => {
    let cancelled = false
    const ac = new AbortController()
    setTransport(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const line = `data: ${JSON.stringify({ choices: [{ delta: { content: '开头' } }] })}\n\n`
          controller.enqueue(new TextEncoder().encode(line))
          setTimeout(() => ac.abort(), 15)
        },
        cancel() {
          cancelled = true
        }
      })
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' }
      })
    })

    await expect(
      streamResponse(openAIConfig(), 'SYS', 'Q', 128, {
        onToken: () => {},
        signal: ac.signal,
        timeoutMs: 5000
      })
    ).rejects.toBeInstanceOf(AIError)
    expect(cancelled).toBe(true)
  })

  it('跨 chunk 拆断的多字节 UTF-8 中文与 CRLF 行尾能够完整无损解析', async () => {
    const raw =
      `data: ${JSON.stringify({ choices: [{ delta: { content: '高并发' } }] })}\r\n` +
      `data: ${JSON.stringify({ choices: [{ delta: { content: '架构' } }] })}\r\n` +
      `data: [DONE]\r\n`
    const bytes = new TextEncoder().encode(raw)
    // 故意在多字节中文字符内部切开
    const splitAt = bytes.indexOf(0xe5) + 1

    setTransport(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes.subarray(0, splitAt))
          controller.enqueue(bytes.subarray(splitAt))
          controller.close()
        }
      })
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' }
      })
    })

    const tokens: string[] = []
    const full = await streamResponse(openAIConfig(), 'SYS', 'Q', 128, {
      onToken: (t) => tokens.push(t)
    })
    expect(full).toBe('高并发架构')
    expect(tokens).toEqual(['高并发', '架构'])
  })
})

describe('Phase 1: Database 异步串行落盘', () => {
  it('flushAsync 正确落盘且持久化可被新实例完整读回', async () => {
    const dir = makeTempDir('ia-db-phase1-')
    const db = new Database(dir)
    const kb = db.createKnowledgeBase('系统设计', '高并发案例')
    db.addEntry(kb.id, { title: '缓存穿透', content: '布隆过滤器 + 空值缓存' })
    await db.flushAsync()

    const reloaded = new Database(dir)
    const found = reloaded.listKnowledgeBases().find((item) => item.id === kb.id)
    expect(found).toBeDefined()
    expect(found?.entries[0]?.title).toBe('缓存穿透')
    // 确认无残留 .tmp 文件
    const leftovers = fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'))
    expect(leftovers).toEqual([])
    db.close()
    reloaded.close()
  })
})

describe('Phase 1: ScreenshotStore O(1) LRU 缓存淘汰', () => {
  it('满 60 条后仅淘汰最久未用条目，最近访问的热点条目保留在缓存中', () => {
    const dir = makeTempDir('ia-shots-phase1-')
    const store = new ScreenshotStore(dir)
    const pngBase64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

    const rels: string[] = []
    for (let i = 0; i < 61; i += 1) {
      const rel = store.save(`turn_${i}`, pngBase64)
      expect(rel).not.toBeNull()
      rels.push(rel!)
    }

    // 读取 0..59 填满 60 条缓存
    for (let i = 0; i < 60; i += 1) {
      expect(store.read(rels[i])).toBe(pngBase64)
    }
    // 再次访问 turn_0，使其刷新为最近使用；此时最旧的是 turn_1
    expect(store.read(rels[0])).toBe(pngBase64)
    // 读取第 61 条 turn_60，应仅淘汰 turn_1
    expect(store.read(rels[60])).toBe(pngBase64)

    // 删除磁盘上的 turn_0 与 turn_1，验证 turn_0 仍在缓存中而 turn_1 已被淘汰
    fs.unlinkSync(path.join(dir, rels[0]))
    fs.unlinkSync(path.join(dir, rels[1]))
    expect(store.read(rels[0])).toBe(pngBase64)
    expect(store.read(rels[1])).toBeNull()
  })
})
