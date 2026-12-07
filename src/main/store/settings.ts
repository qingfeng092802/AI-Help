import { logger } from '../logger'
import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import type { AppSettings } from '../../shared/types'
import { DEFAULT_SPEAKER_GATING } from '../../shared/speakerGate'
import { DEFAULT_ANSWER_FILTER_LEVEL } from '../../shared/answerIntent'
import { DEFAULT_ENABLE_BM25 } from '../../shared/kbLimits'
import { DEFAULT_ANSWER_TEMPERATURE } from '../../shared/answerSampling'
import { DEFAULT_ASR_SHORTCUTS, DEFAULT_SCREENSHOT_SHORTCUT } from '../../shared/hotkeys'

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
    screenshotShortcut: DEFAULT_SCREENSHOT_SHORTCUT,
    screenshotMode: 'manual',
    screenshotRegion: null,
    // 默认避开常见软件的占用；留空字符串表示不注册
    asrShortcuts: { ...DEFAULT_ASR_SHORTCUTS },
    // 默认开启：本产品的前提是「共享屏幕时提示板不能被看到」，默认关闭等于
    // 让用户裸奔——忘了开的代价（当场穿帮）远大于想录提词板的不便（手动关一下）。
    // 相关防泄露细节见 shared/contentProtection 与 overlay/OverlayApp 的 tooltip 注释。
    hiddenFromScreenCapture: true,
    // 实验性：部分环境系统回环电平读不到会误拦截，默认关闭
    speakerGating: DEFAULT_SPEAKER_GATING,
    // 双通道旁听：默认关闭。开启后麦克风只作上下文，不触发回答、不落库
    captureCandidateAnswerContext: false,
    // 自答内容过滤：只按字面证据丢「我在回答」，不依赖电平，因此默认开 standard
    answerFilterLevel: DEFAULT_ANSWER_FILTER_LEVEL,
    // 实验性：BM25 兜底检索。默认值来自 shared/kbLimits，与测试同一事实源
    enableBM25: DEFAULT_ENABLE_BM25,
    // 大库自动检索：默认关闭，理由见 types.ts 里该字段的注释（小库整库更省且更准）
    kbRetrievalEnabled: false,
    // 答案采样温度：默认 0.7（表达有变化但不飘）。0 = 最稳、2 = 最散，
    // 上界受各家 OpenAI 兼容接口的公共区间约束，见 shared/answerSampling。
    answerTemperature: DEFAULT_ANSWER_TEMPERATURE,
    // 仅答案模式：默认关。线上面试的「为什么这样答」多数时候是噪声，
    // 但原理题仍需要机制，所以交给用户按场景开。
    answerOnlyMode: false,
    overlayOpaque: false,
    // 置顶是默认行为（原版也是），但用户可以关掉，关掉之后必须记住
    overlayPinned: true,
    overlayFontSize: 14,
    overlayTitleFontSize: 14,
    overlayBodyFontSize: 18,
    // 提示板要能看穿后面的画面：默认 72%，滑杆可调到 100%（全不透明）
    overlayOpacity: 0.72,
    // 默认与 OVERLAY_EXPANDED 一致；用户拖动手柄改过之后以用户值为准
    overlayWidth: 620,
    overlayHeight: 260,
    // 提示板配色：默认高对比（黑底白字），与不透明度叠加
    overlayBgColor: '#000000',
    overlayTextColor: '#FFFFFF',
    // 显示强度：默认 100%，与不透明度相乘；用户想「再淡一点」时才动它
    overlayVisibility: 1,
    // 闲置淡出默认关：面试中答案被压淡是高风险行为，用户明确要才开
    overlayAutoHideSeconds: 0,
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
    asrCorrections: '# 一行一条：误听词=正确词\n# 例如：试驾物流=失效物理',
    // 公司调研默认联网，复用 DeepSeek 那把 Key（不用再注册一家、再充一次钱）。
    // 搜索**不进答题链路**，只用于「公司调研」，所以默认开着也不影响首字延迟。
    searchProvider: 'deepseek'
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
      /**
       * 解析失败不能只是「回默认值」——`dataDir` 就在这个文件里。
       * 悄悄回默认值会让应用去 Documents 找数据，而用户的历史其实还在他改过的
       * 那个目录里；用户的第一判断一定是「这软件把我数据吃了」。
       * 所以先把坏文件留档，让人能手工找回 dataDir。
       */
      logger.error('[settings] 读取设置失败，使用默认值:', error)
      try {
        if (fs.existsSync(this.filePath)) {
          const backup = `${this.filePath}.corrupt-${Date.now()}`
          fs.renameSync(this.filePath, backup)
          logger.warn(`[settings] 已把损坏的设置文件备份为 ${backup}`)
        }
      } catch (backupError) {
        logger.error('[settings] 备份损坏的设置文件失败:', backupError)
      }
    }
    return defaults
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      /**
       * 先写临时文件再改名。
       *
       * 以前这里是裸 `writeFileSync` —— 写到一半被中断（断电、进程被杀）
       * 就会留下半截 JSON，下次启动解析失败回默认值，API Key 配置、热词、
       * 误听纠正词、自定义快捷键全部丢失。
       * `database.ts` 和 `shots.ts` 早就是 tmp+rename 了，只有这里漏了。
       */
      const tmp = `${this.filePath}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf-8')
      fs.renameSync(tmp, this.filePath)
    } catch (error) {
      logger.error('[settings] 写入设置失败:', error)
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
