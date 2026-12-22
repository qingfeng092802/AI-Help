import { DatabaseSync, type StatementSync } from 'node:sqlite'
import fs from 'fs'
import path from 'path'
import type {
  ConversationTurn,
  InterviewSession,
  InterviewSessionKind,
  KnowledgeBase,
  KnowledgeEntry,
  SpeakerLabel
} from '../../shared/types'

export interface DatabaseShape {
  knowledgeBases: KnowledgeBase[]
  sessions: InterviewSession[]
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS knowledge_bases (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  desc TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS knowledge_entries (
  id TEXT PRIMARY KEY,
  kb_id TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  source TEXT NOT NULL,
  aliases_json TEXT,
  is_enabled INTEGER NOT NULL,
  verbatim INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (kb_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_entries_kb_id ON knowledge_entries(kb_id);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  role TEXT NOT NULL,
  context TEXT NOT NULL,
  active_kb_ids_json TEXT NOT NULL,
  kind TEXT NOT NULL,
  overall_score REAL NOT NULL,
  summary_feedback TEXT NOT NULL,
  strengths_text TEXT NOT NULL,
  improvements_text TEXT NOT NULL,
  candidate_transcripts_json TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS turns (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  category TEXT NOT NULL,
  feedback TEXT NOT NULL,
  suggested_answer TEXT NOT NULL,
  score REAL NOT NULL,
  dimensions_json TEXT,
  speaker_label TEXT NOT NULL,
  screenshot_data TEXT,
  kb_matched INTEGER,
  kb_imported INTEGER,
  cue_points_json TEXT,
  shadow_correction_json TEXT,
  superseded_answers_json TEXT,
  actual_spoken_answer TEXT,
  truth_source TEXT,
  is_truncated INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_turns_session_id ON turns(session_id);
`

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (raw === null || raw === undefined) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function loadDatabaseShape(conn: DatabaseSync): DatabaseShape {
  const kbRows = conn
    .prepare('SELECT id, name, desc, created_at, updated_at FROM knowledge_bases ORDER BY rowid ASC')
    .all() as Array<{
    id: string
    name: string
    desc: string
    created_at: number
    updated_at: number
  }>
  const entryRows = conn
    .prepare(
      'SELECT id, kb_id, title, content, source, aliases_json, is_enabled, verbatim, created_at, updated_at ' +
        'FROM knowledge_entries ORDER BY rowid ASC'
    )
    .all() as Array<{
    id: string
    kb_id: string
    title: string
    content: string
    source: string
    aliases_json: string | null
    is_enabled: number
    verbatim: number | null
    created_at: number
    updated_at: number
  }>
  const sessionRows = conn
    .prepare(
      'SELECT id, title, role, context, active_kb_ids_json, kind, overall_score, ' +
        'summary_feedback, strengths_text, improvements_text, candidate_transcripts_json, ' +
        'started_at, ended_at, updated_at FROM sessions ORDER BY rowid ASC'
    )
    .all() as Array<{
    id: string
    title: string
    role: string
    context: string
    active_kb_ids_json: string
    kind: string
    overall_score: number
    summary_feedback: string
    strengths_text: string
    improvements_text: string
    candidate_transcripts_json: string | null
    started_at: number
    ended_at: number | null
    updated_at: number
  }>
  const turnRows = conn
    .prepare(
      'SELECT id, session_id, question, answer, category, feedback, suggested_answer, score, ' +
        'dimensions_json, speaker_label, screenshot_data, kb_matched, kb_imported, ' +
        'cue_points_json, shadow_correction_json, superseded_answers_json, ' +
        'actual_spoken_answer, truth_source, is_truncated, created_at ' +
        'FROM turns ORDER BY rowid ASC'
    )
    .all() as Array<{
    id: string
    session_id: string
    question: string
    answer: string
    category: string
    feedback: string
    suggested_answer: string
    score: number
    dimensions_json: string | null
    speaker_label: string
    screenshot_data: string | null
    kb_matched: number | null
    kb_imported: number | null
    cue_points_json: string | null
    shadow_correction_json: string | null
    superseded_answers_json: string | null
    actual_spoken_answer: string | null
    truth_source: string | null
    is_truncated: number | null
    created_at: number
  }>

  const kbMap = new Map<string, KnowledgeBase>()
  const knowledgeBases: KnowledgeBase[] = kbRows.map((row) => {
    const kb: KnowledgeBase = {
      id: row.id,
      name: row.name,
      desc: row.desc,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      entries: []
    }
    kbMap.set(kb.id, kb)
    return kb
  })
  for (const row of entryRows) {
    const kb = kbMap.get(row.kb_id)
    if (!kb) continue
    const entry: KnowledgeEntry = {
      id: row.id,
      title: row.title,
      content: row.content,
      source: row.source,
      isEnabled: row.is_enabled === 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
    if (row.aliases_json !== null) entry.aliases = safeJsonParse<string[]>(row.aliases_json, [])
    if (row.verbatim !== null) entry.verbatim = row.verbatim === 1
    kb.entries.push(entry)
  }

  const sessionMap = new Map<string, InterviewSession>()
  const sessions: InterviewSession[] = sessionRows.map((row) => {
    const session: InterviewSession = {
      id: row.id,
      title: row.title,
      role: row.role,
      context: row.context,
      activeKBIds: safeJsonParse<string[]>(row.active_kb_ids_json, []),
      kind: (row.kind === 'mock' ? 'mock' : 'formal') as InterviewSessionKind,
      overallScore: row.overall_score,
      summaryFeedback: row.summary_feedback,
      strengthsText: row.strengths_text,
      improvementsText: row.improvements_text,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      updatedAt: row.updated_at,
      turns: []
    }
    if (row.candidate_transcripts_json !== null) {
      session.candidateTranscripts = safeJsonParse(row.candidate_transcripts_json, [])
    }
    sessionMap.set(session.id, session)
    return session
  })
  for (const row of turnRows) {
    const session = sessionMap.get(row.session_id)
    if (!session) continue
    const turn: ConversationTurn = {
      id: row.id,
      question: row.question,
      answer: row.answer,
      category: row.category,
      feedback: row.feedback,
      suggestedAnswer: row.suggested_answer,
      score: row.score,
      dimensions: safeJsonParse(row.dimensions_json, null),
      speakerLabel: (row.speaker_label || 'unknown') as SpeakerLabel,
      screenshotData: row.screenshot_data,
      createdAt: row.created_at
    }
    if (row.kb_matched !== null) turn.kbMatched = row.kb_matched === 1
    if (row.kb_imported !== null) turn.kbImported = row.kb_imported === 1
    if (row.cue_points_json !== null) turn.cuePoints = safeJsonParse(row.cue_points_json, null)
    if (row.shadow_correction_json !== null) {
      turn.shadowCorrection = safeJsonParse(row.shadow_correction_json, null)
    }
    if (row.superseded_answers_json !== null) {
      turn.supersededAnswers = safeJsonParse(row.superseded_answers_json, [])
    }
    if (row.actual_spoken_answer !== null) turn.actualSpokenAnswer = row.actual_spoken_answer
    if (row.truth_source !== null) {
      turn.truthSource = row.truth_source as ConversationTurn['truthSource']
    }
    if (row.is_truncated !== null) turn.isTruncated = row.is_truncated === 1
    session.turns.push(turn)
  }

  return { knowledgeBases, sessions }
}

/**
 * 基于 Node 24 内置 `node:sqlite` 的零原生编译 SQLite 存储实现（WAL + 行级 O(1) 写入）。
 */
export class SqliteStore {
  private conn: DatabaseSync
  private stmts = new Map<string, StatementSync>()

  constructor(readonly filePath: string) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    this.conn = new DatabaseSync(filePath, {
      timeout: 5000,
      enableForeignKeyConstraints: true
    })
    try {
      this.conn.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;')
      this.conn.exec(SCHEMA_SQL)
    } catch (error) {
      try {
        this.conn.close()
      } catch {
        /* ignore */
      }
      throw error
    }
  }

  private stmt(key: string, sql: string): StatementSync {
    let cached = this.stmts.get(key)
    if (!cached) {
      cached = this.conn.prepare(sql)
      this.stmts.set(key, cached)
    }
    return cached
  }

  verifyIntegrity(): boolean {
    try {
      const row = this.conn.prepare('PRAGMA quick_check').get() as
        | { quick_check?: string }
        | undefined
      return row?.quick_check === 'ok'
    } catch {
      return false
    }
  }

  loadAll(): DatabaseShape {
    return loadDatabaseShape(this.conn)
  }

  runTransaction(fn: () => void): void {
    this.conn.exec('BEGIN IMMEDIATE')
    try {
      fn()
      this.conn.exec('COMMIT')
    } catch (error) {
      try {
        this.conn.exec('ROLLBACK')
      } catch {
        /* ignore rollback error */
      }
      throw error
    }
  }

  upsertKB(kb: KnowledgeBase): void {
    this.stmt(
      'upsertKB',
      'INSERT INTO knowledge_bases (id, name, desc, created_at, updated_at) ' +
        'VALUES (?, ?, ?, ?, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET name=excluded.name, desc=excluded.desc, ' +
        'created_at=excluded.created_at, updated_at=excluded.updated_at'
    ).run(kb.id, kb.name, kb.desc, kb.createdAt, kb.updatedAt)
  }

  deleteKB(id: string): void {
    this.stmt('deleteKB', 'DELETE FROM knowledge_bases WHERE id = ?').run(id)
  }

  upsertEntry(kbId: string, entry: KnowledgeEntry): void {
    this.stmt(
      'upsertEntry',
      'INSERT INTO knowledge_entries ' +
        '(id, kb_id, title, content, source, aliases_json, is_enabled, verbatim, created_at, updated_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET kb_id=excluded.kb_id, title=excluded.title, ' +
        'content=excluded.content, source=excluded.source, aliases_json=excluded.aliases_json, ' +
        'is_enabled=excluded.is_enabled, verbatim=excluded.verbatim, ' +
        'created_at=excluded.created_at, updated_at=excluded.updated_at'
    ).run(
      entry.id,
      kbId,
      entry.title,
      entry.content,
      entry.source ?? 'manual',
      entry.aliases !== undefined ? JSON.stringify(entry.aliases) : null,
      entry.isEnabled ? 1 : 0,
      entry.verbatim !== undefined ? (entry.verbatim ? 1 : 0) : null,
      entry.createdAt,
      entry.updatedAt
    )
  }

  deleteEntry(entryId: string): void {
    this.stmt('deleteEntry', 'DELETE FROM knowledge_entries WHERE id = ?').run(entryId)
  }

  upsertSession(session: InterviewSession): void {
    this.stmt(
      'upsertSession',
      'INSERT INTO sessions ' +
        '(id, title, role, context, active_kb_ids_json, kind, overall_score, ' +
        'summary_feedback, strengths_text, improvements_text, candidate_transcripts_json, ' +
        'started_at, ended_at, updated_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET title=excluded.title, role=excluded.role, ' +
        'context=excluded.context, active_kb_ids_json=excluded.active_kb_ids_json, ' +
        'kind=excluded.kind, overall_score=excluded.overall_score, ' +
        'summary_feedback=excluded.summary_feedback, strengths_text=excluded.strengths_text, ' +
        'improvements_text=excluded.improvements_text, ' +
        'candidate_transcripts_json=excluded.candidate_transcripts_json, ' +
        'started_at=excluded.started_at, ended_at=excluded.ended_at, updated_at=excluded.updated_at'
    ).run(
      session.id,
      session.title ?? '',
      session.role ?? '',
      session.context ?? '',
      JSON.stringify(session.activeKBIds ?? []),
      session.kind ?? 'formal',
      session.overallScore ?? 0,
      session.summaryFeedback ?? '',
      session.strengthsText ?? '',
      session.improvementsText ?? '',
      session.candidateTranscripts !== undefined
        ? JSON.stringify(session.candidateTranscripts)
        : null,
      session.startedAt ?? Date.now(),
      session.endedAt ?? null,
      session.updatedAt ?? Date.now()
    )
  }

  deleteSession(id: string): void {
    this.stmt('deleteSession', 'DELETE FROM sessions WHERE id = ?').run(id)
  }

  upsertTurn(sessionId: string, turn: ConversationTurn): void {
    this.stmt(
      'upsertTurn',
      'INSERT INTO turns ' +
        '(id, session_id, question, answer, category, feedback, suggested_answer, score, ' +
        'dimensions_json, speaker_label, screenshot_data, kb_matched, kb_imported, ' +
        'cue_points_json, shadow_correction_json, superseded_answers_json, ' +
        'actual_spoken_answer, truth_source, is_truncated, created_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET session_id=excluded.session_id, question=excluded.question, ' +
        'answer=excluded.answer, category=excluded.category, feedback=excluded.feedback, ' +
        'suggested_answer=excluded.suggested_answer, score=excluded.score, ' +
        'dimensions_json=excluded.dimensions_json, speaker_label=excluded.speaker_label, ' +
        'screenshot_data=excluded.screenshot_data, kb_matched=excluded.kb_matched, ' +
        'kb_imported=excluded.kb_imported, cue_points_json=excluded.cue_points_json, ' +
        'shadow_correction_json=excluded.shadow_correction_json, ' +
        'superseded_answers_json=excluded.superseded_answers_json, ' +
        'actual_spoken_answer=excluded.actual_spoken_answer, truth_source=excluded.truth_source, ' +
        'is_truncated=excluded.is_truncated, created_at=excluded.created_at'
    ).run(
      turn.id,
      sessionId,
      turn.question ?? '',
      turn.answer ?? '',
      turn.category ?? '',
      turn.feedback ?? '',
      turn.suggestedAnswer ?? '',
      turn.score ?? 0,
      turn.dimensions !== undefined && turn.dimensions !== null
        ? JSON.stringify(turn.dimensions)
        : null,
      turn.speakerLabel ?? 'unknown',
      turn.screenshotData ?? null,
      turn.kbMatched !== undefined ? (turn.kbMatched ? 1 : 0) : null,
      turn.kbImported !== undefined ? (turn.kbImported ? 1 : 0) : null,
      turn.cuePoints !== undefined ? JSON.stringify(turn.cuePoints) : null,
      turn.shadowCorrection !== undefined ? JSON.stringify(turn.shadowCorrection) : null,
      turn.supersededAnswers !== undefined ? JSON.stringify(turn.supersededAnswers) : null,
      turn.actualSpokenAnswer !== undefined ? turn.actualSpokenAnswer : null,
      turn.truthSource !== undefined ? turn.truthSource : null,
      turn.isTruncated !== undefined ? (turn.isTruncated ? 1 : 0) : null,
      turn.createdAt ?? Date.now()
    )
  }

  deleteTurn(turnId: string): void {
    this.stmt('deleteTurn', 'DELETE FROM turns WHERE id = ?').run(turnId)
  }

  replaceAll(shape: DatabaseShape): void {
    this.runTransaction(() => {
      this.conn.exec('DELETE FROM turns; DELETE FROM sessions; DELETE FROM knowledge_entries; DELETE FROM knowledge_bases;')
      for (const kb of shape.knowledgeBases) {
        this.upsertKB(kb)
        for (const entry of kb.entries ?? []) {
          this.upsertEntry(kb.id, entry)
        }
      }
      for (const session of shape.sessions) {
        this.upsertSession(session)
        for (const turn of session.turns ?? []) {
          this.upsertTurn(session.id, turn)
        }
      }
    })
  }

  checkpoint(): void {
    try {
      this.conn.exec('PRAGMA wal_checkpoint(TRUNCATE);')
    } catch {
      /* ignore checkpoint failure on read-only/closing db */
    }
  }

  close(): void {
    this.stmts.clear()
    try {
      this.checkpoint()
    } catch {
      /* ignore */
    }
    try {
      this.conn.close()
    } catch {
      /* ignore */
    }
  }
}

/** 只读读取 SQLite 数据文件为 DatabaseShape（不触发 WAL/建表副作用） */
export function readSqliteShape(filePath: string): DatabaseShape {
  const conn = new DatabaseSync(filePath, { readOnly: true })
  try {
    return loadDatabaseShape(conn)
  } finally {
    conn.close()
  }
}
