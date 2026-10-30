import { app, safeStorage } from 'electron'
import fs from 'fs'
import path from 'path'

/**
 * 凭证存储 —— 对应原 Mac 版的 Apple Keychain（`Shared/KeychainStore.swift`）。
 *
 * Windows 上没有 Keychain，Electron 的 `safeStorage` 在 Windows 下走 DPAPI，
 * 用当前用户的登录凭据加密，效果等价：密文只有本机本用户能解开。
 *
 * 若系统不支持（极少数情况），退化为明文存储并在控制台警告，
 * 保证功能可用而不是直接崩掉。
 */
export class SecretStore {
  private filePath: string
  private cache: Record<string, string> = {}

  constructor() {
    this.filePath = path.join(app.getPath('userData'), 'secrets.json')
    this.load()
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Record<string, string>
      for (const [key, value] of Object.entries(raw)) {
        this.cache[key] = this.decrypt(value)
      }
    } catch (error) {
      console.error('[secrets] 读取凭证失败:', error)
    }
  }

  private persist(): void {
    try {
      const encrypted: Record<string, string> = {}
      for (const [key, value] of Object.entries(this.cache)) {
        encrypted[key] = this.encrypt(value)
      }
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      fs.writeFileSync(this.filePath, JSON.stringify(encrypted, null, 2), 'utf-8')
    } catch (error) {
      console.error('[secrets] 写入凭证失败:', error)
    }
  }

  private encrypt(value: string): string {
    if (!value) return ''
    try {
      if (safeStorage.isEncryptionAvailable()) {
        return `enc:${safeStorage.encryptString(value).toString('base64')}`
      }
    } catch (error) {
      console.error('[secrets] 加密失败，将明文保存:', error)
    }
    return `raw:${Buffer.from(value, 'utf-8').toString('base64')}`
  }

  private decrypt(stored: string): string {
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
      console.error('[secrets] 解密失败，该项将被视为空:', error)
      return ''
    }
  }

  read(key: string): string {
    return this.cache[key] ?? ''
  }

  write(key: string, value: string): void {
    if (value) {
      this.cache[key] = value
    } else {
      delete this.cache[key]
    }
    this.persist()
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
}

