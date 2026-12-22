import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  backupSqliteBeforeRestore,
  buildBackupDocument,
  parseAndValidateBackup
} from '../src/main/store/backup'
import { Database } from '../src/main/store/database'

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

describe('U13: 全库导出与恢复校验及回滚备份', () => {
  it('拒绝空文件、非法 JSON 和缺字段的畸形备份', () => {
    expect(parseAndValidateBackup('').ok).toBe(false)
    expect(parseAndValidateBackup('{bad').ok).toBe(false)
    expect(parseAndValidateBackup('[]').ok).toBe(false)
    expect(parseAndValidateBackup('{"knowledgeBases":[]}').ok).toBe(false)
    expect(
      parseAndValidateBackup('{"knowledgeBases":[{"id":"kb1","entries":[{"id":"e1"}]}],"sessions":[]}').ok
    ).toBe(false)
    expect(
      parseAndValidateBackup(
        '{"knowledgeBases":[],"sessions":[{"id":"s1","turns":[{"id":"t1","question":"q"}]}]}'
      ).ok
    ).toBe(false)
  })

  it('恢复前自动生成 .pre-restore-*.bak，且恢复后重开库数据完整', () => {
    const dir = makeTempDir('ia-backup-restore-')
    const db = new Database(dir)
    const kb = db.createKnowledgeBase('原知识库', 'desc')
    db.addEntry(kb.id, { title: '原条目', content: '原内容' })
    db.flush()

    const doc = buildBackupDocument(db.exportRaw(), '2.0.43')
    const validated = parseAndValidateBackup(JSON.stringify(doc))
    expect(validated.ok).toBe(true)
    if (!validated.ok) return

    const extraKb = db.createKnowledgeBase('待覆盖库', '')
    db.addEntry(extraKb.id, { title: '临时条目', content: '临时' })
    db.flush()

    const bakName = backupSqliteBeforeRestore(db.path)
    expect(bakName).toMatch(/^interview-assistant\.sqlite\.pre-restore-\d+\.bak$/)
    expect(fs.existsSync(path.join(dir, bakName!))).toBe(true)

    db.importRaw(validated.data)
    db.close()

    const reopened = new Database(dir)
    try {
      const names = reopened.listKnowledgeBases().map((item) => item.name)
      expect(names).toContain('原知识库')
      expect(names).not.toContain('待覆盖库')
    } finally {
      reopened.close()
    }
  })
})
