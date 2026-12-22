#!/usr/bin/env node
/**
 * 公共只读数据库加载器（优先 node:sqlite 读取 interview-assistant.sqlite，回退旧 JSON）。
 * 供 _qa/diag、_qa/manual、_qa/e2e 脚本复用，避免 migrate 后读不到新数据。
 *
 * CLI 用法：node scripts/read-db.cjs [dataDir]
 */
const fs = require('fs')
const os = require('os')
const path = require('path')

function parseJson(raw, fallback) {
  if (raw === null || raw === undefined) return fallback
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

function defaultDataDir() {
  return path.join(os.homedir(), 'Documents', 'InterviewAssistantData')
}

function readDatabase(dataDir = defaultDataDir()) {
  const sqliteFile = path.join(dataDir, 'interview-assistant.sqlite')
  if (fs.existsSync(sqliteFile)) {
    const { DatabaseSync } = require('node:sqlite')
    const conn = new DatabaseSync(sqliteFile, { readOnly: true })
    try {
      const kbs = conn
        .prepare('SELECT id, name, desc, created_at, updated_at FROM knowledge_bases ORDER BY rowid ASC')
        .all()
      const entries = conn
        .prepare(
          'SELECT id, kb_id, title, content, source, aliases_json, is_enabled, verbatim, created_at, updated_at ' +
            'FROM knowledge_entries ORDER BY rowid ASC'
        )
        .all()
      const sessions = conn
        .prepare(
          'SELECT id, title, role, context, active_kb_ids_json, kind, overall_score, ' +
            'summary_feedback, strengths_text, improvements_text, candidate_transcripts_json, ' +
            'started_at, ended_at, updated_at FROM sessions ORDER BY rowid ASC'
        )
        .all()
      const turns = conn
        .prepare(
          'SELECT id, session_id, question, answer, category, feedback, suggested_answer, score, ' +
            'dimensions_json, speaker_label, screenshot_data, kb_matched, kb_imported, ' +
            'cue_points_json, shadow_correction_json, superseded_answers_json, ' +
            'actual_spoken_answer, truth_source, is_truncated, created_at ' +
            'FROM turns ORDER BY rowid ASC'
        )
        .all()

      const kbMap = new Map()
      const knowledgeBases = kbs.map((row) => {
        const kb = {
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
      for (const row of entries) {
        const kb = kbMap.get(row.kb_id)
        if (!kb) continue
        const entry = {
          id: row.id,
          title: row.title,
          content: row.content,
          source: row.source,
          isEnabled: row.is_enabled === 1,
          createdAt: row.created_at,
          updatedAt: row.updated_at
        }
        if (row.aliases_json !== null) entry.aliases = parseJson(row.aliases_json, [])
        if (row.verbatim !== null) entry.verbatim = row.verbatim === 1
        kb.entries.push(entry)
      }
      const sessionMap = new Map()
      const sessionList = sessions.map((row) => {
        const session = {
          id: row.id,
          title: row.title,
          role: row.role,
          context: row.context,
          activeKBIds: parseJson(row.active_kb_ids_json, []),
          kind: row.kind === 'mock' ? 'mock' : 'formal',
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
          session.candidateTranscripts = parseJson(row.candidate_transcripts_json, [])
        }
        sessionMap.set(session.id, session)
        return session
      })
      for (const row of turns) {
        const session = sessionMap.get(row.session_id)
        if (!session) continue
        const turn = {
          id: row.id,
          question: row.question,
          answer: row.answer,
          category: row.category,
          feedback: row.feedback,
          suggestedAnswer: row.suggested_answer,
          score: row.score,
          dimensions: parseJson(row.dimensions_json, null),
          speakerLabel: row.speaker_label || 'unknown',
          screenshotData: row.screenshot_data,
          createdAt: row.created_at
        }
        if (row.kb_matched !== null) turn.kbMatched = row.kb_matched === 1
        if (row.kb_imported !== null) turn.kbImported = row.kb_imported === 1
        if (row.cue_points_json !== null) turn.cuePoints = parseJson(row.cue_points_json, null)
        if (row.shadow_correction_json !== null) {
          turn.shadowCorrection = parseJson(row.shadow_correction_json, null)
        }
        if (row.superseded_answers_json !== null) {
          turn.supersededAnswers = parseJson(row.superseded_answers_json, [])
        }
        if (row.actual_spoken_answer !== null) turn.actualSpokenAnswer = row.actual_spoken_answer
        if (row.truth_source !== null) turn.truthSource = row.truth_source
        if (row.is_truncated !== null) turn.isTruncated = row.is_truncated === 1
        session.turns.push(turn)
      }
      return { knowledgeBases, sessions: sessionList }
    } finally {
      conn.close()
    }
  }

  const jsonFile = path.join(dataDir, 'interview-assistant.json')
  if (fs.existsSync(jsonFile)) {
    return JSON.parse(fs.readFileSync(jsonFile, 'utf-8'))
  }
  throw new Error(`找不到数据库文件：${sqliteFile} 或 ${jsonFile}`)
}

module.exports = { readDatabase, defaultDataDir }

if (require.main === module) {
  const dir = process.argv[2] || defaultDataDir()
  const db = readDatabase(dir)
  console.log(
    JSON.stringify({
      dataDir: dir,
      knowledgeBases: db.knowledgeBases.length,
      entries: db.knowledgeBases.reduce((n, kb) => n + (kb.entries || []).length, 0),
      sessions: db.sessions.length,
      turns: db.sessions.reduce((n, s) => n + (s.turns || []).length, 0)
    })
  )
}
