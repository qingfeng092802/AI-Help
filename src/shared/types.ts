/**
 * 共享类型定义 —— 对应原 Swift 项目 `Shared/Models.swift`
 * 主进程与渲染进程共用。字段命名保持与 SwiftData 模型一致，便于从 Mac 版迁移数据。
 */

import type { MockDimensions } from './mock'
import type { AnswerFilterLevel } from './answerIntent'

/* ============================ 面试会话 ============================ */

export type InterviewSessionKind = 'formal' | 'mock'
export type MockInterviewLanguage = 'followApp' | 'chinese' | 'english'
export type SpeakerLabel = 'unknown' | 'candidate' | 'interviewer'

/**
 * 联网搜索服务商。目前只接 DeepSeek——它复用模型那把 Key，
 * 用户不用再注册一家、再充一次钱，单价也比博查/Tavily 便宜一个量级。
 */
export type SearchProvider = 'deepseek' | 'off'

export interface KnowledgeBase {
  id: string
  name: string
  desc: string
  createdAt: number
  updatedAt: number
  entries: KnowledgeEntry[]
}

export interface KnowledgeEntry {
  id: string
  title: string
  content: string
  /**
   * 「其他叫法」——同一个答案的其它问法。
   *
   * 标题只有一个，但面试官问同一道题的说法有十几种：
   * 标题写「const 关键字的作用」，实际问的可能是「const 是干嘛的」
   * 「const 有什么用」「说一下 const」。标题对不上就整条命中不了，
   * 于是资料库里存了答案等于没存。
   *
   * 匹配时这些别名和标题**同等对待**（都参与正向/反向两个方向），
   * 所以不需要写得像标题，写成口语原话效果最好。
   *
   * 老数据没有这个字段，读的时候一律 `entry.aliases ?? []`。
   */
  aliases?: string[]
  /**
   * 逐字作答：命中这条时**原样输出正文**，不经过模型。
   *
   * 为什么需要：自我介绍这类稿子是用户逐字打磨过的，改一个词都不愿意；
   * 而命中知识库的默认路径是「按要点重讲」，模型一定会改写、压缩或扩写。
   * 只有绕开模型才能保证 100% 一字不差。
   *
   * 默认 false：八股类条目逐字念出来往往不像人话（有 markdown、有书面语）。
   */
  verbatim?: boolean
  /** manual | file | url | pdf */
  source: string
  createdAt: number
  updatedAt: number
  isEnabled: boolean
}

export interface ConversationTurn {
  id: string
  question: string
  answer: string
  category: string
  feedback: string
  suggestedAnswer: string
  score: number
  /**
   * 这一轮的回答是不是**中途断掉**的残稿。
   *
   * 三种来源：用户按 Alt+X 静默中止、请求超时/被新提问顶掉、
   * 或服务端 `finish_reason === 'length'` 把答案砍在半句。
   *
   * 残稿绝不能当成「我上一次说过的完整回答」喂回下一轮历史：
   * 模型会以为上一轮已经讲完了，接着半句话往下缝，现场读起来像串了台。
   * 历史渲染里只留题面 + 一句「未采用」，见 `renderHistoryTurn`。
   */
  isTruncated?: boolean
  /**
   * 模拟面试的四维打分（内容 / 结构 / 具体 / 匹配，各 0–25）。
   * 正式面试的 turn 不带评分，为 null；旧数据里没有这个字段也是 null。
   */
  dimensions: MockDimensions | null
  speakerLabel: SpeakerLabel
  /** 截图以 base64 data URL 形式随历史保存 */
  screenshotData?: string | null
  /** 这道题是否命中了知识库（复盘报告用） */
  kbMatched?: boolean
  /** 复盘时是否已一键入库 */
  kbImported?: boolean
  /**
   * 复盘提纲（3 点式：结论 / 动作 / 结果）。
   *
   * 优先取知识库条目自带的 `cuePoints`；没有时导出侧会用
   * `buildAnswerOutline` 从回答正文现抽。老数据没有这个字段，
   * 一律按「现抽」处理。
   */
  cuePoints?: string[] | null
  /** 影子模式：ASR 疑似错词（只记录，原文未改） */
  shadowCorrection?: { original: string; corrected: string } | null
  /**
   * 被热键重答覆盖掉的旧答案（最多保留 1 条）。
   * 覆盖不新增 turn，旧版留在这里供复盘与导出对照。
   */
  supersededAnswers?: string[]
  /**
   * 候选人**真实说出口**的内容（双轨事实的 B 侧）。
   *
   * 为什么必须与 `answer` 分开存（2026-11-11 真实场次）：
   * `answer` 是 AI 建议的稿子，候选人照着念还好；一旦临场改口（建议聊微信、
   * 他嘴瓢聊了 Codex），下一句追问就是冲着 Codex 去的。而系统只认得那份建议稿，
   * 于是继续按微信往下答 —— 屏幕上的东西和嘴上的东西彻底分裂，一个字都念不了。
   *
   * 三个来源见 `truthSource`。为空表示「没有采集到实际口述」，
   * 此时一切行为与旧版完全一致。
   */
  actualSpokenAnswer?: string
  /**
   * 事实源标记。
   *  - `ai_assumed`（默认）：候选人照念 AI 建议稿，没有独立口述证据；
   *  - `mic_captured`：麦克风/系统回环采到了候选人自己说的话；
   *  - `manual_override`：候选人用 Alt+E 手动纠正过。
   */
  truthSource?: 'ai_assumed' | 'mic_captured' | 'manual_override'
  /** 模拟面试单题重答时留存的历史成绩，便于复盘涨跌对比（B1-5） */
  previousScore?: number
  createdAt: number
}

export interface InterviewSession {
  id: string
  title: string
  role: string
  context: string
  activeKBIds: string[]
  kind: InterviewSessionKind
  overallScore: number
  summaryFeedback: string
  strengthsText: string
  improvementsText: string
  /** Goal 岗位空间关联（B1-3，向后兼容旧数据） */
  company?: string
  goalId?: string
  roundLabel?: string
  inheritPriorMemory?: boolean
  inheritRounds?: number
  /** 被说话人判定忽略的候选人自述（主路麦克风时才会产生） */
  candidateTranscripts?: Array<{ text: string; speaker: 'candidate'; at: number }>
  startedAt: number
  endedAt?: number | null
  updatedAt: number
  turns: ConversationTurn[]
}

/* ============================ V3 备战闭环类型 ============================ */

export interface HrHardFacts {
  expectedSalaryRange: string
  salaryFloorNote: string
  earliestStartDate: string
  leavingReason: string
  otherOffersStatus: string
  cityPreference: string
  updatedAt: number
}

export interface StarStory {
  id: string
  title: string
  tags: string[]
  situation: string
  task: string
  action: string
  result: string
  updatedAt: number
}

export interface InterviewGoal {
  id: string
  company: string
  role: string
  inheritRounds: number
  notes?: string
  createdAt: number
  updatedAt: number
}

export interface QaImportCandidate {
  id: string
  question: string
  answer: string
  duplicateMatch?: {
    kbId: string
    kbName: string
    entryId: string
    entryTitle: string
    similarity: number
  } | null
}

export type QaImportAction = 'skip' | 'overwrite' | 'keep'

/* ============================ AI 服务商 ============================ */

export type AIProvider = 'ollama' | 'volcano' | 'claude' | 'openai' | 'deepseek' | 'gemini'

export const AI_PROVIDER_ORDER: AIProvider[] = [
  'ollama',
  'deepseek',
  'openai',
  'claude',
  'gemini',
  'volcano'
]

export interface ProviderMeta {
  id: AIProvider
  label: string
  shortLabel: string
  defaultURL: string
  defaultModel: string
  models: string[]
  help: string
  /** 是否必须填写 API Key */
  requiresKey: boolean
  /**
   * 该服务商是否**存在**支持图片输入的模型。
   * 具体模型能否看图请用 modelSupportsVision(provider, model)，不要直接读这个字段。
   */
  supportsVision: boolean
}

export interface APIConfig {
  provider: AIProvider
  apiURL: string
  apiKey: string
  model: string
}

/* ============================ 语音识别 ============================ */

export type ASRProvider = 'volcano' | 'whisper'
export type AudioSource = 'microphone' | 'system' | 'mute'

export interface VolcanoASRConfig {
  appId: string
  accessToken: string
  /**
   * 新版控制台的 API Key（对应请求头 `X-Api-Key`）。
   *
   * 与 appId/accessToken 是**两套并行的鉴权方式**，二选一即可：
   *  - 新版控制台「快捷 API 接入 → 获取 API Key」签发，只需这一个值；
   *  - 旧版控制台「应用管理」里的 App ID + Access Token。
   *
   * ⚠️ 实测踩过的坑：从新控制台开通的服务，授权只认 API Key。
   * 用旧版 App ID + Access Token 去打，即使控制台显示「已开通」，
   * 服务端仍返回 `load grant: requested grant not found in SaaS storage`。
   * 所以 apiKey 非空时优先生效。
   */
  apiKey: string
  resourceId: string
  language: string
  /** ASR 热词，已在主进程按 token 预算截断过 */
  hotwords: string[]
  /**
   * 误听纠正（服务端 correct_words，精确替换），已与热词共享预算截断过。
   * 纠正词修的是「发音跑偏」——热词提示救不了的那类错误。
   */
  corrections: Array<{ from: string; to: string }>
  /** 实验性：音频帧跳过 gzip，直接以 COMPRESSION_NONE (0x00) 发送原始 PCM */
  disableGzip?: boolean
}

export interface WhisperASRConfig {
  apiURL: string
  apiKey: string
  model: string
  language: string
  /** ASR 热词，会拼进 initial_prompt */
  hotwords: string[]
}

/* ============================ 设置 ============================ */

export interface AppSettings {
  language: 'zh' | 'en'
  theme: 'light' | 'dark' | 'system'
  dataDir: string
  /** 全局模型配置：当前生效的服务商 */
  apiProvider: AIProvider
  /** 各服务商独立保存的地址 / 模型 */
  apiURLs: Record<string, string>
  apiModels: Record<string, string>
  /** 主模型限流/故障/首字超时后自动切换的备用服务商（最多 2 个，按顺序尝试） */
  fallbackProviders?: AIProvider[]
  /** 仅当配置了备用服务商时生效的首字超时切换阈值（ms，0 表示关闭） */
  fallbackFirstTokenTimeoutMs?: number
  /** 语音识别 */
  asrProvider: ASRProvider
  asrLanguage: string
  volcanoResourceId: string
  /** 实验性：火山 ASR 音频帧关闭 gzip 压缩（默认 false） */
  volcanoDisableGzip?: boolean
  /** 截图 */
  screenshotShortcut: string
  screenshotMode: 'preset' | 'manual'
  screenshotRegion: { x: number; y: number; width: number; height: number } | null
  /** 语音源全局快捷键（提示板不抢焦点收不到键盘，只能是全局热键） */
  asrShortcuts: { microphone: string; system: string; mute: string }
  /** 悬浮板 */
  hiddenFromScreenCapture: boolean
  /** 戴耳机场景下按双路能量忽略候选人自己的声音（v0，默认关闭） */
  speakerGating: boolean
  /**
   * 双通道旁听：系统音频照常走主路，另开一路麦克风只收集候选人自己的话。
   *
   * 收集到的文本**不触发回答、不落库**，只作为内存上下文供「那个项目」
   * 这类追问的指代消解。默认关闭：它要多开一条 ASR 会话与一个麦克风流，
   * 用户明确需要追问接话时才值得付出这份开销。
   */
  captureCandidateAnswerContext: boolean
  /**
   * 自答内容过滤档位：按字面证据（第一人称叙述 / 讲故事连接词 / 复述屏幕建议）
   * 丢弃「候选人在自己回答」的转写。
   *
   * 与 `speakerGating` **并联且独立**：那个靠双路电平与声纹判「谁在说」，
   * 这个只看文本判「说的是什么」。笔记本内置麦、外放、蓝牙下电平会失灵，
   * 但「我负责…」「然后我们用了…」这种字面证据不会失灵——这正是原版
   * 声纹之外还要叠内容过滤的原因（声纹承认自己会漏）。
   *
   * 默认 `standard`：只丢答案证据明显压过问题证据的句子，
   * 中性片段（「你上一个项目」，可能是被 ASR 切开的半句问题）一律放过。
   */
  answerFilterLevel: AnswerFilterLevel
  /** 实验性：精确匹配未命中时用 BM25 兜底（默认关闭） */
  enableBM25: boolean
  /** 实验性：启用 SQLite FTS5 持久化索引通道（默认 false，双轨评估用） */
  kbFts5Enabled?: boolean
  /**
   * 大库自动检索：库体量（条目数或总字数）越过阈值时只注入最相关的几条。
   *
   * 默认关闭。为什么不是默认开：小库下整库进静态前缀的 KV 缓存命中率是 98.4%
   * （2026-11-27 实测），比检索化的 71.7% 更省；而且整库时模型看到的是全部资料，
   * 不存在「检索选错条目」的风险。只有库大到整库装不进提示词预算（30 条 × 1500 字
   * 就会顶到 60000 字符上限）时，检索才真正划算——那种规模下用户自己会感知到
   * 「资料没被用上」，可以主动打开这个开关。
   */
  kbRetrievalEnabled: boolean
  /**
   * 答案生成温度（0–2）。默认 0.7，见 shared/answerSampling。
   *
   * 只影响采样，不动提示词、知识库与评分口径 —— 想复现「同一份答案」就调到 0。
   * 环境变量 `IA_ANSWER_TEMPERATURE` 优先级更高，仅用于 A/B 与回归测试。
   */
  answerTemperature: number
  /**
   * 仅答案模式：提示词只给可念的答案，渲染层剥掉斜体解释段。
   * 默认关闭 —— 默认行为仍是「带机制解析」，用户手动开。
   */
  answerOnlyMode: boolean
  /**
   * 提示板兼容模式：关闭透明窗口，改用普通不透明窗口。
   *
   * 透明窗口在 Windows 上走的是分层窗口 + 透明像素命中测试这条特殊路径，
   * 在部分显卡/驱动状态（尤其是 DWM 出过问题之后）下会**整个窗口收不到鼠标事件**
   * —— 表现就是提示板看得见、tooltip 也出得来，但点任何按钮都没反应。
   * 不透明窗口走普通窗口路径，不受影响。出现「按键点击无响应」时打开它并重启应用。
   */
  overlayOpaque: boolean
  /**
   * 提示板是否始终置顶。
   *
   * 必须持久化：窗口模块里的默认值是 true，用户取消置顶后如果不落库，
   * 重启又会变回置顶，看起来就像「这个开关没保存」。
   */
  overlayPinned: boolean
  /** @deprecated v2.0.27 起改用 overlayBodyFontSize / overlayTitleFontSize，仅作旧配置兜底 */
  overlayFontSize: number
  /** 提示板「问题标题」字号（px）。默认 14：题目只用来定位，不抢正文风头 */
  overlayTitleFontSize: number
  /** 提示板「正文」字号（px）。默认 18：提词器场景要能一眼看清 */
  overlayBodyFontSize: number
  overlayOpacity: number
  /** 提示板展开态的宽高，用户拖动手柄缩放后记住，下次启动恢复 */
  overlayWidth: number
  overlayHeight: number
  /**
   * 提示板底色（HEX，如 #000000）。
   *
   * 与 `overlayOpacity` 叠加：底色只决定色调，透明度仍由那一条控制。
   */
  overlayBgColor: string
  /** 提示板正文色（HEX，如 #FFFFFF） */
  overlayTextColor: string
  /**
   * 显示强度（0–1）：与 `overlayOpacity` 相乘，用来「把提示板再压淡一点」
   * 而不改用户已调好的基础不透明度。**0 = 完全不渲染**（面试共享屏幕时抹掉整块面板）。
   */
  overlayVisibility: number
  /**
   * 闲置淡出秒数：0 = 关闭（默认）。到点后压到 15% 显示强度，
   * 鼠标移动或新答案进来立即恢复；流式输出期间不淡。
   */
  overlayAutoHideSeconds: number
  /** 静音判定时长（秒），对应原版 silenceDurationSeconds */
  silenceDurationSeconds: number
  /**
   * ASR 热词（术语表），一行一条。
   * 支持 `中文=English` 或 `中文 | English` 对照写法，两边会各自成为热词。
   */
  hotwords: string
  /**
   * 误听纠正表，一行一条 `误听词=正确词`。
   * 与热词共享 100 token 预算且优先级更高：热词是发音层面的「提示」，
   * 纠正词是识别结果上的「替换」，能修发音完全跑偏的词（如英文专名被听成中文）。
   */
  asrCorrections: string
  /**
   * 公司调研用的搜索服务商。
   *
   * `off` 表示不联网——此时「公司调研」只能抓用户手填的官网 URL。
   * 搜索**不进答题链路**，只在这里用：真实数据（254 个去重问题）里
   * 真正需要联网的只有 1–3 个，而加一次搜索会让首字延迟从 697ms 翻到 1.1–2s。
   */
  searchProvider: SearchProvider
}

/* ============================ 运行时状态 ============================ */

export interface AsrStatusEvent {
  state: 'idle' | 'connecting' | 'listening' | 'error'
  message: string
  partialText?: string
}

export interface AsrResultEvent {
  text: string
  isFinal: boolean
}

export interface StreamChunkEvent {
  requestId: string
  token: string
}

export interface StreamDoneEvent {
  requestId: string
  text: string
  error?: string
}
