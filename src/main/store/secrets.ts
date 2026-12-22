import { logger } from '../logger'
import { app, safeStorage } from 'electron'
import fs from 'fs'
import path from 'path'
import { writeFileAtomicSync } from './atomicWrite'

/**
 * 凭证存储 —— 对应原 Mac 版的 Apple Keychain（`Shared/KeychainStore.swift`）。
 *
 * Windows 上没有 Keychain，Electron 的 `safeStorage` 在 Windows 下走 DPAPI，
 * 用当前用户的登录凭据加密，效果等价：密文只有本机本用户能解开。
 *
 * ── 为什么这个文件比以前复杂 ──────────────────────────────────────────
 * 旧实现有三条会**静默销毁凭证**的路径，终点相同（`secrets.json` 内容不可逆
 * 丢失或降级），但触发条件各不相同：
 *
 *  1. 文件解析失败 → cache 整体为空 → 用户下次填任意一个 Key 时，
 *     空 cache 被落盘 → 其余全部凭证消失。
 *  2. 单条 `decrypt()` 失败 → 该条被当成 `''` 写回 → **密文被覆盖**，
 *     永久不可恢复（文件结构还是好的，排障时根本想不到是「被覆盖」）。
 *  3. `persist()` 每次都把内存里的明文**整份重新加密**。只要某一次
 *     `isEncryptionAvailable()` 瞬时为 false，全部 `enc:` 条目会一起
 *     降级成 `raw:` + base64（可逆编码）。
 *
 * 对应修法就是下面三个数据结构：
 *  - `rawCache`：磁盘上的原始密文逐条保留，未修改的条目**原样写回**；
 *  - `failedKeys`：解密失败的条目，密文**绝不重算**；
 *  - `dirtyKeys`：本次真正被写入/修改的条目，只有它们才重新加密。
 *
 * 另外，加密不可用时**拒绝写入并报错**，而不是降级成 base64 ——
 * 用「低概率泄密」换「必然功能不可用」是错的，但用「低概率泄密」换
 * 「看起来一切正常」更错。
 */
export class SecretStore {
  private filePath: string
  private cache: Record<string, string> = {}
  /** 磁盘上的原始密文（key → 原样字符串），用于「未修改则原样写回」 */
  private rawCache: Record<string, string> = {}
  /** 解密失败的条目名 —— 值视为空，但密文必须保留 */
  private failedKeys = new Set<string>()
  /** 本次进程内被写入/修改过的条目 */
  private dirtyKeys = new Set<string>()
  /** 最近一次写入是否因为「系统加密不可用」被拒绝（供界面提示） */
  private lastWriteBlocked = false

  constructor() {
    this.filePath = path.join(app.getPath('userData'), 'secrets.json')
    this.load()
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Record<string, string>
      for (const [key, stored] of Object.entries(raw)) {
        if (!stored) {
          this.rawCache[key] = stored
          continue
        }
        const value = this.decrypt(stored)
        this.rawCache[key] = stored
        if (value === null) {
          this.failedKeys.add(key)
        } else {
          this.cache[key] = value
        }
      }
      if (this.failedKeys.size > 0) {
        // 只记 key 名，绝不记值
        logger.warn(
          `[secrets] ${this.failedKeys.size} 个凭证无法解密（密文已原样保留，可在设置里重填）: ` +
            [...this.failedKeys].join(', ')
        )
      }
    } catch (error) {
      logger.error('[secrets] 读取凭证失败，已留档备份:', error)
      this.backupCorruptFile()
    }
  }

  /** 把损坏的凭证文件改名留档 —— 绝不覆盖，那是唯一的恢复线索 */
  private backupCorruptFile(): void {
    try {
      if (!fs.existsSync(this.filePath)) return
      const backup = `${this.filePath}.corrupt-${Date.now()}`
      fs.renameSync(this.filePath, backup)
      logger.warn(`[secrets] 已把损坏的凭证文件备份为 ${backup}`)
    } catch (error) {
      logger.error('[secrets] 备份损坏的凭证文件失败:', error)
    }
  }

  private persist(preEncrypted?: Record<string, string>): boolean {
    try {
      const keys = new Set<string>([...Object.keys(this.rawCache), ...this.dirtyKeys])
      const out: Record<string, string> = {}

      for (const key of keys) {
        const stored = this.rawCache[key]

        // ① 解密失败：原样写回原密文，绝不重算
        if (this.failedKeys.has(key)) {
          if (stored) out[key] = stored
          continue
        }
        // ② 本次未修改：原样写回原密文，避免触发全量重新加密
        if (!this.dirtyKeys.has(key)) {
          if (stored) out[key] = stored
          continue
        }
        // ③ 本次写入/修改：空值表示删除
        const value = this.cache[key]
        if (!value) continue

        const encrypted = preEncrypted?.[key] ?? this.encrypt(value)
        if (encrypted === null) {
          logger.error(`[secrets] 加密不可用，${key} 的新值未写入（磁盘上的原密文保留）`)
          this.lastWriteBlocked = true
          if (stored) out[key] = stored
          continue
        }
        out[key] = encrypted
      }

      // 原子写 + Windows EPERM/EBUSY 回退 + 失败清理临时文件
      writeFileAtomicSync(this.filePath, JSON.stringify(out, null, 2))

      this.rawCache = out
      this.dirtyKeys.clear()
      return true
    } catch (error) {
      logger.error('[secrets] 写入凭证失败:', error)
      return false
    }
  }

  /** 返回密文字符串；加密不可用时返回 null（由调用方决定怎么处理） */
  private encrypt(value: string): string | null {
    if (!value) return ''
    try {
      if (safeStorage.isEncryptionAvailable()) {
        return `enc:${safeStorage.encryptString(value).toString('base64')}`
      }
    } catch (error) {
      logger.error('[secrets] 加密失败:', error)
    }
    return null
  }

  /** 返回明文；解不开返回 null（注意：与「空值」不同） */
  private decrypt(stored: string): string | null {
    if (!stored) return ''
    try {
      if (stored.startsWith('enc:')) {
        return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'))
      }
      if (stored.startsWith('raw:')) {
        return Buffer.from(stored.slice(4), 'base64').toString('utf-8')
      }
      // 兼容旧格式（直接存明文）
      return stored
    } catch (error) {
      logger.error('[secrets] 解密失败，该项将被视为空（密文保留）:', error)
      return null
    }
  }

  read(key: string): string {
    return this.cache[key] ?? ''
  }

  write(key: string, value: string): void {
    const hadCache = Object.prototype.hasOwnProperty.call(this.cache, key)
    const prevValue = this.cache[key]
    const hadFailed = this.failedKeys.has(key)
    const hadDirty = this.dirtyKeys.has(key)

    let preEncrypted: Record<string, string> | undefined
    if (value) {
      // 先确认系统加密可用再改内存，杜绝「界面显示已保存、重启后 Key 丢失」的假成功
      const encrypted = this.encrypt(value)
      if (encrypted === null) {
        logger.error(`[secrets] 加密不可用，${key} 的新值未写入（磁盘上的原密文保留）`)
        this.lastWriteBlocked = true
        throw new Error('系统安全存储当前不可用，凭证未保存（原有凭证已保留）')
      }
      preEncrypted = { [key]: encrypted }
      this.cache[key] = value
      this.failedKeys.delete(key)
    } else {
      delete this.cache[key]
      this.failedKeys.delete(key)
    }
    this.lastWriteBlocked = false
    this.dirtyKeys.add(key)

    if (!this.persist(preEncrypted)) {
      if (hadCache) this.cache[key] = prevValue
      else delete this.cache[key]
      if (hadFailed) this.failedKeys.add(key)
      if (!hadDirty) this.dirtyKeys.delete(key)
      throw new Error('写入凭证文件失败，原有凭证已保留')
    }
  }

  /** 仅返回是否已配置，绝不把密钥回传渲染进程 */
  has(key: string): boolean {
    return !!this.cache[key]
  }

  /** 给界面显示用的掩码，例如 `sk-…4f2a` */
  masked(key: string): string {
    const value = this.read(key)
    if (!value) return ''
    if (value.length <= 8) return '••••••••'
    return `${value.slice(0, 3)}…${value.slice(-4)}`
  }

  /**
   * 解密失败的条目名（不含值）。
   *
   * 界面应据此提示「检测到 N 个凭证无法解密（可能换过机器或账户），请重新填写」——
   * 否则用户永远不知道自己丢过东西，下次覆盖时也毫无察觉。
   */
  failedKeyNames(): string[] {
    return [...this.failedKeys]
  }

  /** 最近一次写入是否因「系统加密不可用」被拒绝（界面应提示用户） */
  wasLastWriteBlocked(): boolean {
    return this.lastWriteBlocked
  }
}
