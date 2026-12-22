import { logger } from '../logger'
import { randomUUID } from 'crypto'
import fs from 'fs'
import path from 'path'
import { normalizeAliases } from '../../shared/kbMatch'
import { writeFileAtomicSync } from './atomicWrite'
import type {
  ConversationTurn,
  InterviewSession,
  InterviewSessionKind,
  KnowledgeBase,
  KnowledgeEntry,
  SpeakerLabel
} from '../../shared/types'

interface DatabaseShape {
  knowledgeBases: KnowledgeBase[]
  sessions: InterviewSession[]
}

/**
 * 数据层。
 *
 * 原 Mac 版使用 SwiftData；Windows 版使用零原生依赖的 JSON 存储，
 * 原因是 `better-sqlite3` 在 Windows 上需要针对 Electron ABI 重编译，
 * 依赖 Visual Studio Build Tools，会让「装完就能跑」这件事变得不可靠。
 *
 * 表结构、字段名、级联删除语义都严格对齐原 `Models.swift`，
 * 因此后续若需要换成 SQLite，只需替换本文件的实现。
 */
export class Database {
  private dataDir: string
  private dataPath: string
  private data: DatabaseShape = { knowledgeBases: [], sessions: [] }
  private saveTimer: NodeJS.Timeout | null = null
  private dirty = false
  private writeInFlight = false
  private writeVersion = 0
  private committedVersion = 0
  /** 每次同步 flush 自增，用于废止仍在途中的旧版本 flushAsync */
  private syncFlushEpoch = 0
  private asyncFailCount = 0
  /** 本次启动是从「损坏的数据文件」恢复的：此时禁止任何自动落盘 */
  private loadedFromCorrupt = false
  private recoveryWarning: string | null = null

  constructor(dataDir: string) {
    this.dataDir = dataDir
    this.dataPath = path.join(dataDir, 'interview-assistant.json')
    this.load()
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

  /* ------------------------------ 持久化 ------------------------------ */

  private load(): void {
    try {
      if (fs.existsSync(this.dataPath)) {
        const raw = fs.readFileSync(this.dataPath, 'utf-8')
        const parsed = JSON.parse(raw) as Partial<DatabaseShape>
        this.data = {
          knowledgeBases: parsed.knowledgeBases ?? [],
          sessions: parsed.sessions ?? []
        }
      }
    } catch (error) {
      /**
       * 解析失败绝不能「静默清空 + 继续跑」。
       *
       * 以前的写法是：catch 里把 data 置空，接着 `seedDefaultsIfNeeded()`
       * 发现知识库为空、填入 2 个预置项、调 `markDirty()`，**400ms 后就把
       * 空数据写回原文件** —— 一次 JSON 损坏（磁盘满、杀软锁文件、断电、
       * 用户手改）等于全部面试历史 + 全部知识库永久消失，而界面上没有任何提示。
       *
       * 现在：先把坏文件改名留档，再以空库启动，并且**禁止**本次启动的
       * 任何自动落盘（见 markDirty 的 internal 参数），直到用户真的改了数据。
       */
      logger.error('[db] 读取数据文件失败，将以空数据启动:', error)
      this.backupCorruptFile()
      this.data = { knowledgeBases: [], sessions: [] }
      this.loadedFromCorrupt = true
    }
    this.seedDefaultsIfNeeded()
  }

  /** 把损坏的数据文件改名留档，绝不覆盖 */
  private backupCorruptFile(): void {
    try {
      if (!fs.existsSync(this.dataPath)) return
      const backup = `${this.dataPath}.corrupt-${Date.now()}`
      fs.renameSync(this.dataPath, backup)
      this.recoveryWarning = `检测到数据文件损坏，已备份至 ${path.basename(backup)} 并以空库启动`
      logger.warn(`[db] 已把损坏的数据文件备份为 ${backup}`)
    } catch (error) {
      this.recoveryWarning = '检测到数据文件损坏且备份失败，请手动检查数据目录'
      logger.error('[db] 备份损坏文件失败:', error)
    }
  }

  /** 若本次启动发生过损坏恢复，返回可读告警文案供界面提示 */
  getRecoveryWarning(): string | null {
    return this.recoveryWarning
  }

  /** 对应 Swift `ModelContext.seedDefaultsIfNeeded()`：首次运行预置两个知识库 */
  private seedDefaultsIfNeeded(): void {
    if (this.data.knowledgeBases.length > 0) return
    this.data.knowledgeBases = [
      this.makeKB('UI/UX 经历', '你的 UI/UX 项目、方法论、作品集故事'),
      this.makeKB('其他经历', '其他岗位、项目或通用面试素材')
    ]
    // internal=true：这是「预置数据」，不是用户改动。数据文件刚损坏时不能靠它落盘。
    this.markDirty(true)
  }

  /** 防抖异步落盘，避免高频写入（流式回答、逐条转写）阻塞主进程事件循环 */
  private markDirty(internal = false): void {
    /**
     * 数据文件损坏后的恢复态：只允许「用户真的改了数据」触发落盘。
     * 否则 seed 这一行会在 400ms 后把空数据写回去，把证据一起抹掉。
     */
    if (internal && this.loadedFromCorrupt) return
    this.loadedFromCorrupt = false
    this.dirty = true
    this.writeVersion += 1
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      void this.flushAsync()
    }, 400)
  }

  /** Windows 杀软/索引器瞬时占用目标文件时对 rename 做短暂退避重试 */
  private async renameAsyncWithRetry(tmp: string, target: string): Promise<void> {
    const delays = [15, 40, 100]
    for (let attempt = 0; attempt <= delays.length; attempt += 1) {
      try {
        await fs.promises.rename(tmp, target)
        return
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code
        if ((code === 'EPERM' || code === 'EBUSY') && attempt < delays.length) {
          await new Promise((resolve) => setTimeout(resolve, delays[attempt]))
          continue
        }
        throw error
      }
    }
  }

  /** 串行化异步落盘：不阻塞主线程，且写盘期间若有新改动会自动续写；若期间触发同步 flush 则放弃覆盖 */
  async flushAsync(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    if (!this.dirty || this.writeInFlight) return
    this.writeInFlight = true
    const version = this.writeVersion
    const epoch = this.syncFlushEpoch
    const tmp = `${this.dataPath}.${process.pid}.${version}.tmp`
    try {
      await fs.promises.mkdir(path.dirname(this.dataPath), { recursive: true })
      const payload = JSON.stringify(this.data)
      await fs.promises.writeFile(tmp, payload, 'utf-8')
      // 若写入期间发生了同步 flush 或已有更新版本落盘，直接丢弃本次旧快照避免回写覆盖
      if (epoch !== this.syncFlushEpoch || version < this.committedVersion) {
        try {
          await fs.promises.rm(tmp, { force: true })
        } catch {
          /* ignore tmp cleanup */
        }
        return
      }
      await this.renameAsyncWithRetry(tmp, this.dataPath)
      if (version > this.committedVersion) {
        this.committedVersion = version
      }
      this.asyncFailCount = 0
      if (this.writeVersion === this.committedVersion) {
        this.dirty = false
      }
    } catch (error) {
      this.asyncFailCount += 1
      logger.error('[db] 异步写入数据文件失败:', error)
      try {
        await fs.promises.rm(tmp, { force: true })
      } catch {
        /* ignore tmp cleanup */
      }
    } finally {
      this.writeInFlight = false
      if (this.dirty && !this.saveTimer) {
        const retryMs = this.asyncFailCount >= 3 ? 2000 : 100
        this.saveTimer = setTimeout(() => {
          this.saveTimer = null
          void this.flushAsync()
        }, retryMs)
      }
    }
  }

  /** 立即同步写盘（退出前、切换数据目录前调用） */
  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    // 废止任何仍在途中的旧版本 flushAsync
    this.syncFlushEpoch += 1
    if (!this.dirty && this.writeVersion === this.committedVersion) return
    const version = this.writeVersion
    try {
      writeFileAtomicSync(this.dataPath, JSON.stringify(this.data))
      if (version > this.committedVersion) {
        this.committedVersion = version
      }
      this.asyncFailCount = 0
      if (this.writeVersion === this.committedVersion) {
        this.dirty = false
      }
    } catch (error) {
      logger.error('[db] 写入数据文件失败:', error)
    }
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
    this.markDirty()
    return kb
  }

  updateKnowledgeBase(id: string, patch: Partial<Pick<KnowledgeBase, 'name' | 'desc'>>): KnowledgeBase | null {
    const kb = this.data.knowledgeBases.find((item) => item.id === id)
    if (!kb) return null
    if (patch.name !== undefined) kb.name = patch.name
    if (patch.desc !== undefined) kb.desc = patch.desc
    kb.updatedAt = Date.now()
    this.markDirty()
    return kb
  }

  /** 删除知识库，级联删除其下所有条目（对应 `deleteRule: .cascade`） */
  deleteKnowledgeBase(id: string): boolean {
    const index = this.data.knowledgeBases.findIndex((item) => item.id === id)
    if (index === -1) return false
    this.data.knowledgeBases.splice(index, 1)
    this.markDirty()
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
    this.markDirty()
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
    this.markDirty()
    return entry
  }

  updateEntry(
    kbId: string,
    entryId: string,
    patch: Partial<Pick<KnowledgeEntry, 'title' | 'content' | 'aliases' | 'isEnabled' | 'verbatim'>>
  ): KnowledgeEntry | null {
    const kb = this.data.knowledgeBases.find((item) => item.id === kbId)
    const entry = kb?.entries.find((item) => item.id === entryId)
    if (!entry) return null
    if (patch.title !== undefined) entry.title = patch.title
    if (patch.content !== undefined) entry.content = patch.content
    // 别名单独洗一遍：渲染进程传什么都不能全信，空串别名会命中一切
    if (patch.aliases !== undefined) entry.aliases = normalizeAliases(patch.aliases)
    if (patch.isEnabled !== undefined) entry.isEnabled = patch.isEnabled
    if (patch.verbatim !== undefined) entry.verbatim = patch.verbatim
    entry.updatedAt = Date.now()
    if (kb) kb.updatedAt = entry.updatedAt
    this.markDirty()
    return entry
  }

  deleteEntry(kbId: string, entryId: string): boolean {
    const kb = this.data.knowledgeBases.find((item) => item.id === kbId)
    if (!kb) return false
    const index = kb.entries.findIndex((item) => item.id === entryId)
    if (index === -1) return false
    kb.entries.splice(index, 1)
    kb.updatedAt = Date.now()
    this.markDirty()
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
    this.markDirty()
    return session
  }

  updateSession(id: string, patch: Partial<InterviewSession>): InterviewSession | null {
    const session = this.data.sessions.find((item) => item.id === id)
    if (!session) return null
    Object.assign(session, patch, { id: session.id, updatedAt: Date.now() })
    this.markDirty()
    return session
  }

  /** 删除会话，级联删除所有对话轮次 */
  deleteSession(id: string): boolean {
    const index = this.data.sessions.findIndex((item) => item.id === id)
    if (index === -1) return false
    this.data.sessions.splice(index, 1)
    this.markDirty()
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
      /** 模拟面试出题时带的分类标签 */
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
      /**
       * 默认「照念 AI 建议稿」。
       *
       * 只有两条路径会改写它：ASR 回声判定确认候选人自己说了别的
       * （`mic_captured`），以及 Alt+E 手动纠偏（`manual_override`）。
       * 显式写上而不是留给 undefined，是为了让导出/复盘能直接读到事实源。
       */
      truthSource: 'ai_assumed',
      createdAt: Date.now()
    }
    session.turns.push(turn)
    session.updatedAt = turn.createdAt
    this.markDirty()
    return turn
  }

  updateTurn(sessionId: string, turnId: string, patch: Partial<ConversationTurn>): ConversationTurn | null {
    const session = this.data.sessions.find((item) => item.id === sessionId)
    const turn = session?.turns.find((item) => item.id === turnId)
    if (!turn) return null
    Object.assign(turn, patch, { id: turn.id })
    if (session) session.updatedAt = Date.now()
    this.markDirty()
    return turn
  }

  /** 更新某轮次的截图引用（截图外置后 JSON 里存的是相对路径） */
  setTurnScreenshot(sessionId: string, turnId: string, value: string | null): boolean {
    const session = this.data.sessions.find((item) => item.id === sessionId)
    if (!session) return false
    const turn = session.turns.find((item) => item.id === turnId)
    if (!turn) return false
    turn.screenshotData = value
    session.updatedAt = Date.now()
    this.markDirty()
    return true
  }

  deleteTurn(sessionId: string, turnId: string): boolean {
    const session = this.data.sessions.find((item) => item.id === sessionId)
    if (!session) return false
    const index = session.turns.findIndex((item) => item.id === turnId)
    if (index === -1) return false
    session.turns.splice(index, 1)
    session.updatedAt = Date.now()
    this.markDirty()
    return true
  }

  /* ------------------------------ 维护 ------------------------------ */

  /**
   * 收尾「历史遗留的未结束会话」，返回处理条数。
   *
   * 应用崩溃、被任务管理器结束、或用户点「重启应用」时，会话往往来不及写 `endedAt`。
   * 进程都没了，它当然不可能还在进行中 —— 但界面是**从 sessions 派生当前会话**的
   * （见 `shared/sessions.ts` 的 `selectActiveSession`），于是这些幽灵会话会让
   * 「面试准备」页一直显示「结束面试」而不是「开始面试」，
   * 用户点一次只关掉最新那条，更旧的还在，得连点好几次才能恢复。
   *
   * 因此启动时统一收尾。`endedAt` 记为**最后一次活动时间**（`updatedAt`）而不是「现在」，
   * 这样历史记录里显示的时间仍然真实。
   */
  endStaleSessions(): number {
    const now = Date.now()
    let count = 0
    for (const session of this.data.sessions) {
      if (session.endedAt) continue
      session.endedAt = session.updatedAt || session.startedAt || now
      session.updatedAt = now
      count += 1
    }
    if (count > 0) this.markDirty()
    return count
  }

  /** 对应原版「清空全部数据」：删除历史与知识库，但保留设置与 API Key */
  clearAll(): void {
    this.data = { knowledgeBases: [], sessions: [] }
    this.seedDefaultsIfNeeded()
    this.dirty = true
    this.flush()
  }

  /** 切换数据目录时，把当前数据整份导出用于迁移 */
  exportRaw(): DatabaseShape {
    return JSON.parse(JSON.stringify(this.data)) as DatabaseShape
  }

  importRaw(raw: DatabaseShape): void {
    this.data = {
      knowledgeBases: raw.knowledgeBases ?? [],
      sessions: raw.sessions ?? []
    }
    this.dirty = true
    this.flush()
  }

  get path(): string {
    return this.dataPath
  }
}
