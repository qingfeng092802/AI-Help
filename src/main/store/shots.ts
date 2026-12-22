import { logger } from '../logger'
import fs from 'fs'
import path from 'path'
import { writeFileAtomicAsync } from './atomicWrite'

/** 截图文件所在子目录与相对路径的校验规则 */
const SHOTS_PREFIX = 'shots'
const REL_RE = /^shots\/([A-Za-z0-9_-]+\.(?:png|jpg))$/

/** 读回 data: URL 的内存缓存上限（条），防止历史页翻很久把内存吃爆 */
const CACHE_MAX = 60

/**
 * 截图文件存储（BUG-02）。
 *
 * 之前截图以 base64 内联进 `interview-assistant.json`：
 *  - 40 轮截图问答 ≈ 15.7MB，而同规模纯文本只有 32KB（504 倍）；
 *  - 每次 flush 都要 JSON.stringify 整个对象再全量重写（实测 53.6ms，其中 stringify 占 78%）；
 *  - 体积随面试场数**无界增长**，这是数据文件膨胀的最大单一来源。
 *
 * 现在截图落盘为 `<dataDir>/shots/<turnId>.png`，JSON 里只存相对路径；
 * 历史页要看图时再经 IPC（session:getScreenshot）按需读那一张。
 * 写入沿用「先写 .tmp 再 rename」的原子语义，与数据文件一致。
 */
export class ScreenshotStore {
  private dir: string
  private cache = new Map<string, string>()
  /** 同路径异步写/删串行队列，避免并发覆盖或删写竞态 */
  private pendingOps = new Map<string, Promise<unknown>>()

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, SHOTS_PREFIX)
  }

  private enqueue<T>(relPath: string, task: () => Promise<T>): Promise<T> {
    const prev = this.pendingOps.get(relPath) ?? Promise.resolve()
    const run = prev.catch(() => undefined).then(task)
    this.pendingOps.set(relPath, run)
    void run.finally(() => {
      if (this.pendingOps.get(relPath) === run) {
        this.pendingOps.delete(relPath)
      }
    })
    return run
  }

  private cacheSet(relPath: string, dataUrl: string): void {
    if (this.cache.has(relPath)) this.cache.delete(relPath)
    if (this.cache.size >= CACHE_MAX) {
      const oldestKey = this.cache.keys().next().value
      if (oldestKey !== undefined) this.cache.delete(oldestKey)
    }
    this.cache.set(relPath, dataUrl)
  }

  /** 异步落盘 data: URL，不阻塞主进程事件循环 */
  async saveAsync(turnId: string, dataUrl: string): Promise<string | null> {
    if (!/^[A-Za-z0-9_-]+$/.test(turnId ?? '')) return null
    const match = /^data:(image\/[a-z+]+);base64,(.+)$/.exec(dataUrl ?? '')
    if (!match) return null

    const ext = match[1] === 'image/jpeg' ? 'jpg' : 'png'
    const rel = `${SHOTS_PREFIX}/${turnId}.${ext}`
    const target = this.resolve(rel)
    if (!target) return null

    return this.enqueue(rel, async () => {
      try {
        const buffer = Buffer.from(match[2], 'base64')
        await writeFileAtomicAsync(target, buffer)
        this.cacheSet(rel, dataUrl)
        return rel
      } catch (error) {
        logger.error('[shots] 异步截图落盘失败:', error)
        return null
      }
    })
  }

  /** 异步读回 data: URL（命中 LRU 缓存时直接返回） */
  async readAsync(relPath: string): Promise<string | null> {
    if (!REL_RE.test(relPath ?? '')) return null
    const cached = this.cache.get(relPath)
    if (cached) {
      this.cache.delete(relPath)
      this.cache.set(relPath, cached)
      return cached
    }
    const pending = this.pendingOps.get(relPath)
    if (pending) await pending.catch(() => undefined)
    const afterPending = this.cache.get(relPath)
    if (afterPending) return afterPending

    const target = this.resolve(relPath)
    if (!target) return null
    try {
      const buffer = await fs.promises.readFile(target)
      const mime = relPath.endsWith('.jpg') ? 'image/jpeg' : 'image/png'
      const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`
      this.cacheSet(relPath, dataUrl)
      return dataUrl
    } catch {
      return null
    }
  }

  /** 异步删除单张截图 */
  async removeAsync(relPath: string): Promise<void> {
    if (!REL_RE.test(relPath ?? '')) return
    this.cache.delete(relPath)
    const target = this.resolve(relPath)
    if (!target) return
    await this.enqueue(relPath, async () => {
      this.cache.delete(relPath)
      try {
        await fs.promises.rm(target, { force: true })
      } catch (error) {
        logger.error('[shots] 异步截图删除失败:', error)
      }
    })
  }

  /** 异步批量删除 */
  async removeAllAsync(relPaths: string[]): Promise<void> {
    await Promise.all(relPaths.map((rel) => this.removeAsync(rel)))
  }

  /** 把 data: URL 落盘，返回相对路径（shots/<turnId>.png）；非法输入返回 null */
  save(turnId: string, dataUrl: string): string | null {
    // turnId 来自数据库生成的 UUID，这里仍做白名单校验，避免拼出奇怪路径
    if (!/^[A-Za-z0-9_-]+$/.test(turnId ?? '')) return null
    const match = /^data:(image\/[a-z+]+);base64,(.+)$/.exec(dataUrl ?? '')
    if (!match) return null

    const ext = match[1] === 'image/jpeg' ? 'jpg' : 'png'
    try {
      const buffer = Buffer.from(match[2], 'base64')
      fs.mkdirSync(this.dir, { recursive: true })
      const rel = `${SHOTS_PREFIX}/${turnId}.${ext}`
      const target = this.resolve(rel)
      if (!target) return null

      // 原子写：先 .tmp 再 rename，进程中途被杀也不会留下半个文件
      const tmp = `${target}.tmp`
      fs.writeFileSync(tmp, buffer)
      fs.renameSync(tmp, target)
      return rel
    } catch (error) {
      logger.error('[shots] 截图落盘失败:', error)
      return null
    }
  }

  /** 按相对路径读回 data: URL；路径非法（防目录穿越）或文件不存在返回 null */
  read(relPath: string): string | null {
    if (!REL_RE.test(relPath ?? '')) return null
    const cached = this.cache.get(relPath)
    if (cached) {
      // O(1) LRU 刷新：命中的条目移至队尾
      this.cache.delete(relPath)
      this.cache.set(relPath, cached)
      return cached
    }

    const target = this.resolve(relPath)
    if (!target || !fs.existsSync(target)) return null
    try {
      const buffer = fs.readFileSync(target)
      const mime = relPath.endsWith('.jpg') ? 'image/jpeg' : 'image/png'
      const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`
      if (this.cache.size >= CACHE_MAX) {
        const oldestKey = this.cache.keys().next().value
        if (oldestKey !== undefined) this.cache.delete(oldestKey)
      }
      this.cache.set(relPath, dataUrl)
      return dataUrl
    } catch {
      return null
    }
  }

  /** 删除单张截图（不存在时静默） */
  remove(relPath: string): void {
    if (!REL_RE.test(relPath ?? '')) return
    this.cache.delete(relPath)
    const target = this.resolve(relPath)
    if (!target) return
    try {
      if (fs.existsSync(target)) fs.unlinkSync(target)
    } catch (error) {
      logger.error('[shots] 截图删除失败:', error)
    }
  }

  /** 批量删除（删会话/轮次时用） */
  removeAll(relPaths: string[]): void {
    for (const rel of relPaths) this.remove(rel)
  }

  /**
   * 把相对路径解析为目录内的绝对路径；越界一律拒绝。
   * 路径来自数据文件（可能被手改），必须防目录穿越。
   */
  private resolve(relPath: string): string | null {
    const normalized = path.normalize(path.join(this.dir, path.basename(relPath)))
    if (!normalized.startsWith(path.normalize(this.dir) + path.sep)) return null
    return normalized
  }
}

