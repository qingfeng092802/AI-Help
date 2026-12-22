import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it } from 'vitest'
import {
  resolveImporterWorkerPath,
  runInImporterWorker
} from '../src/main/knowledge/importer'
import { buildFtsMatchQuery, SqliteStore } from '../src/main/store/sqliteStore'
import { VolcanoASREngine } from '../src/main/asr/volcano'

const require = createRequire(import.meta.url)
const { analyzeLogText, formatReport } = require('../scripts/analyze-kv-cache.cjs') as {
  analyzeLogText: (text: string) => Array<{
    type: string
    kvSamples: number
    weightedHitPct: number | null
    ttftP50: number | null
    totalP95: number | null
  }>
  formatReport: (rows: unknown[], logPath: string) => string
}

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('U9: importer Worker 路径解析与超时终止', () => {
  it('优先解析 app.asar.unpacked 下的 importerWorker.js', () => {
    const root = makeTempDir('ia-worker-path-')
    const unpackedDir = path.join(root, 'app.asar.unpacked', 'out', 'main')
    fs.mkdirSync(unpackedDir, { recursive: true })
    const unpackedWorker = path.join(unpackedDir, 'importerWorker.js')
    fs.writeFileSync(unpackedWorker, '')

    const resolved = resolveImporterWorkerPath(path.join(root, 'app.asar', 'out', 'main'))
    expect(resolved).toBe(unpackedWorker)
  })

  it('Worker 超时会自动 terminate 并抛出可读错误', async () => {
    const dir = makeTempDir('ia-worker-timeout-')
    const hangWorker = path.join(dir, 'hang.cjs')
    fs.writeFileSync(hangWorker, 'setInterval(() => {}, 1000)')

    await expect(
      runInImporterWorker(
        { kind: 'docx', data: new Uint8Array([1, 2, 3]) },
        { workerPath: hangWorker, timeoutMs: 80 }
      )
    ).rejects.toThrow(/超时/)
  })

  it('Worker 缺失时安全返回 usedWorker=false 供主线程回退', async () => {
    const res = await runInImporterWorker(
      { kind: 'docx', data: new Uint8Array([1]) },
      { workerPath: null }
    )
    expect(res).toEqual({ usedWorker: false })
  })
})

describe('U10: SQLite FTS5 迁移回填、同步维护与安全查询', () => {
  it('旧库（user_version=0）打开后自动建 kb_fts 并回填已有启用条目', () => {
    const dir = makeTempDir('ia-fts-migrate-')
    const dbFile = path.join(dir, 'interview-assistant.sqlite')

    // 先模拟不含 kb_fts 且 user_version=0 的旧库
    const raw = new DatabaseSync(dbFile)
    raw.exec(`
      CREATE TABLE knowledge_bases (id TEXT PRIMARY KEY, name TEXT NOT NULL, desc TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE knowledge_entries (id TEXT PRIMARY KEY, kb_id TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, source TEXT NOT NULL, aliases_json TEXT, is_enabled INTEGER NOT NULL, verbatim INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, role TEXT NOT NULL, context TEXT NOT NULL, active_kb_ids_json TEXT NOT NULL, kind TEXT NOT NULL, overall_score REAL NOT NULL, summary_feedback TEXT NOT NULL, strengths_text TEXT NOT NULL, improvements_text TEXT NOT NULL, candidate_transcripts_json TEXT, started_at INTEGER NOT NULL, ended_at INTEGER, updated_at INTEGER NOT NULL);
      CREATE TABLE turns (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL, category TEXT NOT NULL, feedback TEXT NOT NULL, suggested_answer TEXT NOT NULL, score REAL NOT NULL, dimensions_json TEXT, speaker_label TEXT NOT NULL, screenshot_data TEXT, kb_matched INTEGER, kb_imported INTEGER, cue_points_json TEXT, shadow_correction_json TEXT, superseded_answers_json TEXT, actual_spoken_answer TEXT, truth_source TEXT, is_truncated INTEGER, created_at INTEGER NOT NULL);
    `)
    raw
      .prepare('INSERT INTO knowledge_bases VALUES (?, ?, ?, ?, ?)')
      .run('kb1', '后端', '', 1, 1)
    raw
      .prepare('INSERT INTO knowledge_entries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('e1', 'kb1', '缓存雪崩防护', '大面积 key 一起失效时通过过期时间加抖动与互斥锁避免数据库被打穿。', 'manual', '["cache avalanche"]', 1, null, 1, 1)
    raw
      .prepare('INSERT INTO knowledge_entries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('e2', 'kb1', '禁用条目', '缓存雪崩不应被禁用条目召回', 'manual', null, 0, null, 1, 1)
    raw.close()

    const store = new SqliteStore(dbFile)
    try {
      const hits = store.searchEntriesFts('key 一起失效 避免数据库被打穿', ['kb1'], 5)
      expect(hits.length).toBeGreaterThan(0)
      expect(hits[0].entryId).toBe('e1')
      expect(hits.some((h) => h.entryId === 'e2')).toBe(false)

      // 删除后 FTS5 同步移除
      store.deleteEntry('e1')
      expect(store.searchEntriesFts('缓存雪崩', ['kb1'], 5)).toHaveLength(0)

      // 特殊符号与 FTS5 操作符不抛异常
      const safeQuery = buildFtsMatchQuery('("NOT" OR NEAR*): "React"')
      expect(safeQuery.length).toBeGreaterThan(0)
      expect(() => store.searchEntriesFts('("NOT" OR NEAR*): "React" \x00', ['kb1'])).not.toThrow()
    } finally {
      store.close()
    }
  })
})

describe('U11: analyze-kv-cache.cjs 日志统计', () => {
  it('按题型聚合命中率与 TTFT/总耗时分位', () => {
    const sample = [
      '[KV-Cache] PrefixHit: 800 | Dynamic: 200 | Total: 1000 (80.0%) | Type: principle',
      '[KV-Cache] PrefixHit: 400 | Dynamic: 600 | Total: 1000 (40.0%) | Type: principle',
      '[timing] type=principle prep=12 prompt=1500 first=320 total=1100',
      '[timing] type=principle prep=18 prompt=1600 first=480 total=1900'
    ].join('\n')
    const rows = analyzeLogText(sample)
    expect(rows).toHaveLength(1)
    expect(rows[0].type).toBe('principle')
    expect(rows[0].weightedHitPct).toBe(60)
    expect(rows[0].ttftP50).toBe(320)
    expect(rows[0].totalP95).toBe(1900)
    expect(formatReport(rows, 'diag.log')).toContain('principle')
  })
})

describe('U12: VolcanoASREngine COMPRESSION_NONE 实验开关', () => {
  async function captureAudioCompressionByte(disableGzip: boolean): Promise<number> {
    const sentFrames: Buffer[] = []
    const fakeSocket = Object.assign(new EventEmitter(), {
      readyState: 1,
      bufferedAmount: 0,
      send(frame: Buffer, cb?: (err?: Error) => void) {
        sentFrames.push(frame)
        cb?.()
      },
      close() {},
      terminate() {}
    })
    const engine = new VolcanoASREngine(
      {
        appId: 'a',
        accessToken: 't',
        apiKey: '',
        resourceId: 'r',
        language: 'zh-CN',
        hotwords: [],
        corrections: [],
        disableGzip
      },
      { onStatus: () => {}, onUtterance: () => {} }
    )
    const internal = engine as unknown as { socket: unknown; connected: boolean; sendChain: Promise<void> }
    internal.socket = fakeSocket
    internal.connected = true
    engine.sendAudio(Buffer.alloc(320, 1))
    await internal.sendChain
    expect(sentFrames.length).toBeGreaterThanOrEqual(1)
    return sentFrames[0][2] & 0x0f
  }

  it('默认（disableGzip=false）音频帧压缩位为 0x01（gzip）', async () => {
    expect(await captureAudioCompressionByte(false)).toBe(0x01)
  })

  it('开启 disableGzip=true 时音频帧压缩位为 0x00（COMPRESSION_NONE）', async () => {
    expect(await captureAudioCompressionByte(true)).toBe(0x00)
  })
})
