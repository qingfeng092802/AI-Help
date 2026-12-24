import { logger } from '../logger'
import { randomUUID } from 'crypto'
import fs from 'fs'
import path from 'path'
import { normalizeAliases } from '../../shared/kbMatch'
import type {
  ConversationTurn,
  InterviewSession,
  InterviewSessionKind,
  KnowledgeBase,
  KnowledgeEntry,
  SpeakerLabel
} from '../../shared/types'
import { SqliteStore, type DatabaseShape } from './sqliteStore'

const SQLITE_FILENAME = 'interview-assistant.sqlite'
const LEGACY_JSON_FILENAME = 'interview-assistant.json'

function uniqueBackupPath(targetPath: string, tag: string): string {
  const stamp = Date.now()
  let candidate = `${targetPath}.${tag}-${stamp}`
  let seq = 1
  while (fs.existsSync(candidate)) {
    candidate = `${targetPath}.${tag}-${stamp}-${seq}`
    seq += 1
  }
  return candidate
}

/**
 * 数据层（C1：基于 Node 24 内置 `node:sqlite` 的零原生编译 SQLite 实现）。
 *
 * - 内存保留工作集，读操作 O(1)；每次增删改直接执行单行预编译 SQL（WAL 模式），
 *   彻底消除历史增长后的全量 `JSON.stringify` 写盘阻塞。
 * - 首次启动若仅存在旧版 `interview-assistant.json`，自动事务性导入 SQLite
 *   并将旧 JSON 重命名为 `.migrated-<ts>.bak` 留档。
 * - 文件损坏时备份 `.corrupt-<ts>`，以内存空库启动并禁止自动落盘，直至用户主动修改。
 */
export class Database {
  private dataDir: string
  private dataPath: string
  private legacyJsonPath: string
  private store: SqliteStore | null = null
  private data: DatabaseShape = { knowledgeBases: [], sessions: [] }
  private dirty = false
  private closed = false
  /** 本次启动是从「损坏的数据文件」恢复的：此时禁止任何自动落盘 */
  private loadedFromCorrupt = false
  private recoveryWarning: string | null = null

  constructor(dataDir: string) {
    this.dataDir = dataDir
    this.dataPath = path.join(dataDir, SQLITE_FILENAME)
    this.legacyJsonPath = path.join(dataDir, LEGACY_JSON_FILENAME)
    this.load()
  }

  /** 当前数据根目录（供 V3 独立 JSON 存储模块复用） */
  getDataDir(): string {
    return this.dataDir
  }

  /** 截图文件所在目录（截图已外置，见 store/shots.ts） */
  getShotsDir(): string {
    return path.join(this.dataDir, 'shots')
  }

  /** 清空全部数据时，把外置的截图目录一并删掉，否则会留下孤儿文件 */
  removeAllShots(): void {
    const dir = this.getShotsDir()
    try {
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true })
    } catch (error) {
      logger.error('[db] 清空截图目录失败:', error)
    }
  }

  /** 若本次启动发生过损坏恢复，返回可读告警文案供界面提示 */
  getRecoveryWarning(): string | null {
    return this.recoveryWarning
  }

  /* ------------------------------ 加载与迁移 ------------------------------ */

  private load(): void {
    if (fs.existsSync(this.dataPath)) {
      this.loadFromSqlite()
    } else if (fs.existsSync(this.legacyJsonPath)) {
      this.migrateFromLegacyJson()
    } else {
      // 全新目录：推迟到 seedDefaultsIfNeeded 触发首次建库写入
      this.data = { knowledgeBases: [], sessions: [] }
    }
    this.seedDefaultsIfNeeded()
  }

  private loadFromSqlite(): void {
    try {
      const store = new SqliteStore(this.dataPath)
      if (!store.verifyIntegrity()) {
        store.close()
        throw new Error('SQLite 完整性校验失败')
      }
      this.store = store
      this.data = store.loadAll()
    } catch (error) {
      logger.error('[db] 读取 SQLite 数据文件失败，将以空数据启动:', error)
      this.backupCorruptSqlite()
      this.store = null
      this.data = { knowledgeBases: [], sessions: [] }
      this.loadedFromCorrupt = true
    }
  }

  private migrateFromLegacyJson(): void {
    let parsed: Partial<DatabaseShape>
    try {
      const raw = fs.readFileSync(this.legacyJsonPath, 'utf-8')
      parsed = JSON.parse(raw) as Partial<DatabaseShape>
    } catch (error) {
      logger.error('[db] 读取旧版 JSON 数据文件失败，将以空数据启动:', error)
      this.backupCorruptFile(this.legacyJsonPath)
      this.data = { knowledgeBases: [], sessions: [] }
      this.loadedFromCorrupt = true
      return
    }

    const migrated: DatabaseShape = {
      knowledgeBases: parsed.knowledgeBases ?? [],
      sessions: parsed.sessions ?? []
    }
    try {
      const store = new SqliteStore(this.dataPath)
      store.replaceAll(migrated)
      store.checkpoint()
      this.store = store
      this.data = migrated
      const backup = uniqueBackupPath(this.legacyJsonPath, 'migrated') + '.bak'
      fs.renameSync(this.legacyJsonPath, backup)
      logger.info(`[db] 已将旧版 JSON 迁移到 SQLite，原文件备份为 ${backup}`)
    } catch (error) {
      logger.error('[db] 迁移旧版 JSON 到 SQLite 失败，保持内存模式运行:', error)
      this.store?.close()
      this.store = null
      this.data = migrated
      this.loadedFromCorrupt = true
    }
  }

  private backupCorruptSqlite(): void {
    this.backupCorruptFile(this.dataPath)
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = `${this.dataPath}${suffix}`
      if (fs.existsSync(sidecar)) {
        try {
          fs.renameSync(sidecar, uniqueBackupPath(sidecar, 'corrupt'))
        } catch {
          /* ignore */
        }
      }
    }
  }

  /** 把损坏的数据文件改名留档，绝不覆盖 */
  private backupCorruptFile(filePath: string): void {
    try {
      if (!fs.existsSync(filePath)) return
      const backup = uniqueBackupPath(filePath, 'corrupt')
      fs.renameSync(filePath, backup)
      this.recoveryWarning = `检测到数据文件损坏，已备份至 ${path.basename(backup)} 并以空库启动`
      logger.warn(`[db] 已把损坏的数据文件备份为 ${backup}`)
    } catch (error) {
      this.recoveryWarning = '检测到数据文件损坏且备份失败，请手动检查数据目录'
      logger.error('[db] 备份损坏文件失败:', error)
    }
  }

  /** 首次运行预置两个知识库 */
  private seedDefaultsIfNeeded(): void {
    if (this.data.knowledgeBases.length > 0) return
    const defaults = [
      this.makeKB('UI/UX 经历', '你的 UI/UX 项目、方法论、作品集故事'),
      this.makeKB('其他经历', '其他岗位、项目或通用面试素材')
    ]
    this.data.knowledgeBases = defaults
    if (this.loadedFromCorrupt) return
    this.persistWith((store) => {
      store.runTransaction(() => {
        for (const kb of defaults) store.upsertKB(kb)
      })
    })
  }

  /** 确保 SQLite 连接可用；从损坏恢复态首次由用户主动修改时全量补写当前内存数据 */
  private ensureWritableStore(internal = false): SqliteStore | null {
    if (this.closed) return null
    if (internal && this.loadedFromCorrupt) return null
    if (this.loadedFromCorrupt) {
      this.loadedFromCorrupt = false
      const store = new SqliteStore(this.dataPath)
      store.replaceAll(this.data)
      this.store = store
      return store
    }
    if (!this.store) {
      this.store = new SqliteStore(this.dataPath)
    }
    return this.store
  }

  private persistWith(fn: (store: SqliteStore) => void, internal = false): void {
    try {
      const store = this.ensureWritableStore(internal)
      if (!store) return
      fn(store)
      this.dirty = true
    } catch (error) {
      logger.error('[db] SQLite 写入失败:', error)
    }
  }

  /* ------------------------------ 持久化接口（保持兼容） ------------------------------ */

  /** 异步刷新 WAL checkpoint（SQLite 行级写入已即时持久，此方法保持调用兼容） */
  async flushAsync(): Promise<void> {
    this.flush()
  }

  /** 同步执行 WAL checkpoint（退出前、切换数据目录前调用） */
  flush(): void {
    if (this.closed || !this.store) return
    if (!this.dirty) return
    try {
      this.store.checkpoint()
      this.dirty = false
    } catch (error) {
      logger.error('[db] SQLite checkpoint 失败:', error)
    }
  }

  /** 关闭 SQLite 句柄（切换目录或测试清理临时目录前调用，释放 Windows 文件锁） */
  close(): void {
    if (this.closed) return
    this.flush()
    this.closed = true
    this.store?.close()
    this.store = null
  }

  /* ------------------------------ 知识库 ------------------------------ */

  private makeKB(name: string, desc: string): KnowledgeBase {
    const now = Date.now()
    return { id: randomUUID(), name, desc, createdAt: now, updatedAt: now, entries: [] }
  }

  listKnowledgeBases(): KnowledgeBase[] {
    return this.data.knowledgeBases
  }

  createKnowledgeBase(name: string, desc: string): KnowledgeBase {
    const kb = this.makeKB(name, desc)
    this.data.knowledgeBases.push(kb)
    this.persistWith((store) => store.upsertKB(kb))
    return kb
  }

  updateKnowledgeBase(
    id: string,
    patch: Partial<Pick<KnowledgeBase, 'name' | 'desc'>>
  ): KnowledgeBase | null {
    const kb = this.data.knowledgeBases.find((item) => item.id === id)
    if (!kb) return null
    if (patch.name !== undefined) kb.name = patch.name
    if (patch.desc !== undefined) kb.desc = patch.desc
    kb.updatedAt = Date.now()
    this.persistWith((store) => store.upsertKB(kb))
    return kb
  }

  /** 删除知识库，级联删除其下所有条目 */
  deleteKnowledgeBase(id: string): boolean {
    const index = this.data.knowledgeBases.findIndex((item) => item.id === id)
    if (index === -1) return false
    this.data.knowledgeBases.splice(index, 1)
    this.persistWith((store) => store.deleteKB(id))
    return true
  }

  /* ------------------------------ 知识条目 ------------------------------ */

  /** 追加一条候选人自述（最多保留 200 条，单条截断 500 字） */
  appendCandidateTranscript(sessionId: string, text: string): void {
    const session = this.data.sessions.find((item) => item.id === sessionId)
    if (!session) return
    const trimmed = String(text ?? '').trim().slice(0, 500)
    if (!trimmed) return
    const list = session.candidateTranscripts ?? []
    list.push({ text: trimmed, speaker: 'candidate', at: Date.now() })
    session.candidateTranscripts = list.slice(-200)
    session.updatedAt = Date.now()
    this.persistWith((store) => store.upsertSession(session))
  }

  addEntry(
    kbId: string,
    input: { title: string; content: string; source?: string }
  ): KnowledgeEntry | null {
    const kb = this.data.knowledgeBases.find((item) => item.id === kbId)
    if (!kb) return null
    const now = Date.now()
    const entry: KnowledgeEntry = {
      id: randomUUID(),
      title: input.title,
      content: input.content,
      source: input.source ?? 'manual',
      createdAt: now,
      updatedAt: now,
      isEnabled: true
    }
    kb.entries.push(entry)
    kb.updatedAt = now
    this.persistWith((store) => {
      store.runTransaction(() => {
        store.upsertKB(kb)
        store.upsertEntry(kb.id, entry)
      })
    })
    return entry
  }

  updateEntry(
    kbId: string,
    entryId: string,
    patch: Partial<Pick<KnowledgeEntry, 'title' | 'content' | 'aliases' | 'isEnabled' | 'verbatim'>>
  ): KnowledgeEntry | null {
    const kb = this.data.knowledgeBases.find((item) => item.id === kbId)
    const entry = kb?.entries.find((item) => item.id === entryId)
    if (!entry || !kb) return null
    if (patch.title !== undefined) entry.title = patch.title
    if (patch.content !== undefined) entry.content = patch.content
    if (patch.aliases !== undefined) entry.aliases = normalizeAliases(patch.aliases)
    if (patch.isEnabled !== undefined) entry.isEnabled = patch.isEnabled
    if (patch.verbatim !== undefined) entry.verbatim = patch.verbatim
    entry.updatedAt = Date.now()
    kb.updatedAt = entry.updatedAt
    this.persistWith((store) => {
      store.runTransaction(() => {
        store.upsertKB(kb)
        store.upsertEntry(kb.id, entry)
      })
    })
    return entry
  }

  deleteEntry(kbId: string, entryId: string): boolean {
    const kb = this.data.knowledgeBases.find((item) => item.id === kbId)
    if (!kb) return false
    const index = kb.entries.findIndex((item) => item.id === entryId)
    if (index === -1) return false
    kb.entries.splice(index, 1)
    kb.updatedAt = Date.now()
    this.persistWith((store) => {
      store.runTransaction(() => {
        store.upsertKB(kb)
        store.deleteEntry(entryId)
      })
    })
    return true
  }

  /* ------------------------------ 面试会话 ------------------------------ */

  listSessions(): InterviewSession[] {
    return this.data.sessions
  }

  createSession(input: {
    title: string
    role?: string
    context?: string
    activeKBIds?: string[]
    kind?: InterviewSessionKind
  }): InterviewSession {
    const now = Date.now()
    const session: InterviewSession = {
      id: randomUUID(),
      title: input.title,
      role: input.role ?? '',
      context: input.context ?? '',
      activeKBIds: input.activeKBIds ?? [],
      kind: input.kind ?? 'formal',
      overallScore: 0,
      summaryFeedback: '',
      strengthsText: '',
      improvementsText: '',
      startedAt: now,
      endedAt: null,
      updatedAt: now,
      turns: []
    }
    this.data.sessions.push(session)
    this.persistWith((store) => store.upsertSession(session))
    return session
  }

  updateSession(id: string, patch: Partial<InterviewSession>): InterviewSession | null {
    const session = this.data.sessions.find((item) => item.id === id)
    if (!session) return null
    Object.assign(session, patch, { id: session.id, updatedAt: Date.now() })
    this.persistWith((store) => store.upsertSession(session))
    return session
  }

  /** 删除会话，级联删除所有对话轮次 */
  deleteSession(id: string): boolean {
    const index = this.data.sessions.findIndex((item) => item.id === id)
    if (index === -1) return false
    this.data.sessions.splice(index, 1)
    this.persistWith((store) => store.deleteSession(id))
    return true
  }

  /* ------------------------------ 对话轮次 ------------------------------ */

  addTurn(
    sessionId: string,
    input: {
      question: string
      answer: string
      speakerLabel?: SpeakerLabel
      screenshotData?: string | null
      category?: string
    }
  ): ConversationTurn | null {
    const session = this.data.sessions.find((item) => item.id === sessionId)
    if (!session) return null
    const turn: ConversationTurn = {
      id: randomUUID(),
      question: input.question,
      answer: input.answer,
      category: input.category ?? '',
      feedback: '',
      suggestedAnswer: '',
      score: 0,
      dimensions: null,
      speakerLabel: input.speakerLabel ?? 'unknown',
      screenshotData: input.screenshotData ?? null,
      truthSource: 'ai_assumed',
      createdAt: Date.now()
    }
    session.turns.push(turn)
    session.updatedAt = turn.createdAt
    this.persistWith((store) => {
      store.runTransaction(() => {
        store.upsertSession(session)
        store.upsertTurn(session.id, turn)
      })
    })
    return turn
  }

  updateTurn(
    sessionId: string,
    turnId: string,
    patch: Partial<ConversationTurn>
  ): ConversationTurn | null {
    const session = this.data.sessions.find((item) => item.id === sessionId)
    const turn = session?.turns.find((item) => item.id === turnId)
    if (!turn || !session) return null
    Object.assign(turn, patch, { id: turn.id })
    session.updatedAt = Date.now()
    this.persistWith((store) => {
      store.runTransaction(() => {
        store.upsertSession(session)
        store.upsertTurn(session.id, turn)
      })
    })
    return turn
  }

  /** 更新某轮次的截图引用 */
  setTurnScreenshot(sessionId: string, turnId: string, value: string | null): boolean {
    const session = this.data.sessions.find((item) => item.id === sessionId)
    if (!session) return false
    const turn = session.turns.find((item) => item.id === turnId)
    if (!turn) return false
    turn.screenshotData = value
    session.updatedAt = Date.now()
    this.persistWith((store) => {
      store.runTransaction(() => {
        store.upsertSession(session)
        store.upsertTurn(session.id, turn)
      })
    })
    return true
  }

  deleteTurn(sessionId: string, turnId: string): boolean {
    const session = this.data.sessions.find((item) => item.id === sessionId)
    if (!session) return false
    const index = session.turns.findIndex((item) => item.id === turnId)
    if (index === -1) return false
    session.turns.splice(index, 1)
    session.updatedAt = Date.now()
    this.persistWith((store) => {
      store.runTransaction(() => {
        store.upsertSession(session)
        store.deleteTurn(turnId)
      })
    })
    return true
  }

  /* ------------------------------ 维护 ------------------------------ */

  /** 启动时收尾历史遗留的未结束会话 */
  endStaleSessions(): number {
    const now = Date.now()
    const changed: InterviewSession[] = []
    for (const session of this.data.sessions) {
      if (session.endedAt) continue
      session.endedAt = session.updatedAt || session.startedAt || now
      session.updatedAt = now
      changed.push(session)
    }
    if (changed.length > 0) {
      this.persistWith((store) => {
        store.runTransaction(() => {
          for (const session of changed) store.upsertSession(session)
        })
      })
    }
    return changed.length
  }

  /** 清空全部数据：删除历史与知识库，保留设置与 API Key，并重新种入默认知识库 */
  clearAll(): void {
    this.loadedFromCorrupt = false
    this.data = { knowledgeBases: [], sessions: [] }
    this.data.knowledgeBases = [
      this.makeKB('UI/UX 经历', '你的 UI/UX 项目、方法论、作品集故事'),
      this.makeKB('其他经历', '其他岗位、项目或通用面试素材')
    ]
    this.persistWith((store) => store.replaceAll(this.data))
    this.flush()
  }

  /** 切换数据目录或导出时深拷贝当前数据 */
  exportRaw(): DatabaseShape {
    return structuredClone(this.data)
  }

  importRaw(raw: DatabaseShape): void {
    this.loadedFromCorrupt = false
    this.data = {
      knowledgeBases: raw.knowledgeBases ?? [],
      sessions: raw.sessions ?? []
    }
    this.persistWith((store) => store.replaceAll(this.data))
    this.flush()
  }

  get path(): string {
    return this.dataPath
  }
}
