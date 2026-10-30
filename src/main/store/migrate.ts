import fs from 'fs'
import path from 'path'

/**
 * 迁移数据目录的内容。
 *
 * 抽成独立函数是为了能单测：`settings:chooseDataDir` 会弹原生目录选择框，
 * 在无界面环境里无法执行，但迁移逻辑本身必须被验证到。
 *
 * 迁移两类东西：
 *  1. `interview-assistant.json` —— 会话与知识库本体，**覆盖**目标（用户明确选了这个目录）；
 *  2. `shots/` —— 外置的截图文件。**合并不覆盖**：目标目录里已有的同名文件不动，
 *     避免把用户在目标目录里的历史截图冲掉。
 *
 * 曾经只迁了 JSON，导致换目录后历史截图全部失效（报告 P2-1）。
 */
export function migrateDataDir(oldDir: string, newDir: string): void {
  const fromDir = path.resolve(oldDir)
  const toDir = path.resolve(newDir)
  if (fromDir === toDir) return

  // 1) 数据文件
  const fromJson = path.join(fromDir, 'interview-assistant.json')
  const toJson = path.join(toDir, 'interview-assistant.json')
  if (fs.existsSync(fromJson)) {
    fs.mkdirSync(toDir, { recursive: true })
    fs.copyFileSync(fromJson, toJson)
  }

  // 2) 截图目录（合并式：force=false 表示不覆盖已存在的文件）
  const fromShots = path.join(fromDir, 'shots')
  const toShots = path.join(toDir, 'shots')
  if (fs.existsSync(fromShots) && fromShots !== toShots) {
    fs.cpSync(fromShots, toShots, { recursive: true, force: false, errorOnExist: false })
  }
}

