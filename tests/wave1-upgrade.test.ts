import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'
import { afterEach, describe, expect, it } from 'vitest'
import { VolcanoASREngine } from '../src/main/asr/volcano'
import { Database } from '../src/main/store/database'

const require = createRequire(import.meta.url)
const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('Wave 1 U2: VolcanoASREngine 弱网丢帧回调', () => {
  it('bufferedAmount 超限时触发 onPacketDrop 并携带累计丢帧数', () => {
    const drops: Array<{ count: number; reason: string }> = []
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
        onUtterance: () => {},
        onPacketDrop: (count, reason) => drops.push({ count, reason })
      }
    )

    const e = engine as unknown as {
      connected: boolean
      socket: { readyState: number; bufferedAmount: number; send: () => void; close: () => void; terminate: () => void } | null
    }
    e.connected = true
    e.socket = {
      readyState: 1,
      bufferedAmount: 300 * 1024,
      send: () => {},
      close: () => {},
      terminate: () => {}
    }

    engine.sendAudio(Buffer.alloc(6400))
    expect(drops.length).toBe(1)
    expect(drops[0].count).toBe(1)
    expect(drops[0].reason).toMatch(/积压/)
  })
})

describe('Wave 1 U4: scripts/read-db.cjs 优先读 SQLite 并回退旧 JSON', () => {
  it('从 SQLite 目录完整读回知识库与会话轮次', () => {
    const { readDatabase } = require('../scripts/read-db.cjs') as {
      readDatabase: (dir: string) => {
        knowledgeBases: Array<{ name: string; entries: Array<{ title: string }> }>
        sessions: Array<{ title: string; turns: Array<{ question: string }> }>
      }
    }
    const dir = makeTempDir('ia-read-db-')
    const db = new Database(dir)
    const kb = db.createKnowledgeBase('测试库', 'd')
    db.addEntry(kb.id, { title: '问题一', content: '答案一' })
    const session = db.createSession({ title: '测试场' })
    db.addTurn(session.id, { question: 'Q1', answer: 'A1' })
    db.close()

    const loaded = readDatabase(dir)
    expect(loaded.knowledgeBases.some((item) => item.name === '测试库')).toBe(true)
    expect(loaded.sessions[0].turns[0].question).toBe('Q1')
  })

  it('仅存在旧版 JSON 时正常回退读取', () => {
    const { readDatabase } = require('../scripts/read-db.cjs') as {
      readDatabase: (dir: string) => { knowledgeBases: Array<{ id: string }>; sessions: unknown[] }
    }
    const dir = makeTempDir('ia-read-db-json-')
    fs.writeFileSync(
      path.join(dir, 'interview-assistant.json'),
      JSON.stringify({ knowledgeBases: [{ id: 'legacy' }], sessions: [] }),
      'utf-8'
    )
    expect(readDatabase(dir).knowledgeBases[0].id).toBe('legacy')
  })
})
