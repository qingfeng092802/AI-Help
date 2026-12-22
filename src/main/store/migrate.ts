import fs from 'fs'
import path from 'path'
import { writeFileAtomicSync } from './atomicWrite'

/**
 * 迁移数据目录的内容。
 *
 * 抽成独立函数是为了能单测：`settings:chooseDataDir` 会弹原生目录选择框，
 * 在无界面环境里无法执行，但迁移逻辑本身必须被验证到。
 *
 * 迁移两类东西：
 *  1. `interview-assistant.json` —— 会话与知识库本体，**覆盖**目标（用户明确选了这个目录）；
 *     覆盖前先把目标目录里已有的同名文件留一份 `.bak`，防止误选已有数据目录时不可逆冲掉。
 *  2. `shots/` —— 外置的截图文件。**合并不覆盖**：目标目录里已有的同名文件不动，
 *     避免把用户在目标目录里的历史截图冲掉。
 *
 * 不迁 `secrets.json` / `settings.json`：它们存放在 `app.getPath('userData')`
 * （见 `secrets.ts:45`、`settings.ts:74`），不在数据目录里，换数据目录不会动它们。
 *
 * 曾经只迁了 JSON，导致换目录后历史截图全部失效（报告 P2-1）。
 */
function copyWithUniqueBackup(fromFile: string, toFile: string): void {
  if (!fs.existsSync(fromFile)) return
  fs.mkdirSync(path.dirname(toFile), { recursive: true })
  if (fs.existsSync(toFile)) {
    const stamp = Date.now()
    let bak = `${toFile}.bak-${stamp}`
    let seq = 1
    while (fs.existsSync(bak)) {
      bak = `${toFile}.bak-${stamp}-${seq}`
      seq += 1
    }
    fs.copyFileSync(toFile, bak)
  }
  writeFileAtomicSync(toFile, fs.readFileSync(fromFile))
}

export function migrateDataDir(oldDir: string, newDir: string): void {
  const fromDir = path.resolve(oldDir)
  const toDir = path.resolve(newDir)
  const rel = path.relative(fromDir, toDir)
  if (rel === '') return
  // 目标目录落在源目录内部会导致递归复制或污染源目录
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    throw new Error('新数据目录不能位于原数据目录内部')
  }

  // 1) SQLite 主库（调用前应已完成 WAL checkpoint）；清理目标旧 -wal/-shm 防 WAL 错配
  const fromSqlite = path.join(fromDir, 'interview-assistant.sqlite')
  const toSqlite = path.join(toDir, 'interview-assistant.sqlite')
  if (fs.existsSync(fromSqlite)) {
    copyWithUniqueBackup(fromSqlite, toSqlite)
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = `${toSqlite}${suffix}`
      if (fs.existsSync(sidecar)) {
        try {
          fs.unlinkSync(sidecar)
        } catch {
          /* ignore */
        }
      }
    }
  }

  // 2) 旧版 JSON 数据文件（向后兼容未迁移的目录）
  const fromJson = path.join(fromDir, 'interview-assistant.json')
  const toJson = path.join(toDir, 'interview-assistant.json')
  copyWithUniqueBackup(fromJson, toJson)

  // 3) 截图目录（合并式：force=false 表示不覆盖已存在的文件）
  const fromShots = path.join(fromDir, 'shots')
  const toShots = path.join(toDir, 'shots')
  if (fs.existsSync(fromShots) && fromShots !== toShots) {
    fs.cpSync(fromShots, toShots, { recursive: true, force: false, errorOnExist: false })
  }
}

