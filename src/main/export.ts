import { logger } from './logger'
import fs from 'fs'
import path from 'path'
import {
  buildExportContent,
  orderedTurns,
  type ExportFormat,
  type ExportScreenshotPlan
} from '../shared/export'
import type { InterviewSession } from '../shared/types'

/** 截图相对路径的白名单（与 store/shots.ts 的落盘格式保持一致） */
const SHOT_REL_RE = /^shots\/([A-Za-z0-9_-]+\.(?:png|jpg))$/
const DATA_URL_RE = /^data:image\/([a-z+]+);base64,(.+)$/

export interface WriteExportOptions {
  dataDir: string
  exportedAt?: number
}

export interface WriteExportResult {
  path: string
  shots: number
  assetsDir: string | null
}

/**
 * 把一场面试写成文件。
 *
 * 关键点：**截图必须跟着走**。
 * 历史页里的截图是 `<dataDir>/shots/<turnId>.png`，导出文件一旦离开 dataDir，
 * 原来那些相对路径就全断了。所以这里把图片复制到与导出文件同级的
 * `<文件名>.assets/` 目录，正文里改用新路径——用户把整个文件夹发出去也不会丢图。
 *
 * 兼容两种历史数据：
 *  · `shots/<id>.png`：BUG-02 之后的外置文件，直接复制；
 *  · `data:image/...;base64,...`：更早的内联数据，就地解码写出（不需要先触发懒迁移）。
 */
export function writeSessionExport(
  session: InterviewSession,
  format: ExportFormat,
  targetPath: string,
  options: WriteExportOptions
): WriteExportResult {
  const dir = path.dirname(targetPath)
  fs.mkdirSync(dir, { recursive: true })

  const turns = orderedTurns(session)
  const hasShot = turns.some((turn) => !!turn.screenshotData)
  const assetsDir = hasShot
    ? `${path.basename(targetPath, path.extname(targetPath))}.assets`
    : null

  let plan: ExportScreenshotPlan | null = null
  let copied = 0

  if (assetsDir) {
    const assetsPath = path.join(dir, assetsDir)
    fs.mkdirSync(assetsPath, { recursive: true })
    const names: Record<string, string> = {}

    turns.forEach((turn, index) => {
      const value = turn.screenshotData
      if (!value) return

      const dataUrl = DATA_URL_RE.exec(value)
      const rel = dataUrl ? null : SHOT_REL_RE.exec(value)
      if (!dataUrl && !rel) return

      const ext = dataUrl
        ? dataUrl[1] === 'jpeg'
          ? '.jpg'
          : '.png'
        : path.extname(rel![1])
      // 用序号命名而不是 turnId：导出目录给人看，`turn-03.png` 比一串 UUID 好认
      const name = `turn-${String(index + 1).padStart(2, '0')}${ext}`
      const dest = path.join(assetsPath, name)

      try {
        if (dataUrl) {
          fs.writeFileSync(dest, Buffer.from(dataUrl[2], 'base64'))
        } else {
          // 只接受 `shots/<id>.<ext>`，避免有人把 `../..` 塞进历史数据里拼出任意路径
          const source = path.join(options.dataDir, 'shots', rel![1])
          if (!fs.existsSync(source)) return
          fs.copyFileSync(source, dest)
        }
        names[turn.id] = name
        copied += 1
      } catch (error) {
        // 单张图失败不该让整次导出失败 —— 文字才是主体
        logger.error('[export] 截图复制失败:', turn.id, error)
      }
    })

    if (copied > 0) {
      plan = { names, assetsDir }
    } else {
      // 一张都没复制成功：别留一个空目录在用户桌面上
      try {
        fs.rmSync(assetsPath, { recursive: true, force: true })
      } catch {
        /* 删不掉就算了，不影响正文 */
      }
    }
  }

  const content = buildExportContent(session, format, {
    plan,
    exportedAt: options.exportedAt
  })
  fs.writeFileSync(targetPath, content, 'utf-8')

  return { path: targetPath, shots: copied, assetsDir: plan ? assetsDir : null }
}
