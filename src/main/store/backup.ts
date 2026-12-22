import fs from 'fs'
import path from 'path'
import type { DatabaseShape } from './sqliteStore'

export const BACKUP_VERSION = 1

export interface BackupDocument {
  version: number
  exportedAt: string
  appVersion: string
  note: string
  data: DatabaseShape
}

export function buildBackupDocument(data: DatabaseShape, appVersion: string): BackupDocument {
  return {
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    appVersion,
    note: '本备份包含全部知识库与面试文字记录；外置截图位于数据目录 shots/ 下，不内嵌于 JSON。',
    data
  }
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** 严格校验备份 JSON 结构，防止空文件/畸形文件覆盖真实数据库。 */
export function parseAndValidateBackup(
  rawText: string
): { ok: true; data: DatabaseShape; kbCount: number; sessionCount: number } | { ok: false; error: string } {
  const trimmed = String(rawText ?? '').trim()
  if (!trimmed) return { ok: false, error: '备份文件为空' }

  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return { ok: false, error: '备份文件不是合法的 JSON 格式' }
  }
  if (!isObjectRecord(parsed)) {
    return { ok: false, error: '备份文件根节点必须是对象' }
  }

  // 同时兼容 { version, data: { knowledgeBases, sessions } } 与裸 { knowledgeBases, sessions }
  const payload = isObjectRecord(parsed.data) ? parsed.data : parsed
  const { knowledgeBases, sessions } = payload
  if (!Array.isArray(knowledgeBases) || !Array.isArray(sessions)) {
    return { ok: false, error: '备份文件缺少 knowledgeBases 或 sessions 数组' }
  }

  for (const kb of knowledgeBases) {
    if (!isObjectRecord(kb) || typeof kb.id !== 'string' || !Array.isArray(kb.entries)) {
      return { ok: false, error: '知识库条目结构损坏（缺少 id 或 entries 数组）' }
    }
    for (const entry of kb.entries) {
      if (!isObjectRecord(entry) || typeof entry.id !== 'string' || typeof entry.content !== 'string') {
        return { ok: false, error: '知识库词条结构损坏（缺少 id 或 content）' }
      }
    }
  }

  for (const session of sessions) {
    if (!isObjectRecord(session) || typeof session.id !== 'string' || !Array.isArray(session.turns)) {
      return { ok: false, error: '会话记录结构损坏（缺少 id 或 turns 数组）' }
    }
    for (const turn of session.turns) {
      if (
        !isObjectRecord(turn) ||
        typeof turn.id !== 'string' ||
        typeof turn.question !== 'string' ||
        typeof turn.answer !== 'string'
      ) {
        return { ok: false, error: '问答轮次结构损坏（缺少 id / question / answer）' }
      }
    }
  }

  return {
    ok: true,
    data: {
      knowledgeBases: knowledgeBases as DatabaseShape['knowledgeBases'],
      sessions: sessions as DatabaseShape['sessions']
    },
    kbCount: knowledgeBases.length,
    sessionCount: sessions.length
  }
}

/** 恢复前把当前 SQLite 文件复制到同目录 `.pre-restore-<ts>.bak`（重名自动追加序号）。 */
export function backupSqliteBeforeRestore(sqliteFilePath: string): string | null {
  if (!fs.existsSync(sqliteFilePath)) return null
  const stamp = Date.now()
  let backupPath = `${sqliteFilePath}.pre-restore-${stamp}.bak`
  let seq = 1
  while (fs.existsSync(backupPath)) {
    backupPath = `${sqliteFilePath}.pre-restore-${stamp}-${seq}.bak`
    seq += 1
  }
  fs.copyFileSync(sqliteFilePath, backupPath)
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${sqliteFilePath}${suffix}`
    if (fs.existsSync(sidecar)) {
      try {
        fs.copyFileSync(sidecar, `${backupPath}${suffix}`)
      } catch {
        /* sidecar 不可读时主备份仍有效 */
      }
    }
  }
  return path.basename(backupPath)
}
