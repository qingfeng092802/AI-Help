import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import type { AppSettings } from '../../shared/types'

/** 默认设置。dataDir 在 app ready 后才能求值，故用函数生成。 */
export function defaultSettings(): AppSettings {
  return {
    language: 'zh',
    // 原项目设计定位是 dark-mode-first，这里保持一致的默认观感
    theme: 'dark',
    dataDir: path.join(app.getPath('documents'), 'InterviewAssistantData'),
    apiProvider: 'deepseek',
    apiURLs: {},
    apiModels: {},
    asrProvider: 'volcano',
    asrLanguage: 'zh-CN',
    volcanoResourceId: 'volc.seedasr.sauc.duration',
    screenshotShortcut: 'CommandOrControl+Shift+S',
    screenshotMode: 'manual',
    screenshotRegion: null,
    // 默认避开常见软件的占用；留空字符串表示不注册
    asrShortcuts: { microphone: 'Alt+Shift+M', system: 'Alt+Shift+S', mute: 'Alt+Shift+X' },
    hiddenFromScreenCapture: false,
    overlayOpaque: false,
    // 置顶是默认行为（原版也是），但用户可以关掉，关掉之后必须记住
    overlayPinned: true,
    overlayFontSize: 14,
    overlayOpacity: 0.94,
    // 默认与 OVERLAY_EXPANDED 一致；用户拖动手柄改过之后以用户值为准
    overlayWidth: 620,
    overlayHeight: 260,
    silenceDurationSeconds: 8,
    // 预置几条技术面试高频术语，用户可直接增删。
    // 实测 Whisper 会把 Kubernetes 听成 "CubairNets"，这类术语不干预就会错。
    hotwords: [
      '# 一行一条，支持 中文=English 对照写法',
      'Kubernetes',
      'gRPC',
      'Redis',
      'MySQL',
      '微服务=Microservices',
      '分布式事务=Distributed Transaction',
      '负载均衡=Load Balancing'
    ].join('\n'),
    // 误听纠正（服务端 correct_words）：一行一条 误听词=正确词。
    // 与热词共享 100 token 预算且优先级更高；留空表示不启用。
    asrCorrections: '# 一行一条：误听词=正确词\n# 例如：试驾物流=失效物理'
  }
}

/**
 * 设置存储。
 * 单独存放在 userData 目录（而非数据目录），因为 `dataDir` 本身就是一项设置，
 * 放在数据目录里会造成「迁移目录后设置丢失」的循环依赖。
 */
export class SettingsStore {
  private filePath: string
  private data: AppSettings

  constructor() {
    this.filePath = path.join(app.getPath('userData'), 'settings.json')
    this.data = this.load()
  }

  private load(): AppSettings {
    const defaults = defaultSettings()
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Partial<AppSettings>
        // 与默认值合并，保证新增设置项在旧配置文件上也有值
        return { ...defaults, ...parsed }
      }
    } catch (error) {
      console.error('[settings] 读取设置失败，使用默认值:', error)
    }
    return defaults
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf-8')
    } catch (error) {
      console.error('[settings] 写入设置失败:', error)
    }
  }

  all(): AppSettings {
    return this.data
  }

  get<K extends keyof AppSettings>(key: K): AppSettings[K] {
    return this.data[key]
  }

  /**
   * 合并式更新设置。
   *
   * 顶层用展开即可，但**已知的嵌套对象必须再展开一层**：
   * 只传 `asrShortcuts.microphone` 时若整体替换，`system` / `mute` 会被抹掉
   * （JSON.stringify 又不写 undefined 键），结果是那两个全局热键静默失效。
   * `screenshotRegion` 是被整体替换的（传 null 表示清除），故不参与合并。
   */
  patch(patch: Partial<AppSettings>): AppSettings {
    const next: AppSettings = { ...this.data, ...patch }
    if (patch.asrShortcuts) {
      next.asrShortcuts = { ...this.data.asrShortcuts, ...patch.asrShortcuts }
    }
    if (patch.apiURLs) {
      next.apiURLs = { ...this.data.apiURLs, ...patch.apiURLs }
    }
    if (patch.apiModels) {
      next.apiModels = { ...this.data.apiModels, ...patch.apiModels }
    }
    this.data = next
    this.save()
    return this.data
  }
}
