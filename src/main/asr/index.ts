import { buildWhisperPrompt } from '../../shared/hotwords'
import { isFillerOnly } from '../../shared/filler'
import { classifyUtterance } from '../../shared/utterances'
import {
  CandidateContextBuffer,
  ECHO_REFERENCE_WINDOW,
  isLikelyEcho
} from './candidateContext'
import { DEFAULT_SPEAKER_GATING, type EnergySpeaker } from '../../shared/speakerGate'
import { DEFAULT_SENSITIVITY, decideSpeaker } from '../../shared/speakerVerifier'
import {
  DEFAULT_ANSWER_FILTER_LEVEL,
  shouldDropAsAnswer,
  type AnswerFilterLevel
} from '../../shared/answerIntent'
import type {
  ASRProvider,
  AsrStatusEvent,
  AudioSource,
  VolcanoASRConfig,
  WhisperASRConfig
} from '../../shared/types'
import { VolcanoASREngine, testVolcanoConnection } from './volcano'

/**
 * 语音识别管理器。
 *
 * 音频由渲染进程采集并重采样为 16kHz / 单声道 / PCM16 后，经 IPC 送到这里。
 * 主进程负责 VAD 状态机、服务商分发与结果回传。
 */

export interface AsrManagerEvents {
  onStatus: (event: AsrStatusEvent) => void
  /** 一句已定稿的文本 */
  onUtterance: (text: string) => void
  /** 音频电平 0..1，用于提示板波形 */
  onLevel: (level: number) => void
  /** 被内容门槛拦下的转写，仅用于诊断 */
  onDropped?: (text: string, reason: string) => void
  /** 被说话人判定为候选人的转写：静默留档，不触发模型 */
  onCandidate?: (text: string) => void
  /**
   * 语音作答（模拟面试口述）定稿的一句。
   *
   * 与 `onUtterance` 完全分开：那条链路的出口会触发模型生成答案，
   * 而这里只是把用户自己说的话转成文字填进输入框，一个字都不该发问。
   */
  onDictation?: (text: string) => void
  /** 每次判定都回报一次（真机验收靠它取证） */
  onSpeaker?: (speaker: EnergySpeaker, text: string, db: { micDb: number; systemDb: number }) => void
  /** 弱网丢帧等非致命告警（限频回调，供提示板轻量提醒） */
  onWarning?: (droppedCount: number, message: string) => void
}

const SAMPLE_RATE = 16_000
const CHUNK_SECONDS = 0.2
const CHUNK_BYTES = SAMPLE_RATE * CHUNK_SECONDS * 2 // Int16

/**
 * 固定步长分块累加器：复用内部 Buffer 游标，避免每帧音频触发 Buffer.concat + subarray 分配。
 */
class ChunkAccumulator {
  private buf: Buffer
  private filled = 0

  constructor(private readonly chunkBytes: number) {
    this.buf = Buffer.allocUnsafe(chunkBytes * 2)
  }

  push(pcm: Buffer, onChunk: (chunk: Buffer) => void): void {
    let offset = 0
    while (offset < pcm.length) {
      const need = this.chunkBytes - this.filled
      const take = Math.min(need, pcm.length - offset)
      pcm.copy(this.buf, this.filled, offset, offset + take)
      this.filled += take
      offset += take
      if (this.filled === this.chunkBytes) {
        const chunk = Buffer.from(this.buf.subarray(0, this.chunkBytes))
        this.filled = 0
        onChunk(chunk)
      }
    }
  }

  reset(): void {
    this.filled = 0
  }
}

/** 计算 PCM16 数据的 RMS —— 对应原版 `rmsInt16` */
function rmsInt16(data: Buffer): number {
  const sampleCount = Math.floor(data.length / 2)
  if (sampleCount === 0) return 0
  let sum = 0
  for (let i = 0; i < sampleCount; i += 1) {
    const sample = data.readInt16LE(i * 2)
    sum += sample * sample
  }
  return Math.sqrt(sum / sampleCount)
}

/** 把 16k 单声道 PCM16 包装成 WAV（Whisper 上传需要） */
function pcmToWav(pcm: Buffer): Buffer {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // mono
  header.writeUInt32LE(SAMPLE_RATE, 24)
  header.writeUInt32LE(SAMPLE_RATE * 2, 28) // byte rate
  header.writeUInt16LE(2, 32) // block align
  header.writeUInt16LE(16, 34) // bits per sample
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

/**
 * 把火山的原始错误翻成人话。
 *
 * 典型例子：45000081 = 服务器在时限内没等到下一个音频包，主动结束了会话。
 * 常见诱因是「连上了识别服务但音频还没开始送」，多数情况**再点一次**就能恢复。
 */
function friendlyAsrError(message: string): string {
  if (
    message.includes('45000081') ||
    message.includes('Timed out waiting for the next audio packet')
  ) {
    return (
      '语音服务器在时限内没等到音频，本次识别已自动结束。' +
      '重新点一下「麦克风」或「系统音频」即可继续；若反复出现，' +
      '请确认系统里确实有声音，以及系统设置里允许本应用使用麦克风。'
    )
  }
  return message
}

export class AsrManager {
  private events: AsrManagerEvents
  private provider: ASRProvider = 'volcano'
  private audioSource: AudioSource = 'microphone'
  private volcano: VolcanoASREngine | null = null

  /** 累积的音频，攒满一个 chunk 再处理 */
  private pending = new ChunkAccumulator(CHUNK_BYTES)
  /** Whisper 模式下累积待识别的一整段 */
  private whisperSegment: Buffer[] = []
  private whisperSilenceMs = 0
  private whisperHasVoice = false

  private running = false
  /**
   * 生命周期序号。每 start / stop 各 +1。
   *
   * 用来识别「await connect() 期间用户已经按了静音」这种竞态：
   * 那时 `running` 还是 false，`stop()` 会直接早退，于是连接成功后
   * 会留下一个连着却永远收不到音频的引擎（服务端超时后才报错）。
   */
  private lifecycle = 0
  private silenceDurationSeconds = 8
  private silenceMs = 0
  private noiseFloor = 0
  private level = 0
  private speaking = false
  /** 说话人门控 v0：麦克风明显高于系统回环时静默；关闭后完全退回内容门槛 */
  private speakerGating = DEFAULT_SPEAKER_GATING
  private speakerSensitivity = DEFAULT_SENSITIVITY
  /**
   * 自答内容过滤档位。与 `speakerGating` 完全独立：那个靠电平/声纹判「谁在说」，
   * 这个只看文本判「说的是什么」。电平在笔记本内置麦、外放、蓝牙下会失灵，
   * 字面证据不会 —— 所以两层是并联的，任一判成 candidate 就丢。
   */
  private answerFilterLevel: AnswerFilterLevel = DEFAULT_ANSWER_FILTER_LEVEL
  private energy: { micDb: number; systemDb: number; at: number } | null = null
  /**
   * 最近一轮的问答文本，只用于回答「这句是不是候选人在复述」。
   *
   * 不放在这里也能判（纯电平），但外放/蓝牙下两路都高、差值小，
   * 纯电平必然掉进 unknown；有了文本重叠才能把「念我们刚给的答案」认出来。
   */
  private answerContext: { lastAnswer?: string; lastQuestion?: string } = {}

  /**
   * 旁听通道（候选人麦克风）。
   *
   * 独立于主引擎的第二条火山会话：主路听面试官，旁听路只听候选人自己。
   * 旁听结果**永远不经过 `emitUtterance`** —— 不触发回答、不落库，
   * 只进 `candidateBuffer` 供提示词组装时取用。
   */
  private candidateEngine: VolcanoASREngine | null = null
  private candidateLifecycle = 0
  private candidatePending = new ChunkAccumulator(CHUNK_BYTES)
  private candidateBuffer = new CandidateContextBuffer()
  /** 用户是否要求开启旁听；主路 stop 后保留意图，重新开麦时自动恢复 */
  private candidateWanted = false
  /** 最近几条主路（系统音频）定稿文本，只用于判旁听回声 */
  private recentSystemTexts: string[] = []
  /** 上一次 start 的火山配置：旁听通道共用同一份凭证 */
  private lastVolcanoConfig: VolcanoASRConfig | null = null

  /**
   * 语音作答通道（模拟面试口述）。
   *
   * 第三条独立会话，只在「模拟面试」页面里开启：听的是候选人自己的麦克风，
   * 定稿文本通过 `onDictation` 回渲染端填进答题框。
   *
   * 为什么不能复用主路：主路一旦跑起来，每句定稿都会触发一次模型生成——
   * 在模拟面试里那是「AI 替你答」，与这个页面的语义正好相反。
   * 也不能复用旁听路：旁听路永远不向界面回传文本，它就是设计成静默的。
   */
  private dictationEngine: VolcanoASREngine | null = null
  private dictationLifecycle = 0
  private dictationPending = new ChunkAccumulator(CHUNK_BYTES)
  /** 用户是否要求口述；主路 stop 后保留意图，重新开麦时自动恢复 */
  private dictationWanted = false
  /**
   * 口述通道的 Whisper 分段状态。
   *
   * 火山是流式、自带断句；Whisper 只能自己攒一段再上传。两套状态分开存，
   * 免得和主路的 `whisperSegment` 互相污染 —— 主路可能在听系统音频，
   * 口述在听麦克风，混在一起会把人声和面试官的声音拼成一段。
   */
  private dictationWhisperSegment: Buffer[] = []
  private dictationWhisperBytes = 0
  private dictationWhisperSilenceMs = 0
  private dictationWhisperVoice = false
  /** 口述通道用哪个服务商：取主路当前选择，但不受主路运行状态影响 */
  private dictationProvider: ASRProvider = 'volcano'

  constructor(events: AsrManagerEvents) {
    this.events = events
  }

  get isRunning(): boolean {
    return this.running
  }

  setSpeakerGating(enabled: boolean): void {
    this.speakerGating = enabled
  }

  /** 灵敏度 0..1：越大越"敢判"，两个阈值同步下调（默认 0.5 不平移） */
  setSpeakerSensitivity(sensitivity: number): void {
    this.speakerSensitivity = sensitivity
  }

  /**
   * 自答内容过滤档位（off / relaxed / standard / strict）。
   * 与 `setSpeakerGating` 互不影响：关掉电平门控后，内容过滤仍然生效。
   */
  setAnswerFilterLevel(level: AnswerFilterLevel): void {
    this.answerFilterLevel = level
  }

  /**
   * 更新「最近一轮问答」。只影响说话人判定里的文本证据，不改动 ASR 流程。
   * 传空串等价于清空，用于新一轮面试开始时把上一场的答案忘掉。
   */
  setAnswerContext(context: { lastAnswer?: string; lastQuestion?: string }): void {
    this.answerContext = context
  }

  /* --------------------------- 旁听通道（候选人） --------------------------- */

  /**
   * 开关旁听通道。
   *
   * 只有「主路是系统音频 + 火山识别 + 正在跑」三个条件同时成立才真的连第二条
   * 会话：麦克风主路时主路本身就在听候选人，再开一条只是白烧一份并发配额。
   *
   * 返回是否真的连上；调用方（IPC）只把它写进诊断日志，不阻塞界面。
   */
  async setCandidateContextEnabled(
    enabled: boolean,
    volcano?: VolcanoASRConfig
  ): Promise<boolean> {
    this.candidateWanted = enabled
    if (volcano) this.lastVolcanoConfig = volcano

    if (!enabled) {
      this.stopCandidateEngine()
      // 关掉即遗忘：用户关开关的语义是「别再拿我刚才说的话去拼提示词」
      this.candidateBuffer.clear()
      return false
    }

    const eligible =
      this.running && this.audioSource === 'system' && this.provider === 'volcano'
    if (!eligible) {
      this.stopCandidateEngine()
      return false
    }
    return this.startCandidateEngine(volcano ?? this.lastVolcanoConfig)
  }

  /** 旁听通道当前是否有一条活着的会话 */
  get isCandidateContextActive(): boolean {
    return this.candidateEngine?.isConnected === true
  }

  /**
   * 取旁听上下文（提示词组装用）。
   *
   * 读的时候再判一次回声：写入时判过，但系统音频可能在旁听定稿之后才定稿，
   * 那一瞬间的先后顺序会让「当时还不存在的参照文本」漏检。
   */
  getCandidateContextEntries(): string[] {
    return this.candidateBuffer
      .snapshot()
      .filter((text) => !isLikelyEcho(text, this.recentSystemTexts))
  }

  clearCandidateContext(): void {
    this.candidateBuffer.clear()
  }

  /** 接收旁听通道的 16k / 单声道 / PCM16 音频 */
  pushCandidateAudio(pcm: Buffer): void {
    if (!this.candidateEngine) return
    this.candidatePending.push(pcm, (chunk) => {
      this.candidateEngine?.sendAudio(chunk)
    })
  }

  private async startCandidateEngine(config: VolcanoASRConfig | null): Promise<boolean> {
    if (!config) return false
    if (this.candidateEngine) return this.candidateEngine.isConnected

    const token = ++this.candidateLifecycle
    const engine = new VolcanoASREngine(config, {
      // 旁听路的状态不往界面广播：用户看到的「正在识别」必须只属于主路
      onStatus: () => {},
      onUtterance: (text) => {
        // 旧引擎的迟到回调没有资格写入新会话
        if (this.candidateEngine !== engine) return
        this.ingestCandidateText(text)
      },
      onDisconnected: () => {
        if (this.candidateEngine !== engine) return
        this.candidateEngine = null
        this.candidatePending.reset()
      }
    })
    engine.audioSource = 'microphone'

    const connected = await engine.connect()
    if (!connected) {
      engine.cleanup()
      return false
    }
    // connect 期间用户可能已关麦/关开关，或有并发 startCandidateEngine 取代了本次连接
    if (token !== this.candidateLifecycle || !this.candidateWanted || !this.running) {
      engine.cleanup()
      return false
    }
    engine.markListening()
    this.candidateEngine = engine
    return true
  }

  private stopCandidateEngine(): void {
    this.candidateLifecycle += 1
    this.candidateEngine?.cleanup()
    this.candidateEngine = null
    this.candidatePending.reset()
  }

  /**
   * 旁听文本入库前过滤。
   *
   * 1. 纯语气词（嗯/对/OK）不进上下文 —— 它们不携带任何指代信息；
   * 2. 与最近几条系统音频高度重合 → 判定为回声（外放时麦克风重复收了
   *    面试官的声音），丢掉。阈值与判据见 `candidateContext.ts`。
   */
  private ingestCandidateText(text: string): void {
    const trimmed = text.trim()
    if (!trimmed) return
    if (isFillerOnly(trimmed)) {
      this.events.onDropped?.(trimmed, '旁听语气词')
      return
    }
    if (isLikelyEcho(trimmed, this.recentSystemTexts)) {
      this.events.onDropped?.(trimmed, '旁听回声')
      return
    }
    this.candidateBuffer.push(trimmed)
  }

  /* ------------------------------ 语音作答（口述） ------------------------------ */

  /**
   * 开/关语音作答通道。
   *
   * 与主路**完全解耦**：模拟面试页可能根本没开主路识别（那里不需要听面试官），
   * 只想要一个麦克风把回答转成文字。所以这里不看 `this.running`。
   *
   * @returns 是否真的连上了火山会话
   */
  async setDictationEnabled(
    enabled: boolean,
    volcano?: VolcanoASRConfig,
    provider?: ASRProvider
  ): Promise<boolean> {
    this.dictationWanted = enabled
    if (volcano) this.lastVolcanoConfig = volcano
    if (provider) this.dictationProvider = provider

    if (!enabled) {
      this.stopDictationEngine()
      this.resetDictationWhisper()
      return false
    }
    this.resetDictationWhisper()
    if (this.dictationProvider === 'whisper') {
      // Whisper 没有长连接：分段、静音判定、上传都在 pushDictationAudio 里做，
      // 「连上」等价于「配置齐了」
      const ready = !!this.whisperConfig?.apiURL?.trim()
      if (!ready) {
        this.events.onStatus({ state: 'error', message: 'Whisper 识别地址为空，请先在设置里填写' })
      }
      return ready
    }
    return this.startDictationEngine(volcano ?? this.lastVolcanoConfig)
  }

  get isDictationActive(): boolean {
    if (this.dictationProvider === 'whisper') {
      return this.dictationWanted && !!this.whisperConfig?.apiURL?.trim()
    }
    return this.dictationEngine?.isConnected === true
  }

  /** 接收语音作答通道的 16k / 单声道 / PCM16 音频 */
  pushDictationAudio(pcm: Buffer): void {
    if (this.dictationProvider === 'whisper') {
      this.handleDictationWhisper(pcm)
      return
    }
    if (!this.dictationEngine) return
    this.dictationPending.push(pcm, (chunk) => {
      this.dictationEngine?.sendAudio(chunk)
    })
  }

  /**
   * 口述通道的 Whisper 分段。
   *
   * 与主路 `handleWhisperChunk` 的差别只有一处：静音判定用固定 1.2 秒，
   * 不读 `silenceDurationSeconds`。那个设置是给「面试官什么时候说完一句」调的，
   * 用户把它改成 20 秒是为了不漏问题，没人希望自己口述的答案憋 20 秒才出字。
   */
  private handleDictationWhisper(pcm: Buffer): void {
    if (!this.dictationWanted || !this.whisperConfig) return
    this.dictationWhisperSegment.push(pcm)
    this.dictationWhisperBytes += pcm.length
    const rms = rmsInt16(pcm)
    const threshold = Math.max(55, this.noiseFloor * 1.6)

    if (rms > threshold) {
      this.dictationWhisperVoice = true
      this.dictationWhisperSilenceMs = 0
      return
    }
    if (!this.dictationWhisperVoice) {
      // 还没听到人声：按队首裁剪只留最近约 0.5 秒，避免静音期每 200ms 做 Buffer.concat
      const keep = SAMPLE_RATE * 0.5 * 2
      while (this.dictationWhisperBytes > keep && this.dictationWhisperSegment.length > 1) {
        const first = this.dictationWhisperSegment[0]
        if (this.dictationWhisperBytes - first.length < keep) break
        this.dictationWhisperSegment.shift()
        this.dictationWhisperBytes -= first.length
      }
      if (this.dictationWhisperBytes > keep && this.dictationWhisperSegment.length === 1) {
        const only = this.dictationWhisperSegment[0]
        this.dictationWhisperSegment[0] = only.subarray(only.length - keep)
        this.dictationWhisperBytes = keep
      }
      return
    }
    this.dictationWhisperSilenceMs += CHUNK_SECONDS * 1000
    if (this.dictationWhisperSilenceMs >= 1200) {
      void this.flushDictationWhisper()
    }
  }

  private resetDictationWhisper(): void {
    this.dictationWhisperSegment = []
    this.dictationWhisperBytes = 0
    this.dictationWhisperSilenceMs = 0
    this.dictationWhisperVoice = false
  }

  private async flushDictationWhisper(): Promise<void> {
    const segments = this.dictationWhisperSegment
    const config = this.whisperConfig
    this.resetDictationWhisper()
    if (segments.length === 0 || !config) return

    const pcm = Buffer.concat(segments)
    // 少于 0.4 秒的片段基本是噪声
    if (pcm.length < SAMPLE_RATE * 0.4 * 2) return

    try {
      const text = await transcribeWithWhisper(pcmToWav(pcm), config)
      if (!this.dictationWanted) return
      if (text) this.emitDictation(text)
    } catch (error) {
      if (!this.dictationWanted) return
      this.events.onStatus({
        state: 'error',
        message:
          error instanceof Error ? `语音作答识别失败：${error.message}` : '语音作答识别失败'
      })
    }
  }

  private async startDictationEngine(config: VolcanoASRConfig | null): Promise<boolean> {
    if (!config) return false
    if (this.dictationEngine) return this.dictationEngine.isConnected

    const token = ++this.dictationLifecycle
    const engine = new VolcanoASREngine(config, {
      // 状态不外广播：主路与口述可能同时活着，界面上的「正在识别」只能有一条来源
      onStatus: () => {},
      onUtterance: (text) => {
        if (this.dictationEngine !== engine) return
        this.emitDictation(text)
      },
      onDisconnected: () => {
        if (this.dictationEngine !== engine) return
        this.dictationEngine = null
        this.dictationPending.reset()
      }
    })
    engine.audioSource = 'microphone'

    const connected = await engine.connect()
    if (!connected) {
      engine.cleanup()
      return false
    }
    // connect 期间用户可能已关麦，或有并发 startDictationEngine 取代了本次连接
    if (token !== this.dictationLifecycle || !this.dictationWanted) {
      engine.cleanup()
      return false
    }
    engine.markListening()
    this.dictationEngine = engine
    return true
  }

  private stopDictationEngine(): void {
    this.dictationLifecycle += 1
    this.dictationEngine?.cleanup()
    this.dictationEngine = null
    this.dictationPending.reset()
  }

  /**
   * 口述定稿出口。
   *
   * 只拦纯语气词：用户在答题框里口述时，「嗯」「对」既不构成句子，
   * 追加进去反而要在编辑框里手动删。内容层过滤（判「这是不是候选人在答」）
   * 在这里**绝不能开** —— 口述的全部内容就是候选人在答。
   */
  private emitDictation(text: string): void {
    const trimmed = String(text ?? '').trim()
    if (!trimmed) return
    if (isFillerOnly(trimmed)) {
      this.events.onDropped?.(trimmed, '口述语气词')
      return
    }
    this.events.onDictation?.(trimmed)
  }

  /** 渲染端每 250ms 推一次双路电平；超过 3 秒的旧数据不参与判定 */
  setEnergySnapshot(snapshot: { micDb: number; systemDb: number }): void {
    this.energy = { ...snapshot, at: Date.now() }
  }

  /**
   * 上一次广播过的状态（`state|message|partialText`）。
   *
   * 未说话时 `updateVolcanoStatus()` 每个音频块（200ms）都会走一遍「正在识别…」分支，
   * 文案完全一样却每 200ms 广播一次 —— 提示板随之每秒重渲染约 5 次，
   * 开一场长会就是白烧 CPU 和电池。这里做**连续去重**：与上一次完全相同就不发。
   *
   * 只去重「连续相同」，所以中间出现过别的状态后，同样的文案仍会照常发出，
   * 不会把「重新回到监听态」这类真实状态变化吃掉。
   */
  private lastStatusKey: string | null = null

  /** 广播识别状态，过滤掉与上一次完全相同的重复状态 */
  private emitStatus(event: AsrStatusEvent): void {
    const key = `${event.state}|${event.message}|${event.partialText ?? ''}`
    if (key === this.lastStatusKey) return
    this.lastStatusKey = key
    this.events.onStatus(event)
  }

  /**
   * 所有定稿文本的**唯一出口**。
   *
   * 为什么放在主进程而不是渲染层：ASR 只有这一个出口，提示板和主窗口都走它。
   * 在源头丢掉语气词，历史库、recentTurns、token 消耗全部干净；放在渲染层
   * 只能救提示板，而且每个窗口都要各写一遍。
   *
   * 真实场次（2026-10-18）里 96 条转写有 24 条是「嗯 / 对 / OK」，每条都触发了
   * 一整段回答。这里按内容门槛拦下，只把诊断信息回传，不再往下走。
   */
  private emitUtterance(text: string): void {
    /**
     * 语气词闸（P0-2）：先于一切判定。
     *
     * 「嗯」「对」「OK」既不是问题也不是答案，放进去只会触发一次无意义的生成。
     * 放在最前面还有个好处：它不消耗说话人判定的证据窗口，也不会被
     * 「候选人复述」误分类成 candidate 而写进候选留档。
     */
    if (isFillerOnly(text)) {
      this.events.onDropped?.(text, '语气词')
      return
    }

    const verdict = classifyUtterance(text)
    if (verdict.action === 'drop') {
      this.events.onDropped?.(text, verdict.reason)
      return
    }

    /**
     * 说话人门控：先能量、再文本证据。
     *
     * v0 只看双路电平，外放/蓝牙下两路都高、差值小 → unknown → 照常往下走，
     * 于是「候选人自己复述我们的答案」会被当成新问题再答一遍。
     * 现在把最近一轮的问答文本一起交给判定：与上一轮答案高度重合就是回声，
     * 属于硬证据，优先于分数。没有文本线索时行为与 v0 完全一致。
     */
    let speakerVerdict: 'candidate' | 'interviewer' | 'unknown' = 'unknown'
    if (this.speakerGating && this.energy && Date.now() - this.energy.at < 3000) {
      const decision = decideSpeaker(
        {
          micDb: this.energy.micDb,
          systemDb: this.energy.systemDb,
          utterance: text,
          lastAnswer: this.answerContext.lastAnswer,
          lastQuestion: this.answerContext.lastQuestion
        },
        this.speakerSensitivity
      )
      this.events.onSpeaker?.(decision.verdict, text, {
        micDb: this.energy.micDb,
        systemDb: this.energy.systemDb
      })
      speakerVerdict = decision.verdict
      if (decision.verdict === 'candidate') {
        this.events.onCandidate?.(text)
        this.events.onDropped?.(text, decision.echoVeto ? '候选人复述' : '候选人说话')
        return
      }
    }

    /**
     * 内容层（第二道闸）：只按字面证据判「这句是候选人在答」。
     *
     * 为什么必须独立于上面那道：`speakerGating` 默认关闭，且它的输入是双路电平，
     * 笔记本内置麦（麦克风与扬声器共用一路）、外放、部分蓝牙设备下读数会失真；
     * 声纹也承认自己会漏。而「我负责…」「然后我们用了 Redis」这类第一人称叙述
     * 是**与设备无关**的硬证据，任何采集条件下都成立。
     *
     * 声纹判成 interviewer 时门槛自动加 1.5（`INTERVIEWER_LABEL_BONUS`），
     * 内容层要拿出更硬的答案特征才敢推翻它 —— 声纹仍然是一等公民。
     */
    if (this.answerFilterLevel !== 'off') {
      const intent = shouldDropAsAnswer({
        text,
        currentAnswer: this.answerContext.lastAnswer,
        speaker: speakerVerdict,
        level: this.answerFilterLevel
      })
      if (intent.drop) {
        this.events.onCandidate?.(text)
        this.events.onDropped?.(text, '候选人在回答')
        return
      }
    }

    // 主路定稿 = 面试官这句话的正式文本，旁听回声比对以它为参照
    this.recentSystemTexts.push(text)
    if (this.recentSystemTexts.length > ECHO_REFERENCE_WINDOW) {
      this.recentSystemTexts.shift()
    }

    this.events.onUtterance(text)
  }

  /* ------------------------------ 生命周期 ------------------------------ */

  async start(params: {
    provider: ASRProvider
    audioSource: AudioSource
    volcano: VolcanoASRConfig
    silenceDurationSeconds: number
  }): Promise<boolean> {
    if (this.running) {
      /**
       * 已经在跑 —— 但要先做一次**健康检查**。
       *
       * 服务端超时（45000081）、网络抖动、提示板窗口重建，都会让火山连接断掉，
       * 而 `running` 只有在 `stop()` 里才会置 false。如果这里无脑 `return true`，
       * 用户「再点一次麦克风」就变成了空操作：界面显示正在录音，却永远不出字。
       *
       * 因此：引擎已掉线时，先把这一轮收尾（等价于 stop），再往下走重连流程。
       */
      const alive = this.provider === 'volcano' ? this.volcano?.isConnected === true : true
      if (alive) return true
      this.teardownRunningState()
    }

    const token = ++this.lifecycle
    this.provider = params.provider
    this.audioSource = params.audioSource
    this.lastVolcanoConfig = params.volcano
    // 新一轮 = 新会话：上一场的自述不该继续参与指代理解
    this.candidateBuffer.clear()
    this.recentSystemTexts = []
    this.silenceDurationSeconds = params.silenceDurationSeconds
    this.pending.reset()
    this.whisperSegment = []
    this.whisperSilenceMs = 0
    this.whisperHasVoice = false
    this.silenceMs = 0
    this.noiseFloor = 0
    // 新一轮识别的首个状态必须发出去，不能被上一轮的缓存吃掉
    this.lastStatusKey = null

    if (params.provider === 'volcano') {
      const engine = new VolcanoASREngine(params.volcano, {
        onStatus: (state, message, partialText) => {
          this.emitStatus({
            state,
            // 火山的原始报错是一段英文 JSON，面试现场根本没法读；
            // 这里翻成人话并给出下一步动作
            message: state === 'error' ? friendlyAsrError(message) : message,
            partialText
          })
        },
        onUtterance: (text) => this.emitUtterance(text),
        /**
         * 引擎掉线：复位「正在识别」，让下一次点击语音源能真正重连。
         *
         * 必须校验 `this.volcano === engine` —— 旧引擎的 close 事件有可能在
         * 新会话已经建立之后才到达（比如重连很快），那时它没有资格关掉新会话。
         */
        onDisconnected: () => {
          if (this.volcano !== engine) return
          // 只复位状态，**不要**再发一条 idle —— 否则刚报的「已断开」会被立刻
          // 覆盖成空状态，用户看不到原因。错误状态留在界面上，直到他重新开启。
          this.teardownRunningState()
        },
        onPacketDrop: (droppedCount, reason) => {
          if (this.volcano !== engine) return
          this.events.onWarning?.(
            droppedCount,
            `网络较慢，已跳过 ${droppedCount} 帧过时音频（${reason}）`
          )
        }
      })
      engine.audioSource = params.audioSource
      const ok = await engine.connect()
      if (!ok) {
        engine.cleanup()
        return false
      }
      // connect 期间用户已经按了静音（或又发起了新的 start）：这次连接作废
      if (token !== this.lifecycle) {
        engine.cleanup()
        return false
      }
      engine.markListening()
      this.volcano = engine
    } else {
      this.emitStatus({ state: 'listening', message: '🎙 正在用 Whisper 识别…' })
    }

    this.running = true
    return true
  }

  stop(): void {
    /**
     * 生命周期序号无条件 +1。
     *
     * 即使此刻 `running` 还是 false（典型场景：用户刚点开麦克风、`connect()` 还在
     * await 中，马上又按了静音），也要让那次在途连接作废 —— 否则它稍后连上，
     * 就会留下一个「连着但永远收不到音频」的引擎，服务端超时后才报错。
     */
    this.lifecycle += 1

    /**
     * 口述通道一起收。
     *
     * `stop()` 的语义是「别再听我说话了」，而口述那条会话听的也是麦克风。
     * 意图（dictationWanted）一并清掉，避免下次开会时它自己又连回来。
     *
     * 反过来不成立：口述自己断开**不**影响主路，所以清理口述不能放进
     * `teardownRunningState()`（那里每次主路掉线都会跑）。
     */
    this.dictationWanted = false
    this.stopDictationEngine()

    if (!this.running) {
      // 在途连接由 start() 里的 token 校验负责收尾，这里只清理已经存在的引擎
      this.volcano?.cleanup()
      this.volcano = null
      this.stopCandidateEngine()
      return
    }
    if (this.provider === 'volcano') {
      this.volcano?.stop()
    } else {
      void this.flushWhisperSegment()
    }
    this.teardownRunningState()
    this.emitStatus({ state: 'idle', message: '' })
  }

  /**
   * 把「正在识别」相关的运行时状态归零。
   *
   * 不动生命周期序号、不广播状态 —— 断线回调与 stop() 各自负责自己那部分，
   * 避免两处重复广播把去重机制搞乱。
   */
  private teardownRunningState(): void {
    this.stopCandidateEngine()
    this.volcano = null
    this.running = false
    this.speaking = false
    this.level = 0
    this.events.onLevel(0)
    // 「已回到空闲」是必须送达的状态变化，清掉缓存保证一定广播
    this.lastStatusKey = null
  }

  forceTrigger(): void {
    if (!this.running) return
    if (this.provider === 'volcano') {
      this.volcano?.forceTrigger()
    } else {
      void this.flushWhisperSegment()
    }
  }

  /* ------------------------------ 音频输入 ------------------------------ */

  /**
   * 接收一块 16kHz / 单声道 / PCM16 音频。
   * 内部按 200ms 切块，保持与原版 `chunkSeconds` 一致。
   */
  pushAudio(pcm: Buffer): void {
    if (!this.running) return
    this.pending.push(pcm, (chunk) => {
      this.handleChunk(chunk)
    })
  }

  private handleChunk(chunk: Buffer): void {
    const rms = rmsInt16(chunk)
    const threshold = Math.max(55, this.noiseFloor * 1.6)
    const voiceDetected = rms > threshold

    // 音频电平（带平滑），对应原版 audioLevel 的计算方式
    if (voiceDetected) {
      const normalized = Math.min(1, Math.max(0.12, rms / Math.max(threshold * 8, 1)))
      this.level = this.level * 0.35 + normalized * 0.65
    } else {
      this.level = 0
    }
    this.events.onLevel(this.level)

    if (this.provider === 'volcano') {
      // 原版行为：音频**始终**送往服务端，客户端 VAD 只用于状态提示，
      // 真正的断句由服务端 VAD（end_window_size）完成。
      this.volcano?.sendAudio(chunk)
      this.updateVolcanoStatus(voiceDetected, rms)
    } else {
      this.handleWhisperChunk(chunk, voiceDetected, rms)
    }
  }

  private updateVolcanoStatus(voiceDetected: boolean, rms: number): void {
    if (voiceDetected) {
      if (!this.speaking) {
        this.speaking = true
        this.emitStatus({
          state: 'listening',
          message: this.audioSource === 'system' ? '🔴 正在识别系统音频…' : '🔴 正在录音…'
        })
      }
      this.silenceMs = 0
      return
    }

    this.learnNoiseFloor(rms)

    if (this.speaking) {
      this.silenceMs += CHUNK_SECONDS * 1000
      if (this.silenceMs >= this.silenceDurationSeconds * 1000) {
        // 注意：这里刻意不发负序列号包。那会结束整个识别请求，
        // 之后系统音频虽然还能画波形，但再也出不来文字了。
        this.speaking = false
        this.silenceMs = 0
        this.emitStatus({ state: 'listening', message: '🔍 转写中…' })
      }
      return
    }

    this.emitStatus({
      state: 'listening',
      message:
        this.audioSource === 'system' ? '🔊 正在识别系统音频…' : '🎙 正在用豆包语音识别…'
    })
  }

  private learnNoiseFloor(rms: number): void {
    if (!Number.isFinite(rms) || rms <= 0) return
    if (this.noiseFloor === 0) {
      this.noiseFloor = Math.min(rms, 55)
    } else {
      this.noiseFloor = this.noiseFloor * 0.96 + Math.min(rms, this.noiseFloor * 1.5) * 0.04
    }
  }

  /* ------------------------------ Whisper 分段 ------------------------------ */

  private handleWhisperChunk(chunk: Buffer, voiceDetected: boolean, rms: number): void {
    if (voiceDetected) {
      if (!this.speaking) {
        this.speaking = true
        this.whisperSegment = []
        this.emitStatus({ state: 'listening', message: '🔴 正在录音…' })
      }
      this.whisperSilenceMs = 0
      this.whisperHasVoice = true
      this.whisperSegment.push(chunk)
      return
    }

    this.learnNoiseFloor(rms)

    if (!this.speaking) {
      this.emitStatus({ state: 'listening', message: '🎙 正在用 Whisper 识别…' })
      return
    }

    this.whisperSegment.push(chunk)
    this.whisperSilenceMs += CHUNK_SECONDS * 1000

    // 静音超过 1.2 秒且已收到有效语音，就把这段送去识别；
    // 仅在尚未收到有效语音时才按 silenceDurationSeconds 丢弃，避免用户调小阈值误丢人声。
    if (this.whisperSilenceMs >= 1200 && this.whisperHasVoice) {
      this.speaking = false
      this.whisperSilenceMs = 0
      void this.flushWhisperSegment()
    } else if (!this.whisperHasVoice && this.whisperSilenceMs >= this.silenceDurationSeconds * 1000) {
      // 长时间纯静音则复位，避免把纯静音送上去
      this.speaking = false
      this.whisperSilenceMs = 0
      this.whisperSegment = []
      this.whisperHasVoice = false
    }
  }

  private whisperConfig: WhisperASRConfig | null = null

  setWhisperConfig(config: WhisperASRConfig): void {
    this.whisperConfig = config
  }

  private async flushWhisperSegment(): Promise<void> {
    const segments = this.whisperSegment
    this.whisperSegment = []
    this.whisperHasVoice = false
    if (segments.length === 0 || !this.whisperConfig) return

    const pcm = Buffer.concat(segments)
    // 少于 0.4 秒的片段基本是噪声
    if (pcm.length < SAMPLE_RATE * 0.4 * 2) return

    this.emitStatus({ state: 'listening', message: '🔍 转写中…' })
    try {
      const text = await transcribeWithWhisper(pcmToWav(pcm), this.whisperConfig)
      /**
       * 请求期间用户可能已经静音 / 结束了面试。
       *
       * 不加这个判断会有两个后果：把「正在用 Whisper 识别…」重新写回状态栏，
       * 以及抛出一句属于上一轮的转写 —— 会话已结束时提示板会因此弹
       * 「还没有进行中的面试」。丢掉这半句是可接受的（用户已经明确要求停）。
       */
      if (!this.running) return
      if (text) this.emitUtterance(text)
      this.emitStatus({ state: 'listening', message: '🎙 正在用 Whisper 识别…' })
    } catch (error) {
      if (!this.running) return
      this.emitStatus({
        state: 'error',
        message: error instanceof Error ? `Whisper 识别失败：${error.message}` : 'Whisper 识别失败'
      })
    }
  }
}

/* ------------------------------ Whisper API ------------------------------ */

/**
 * OpenAI Whisper 兼容端点识别。
 * 任何实现了 `POST /v1/audio/transcriptions` 的服务都可用（OpenAI、Groq、本地 faster-whisper 等）。
 */
export async function transcribeWithWhisper(wav: Buffer, config: WhisperASRConfig): Promise<string> {
  const base = config.apiURL.trim().replace(/\/+$/, '')
  if (!base) throw new Error('Whisper API 地址为空')

  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'audio.wav')
  form.append('model', config.model || 'whisper-1')
  if (config.language) form.append('language', config.language.split('-')[0])

  // 热词偏置：Whisper 没有结构化热词字段，只能靠 initial_prompt 引导解码器。
  // 效果不如豆包的 boosting 机制强，但对专有名词仍有明显帮助。
  const prompt = buildWhisperPrompt(config.hotwords ?? [])
  if (prompt) form.append('prompt', prompt)

  const response = await fetch(`${base}/audio/transcriptions`, {
    method: 'POST',
    headers: config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {},
    body: form
  })

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`HTTP ${response.status}${body ? `: ${body.slice(0, 200)}` : ''}`)
  }

  const json = (await response.json()) as { text?: string }
  return (json.text ?? '').trim()
}

/** 连接测试入口，供设置页调用 */
export async function testAsrConnection(
  provider: ASRProvider,
  volcano: VolcanoASRConfig,
  whisper: WhisperASRConfig
): Promise<string> {
  if (provider === 'volcano') return testVolcanoConnection(volcano)
  try {
    // 用 0.5 秒静音做一次最小请求，验证地址与密钥可用
    const silence = Buffer.alloc(SAMPLE_RATE * 0.5 * 2)
    const text = await transcribeWithWhisper(pcmToWav(silence), whisper)
    return text !== undefined ? '✅ Whisper 连接成功。' : '✅ Whisper 连接成功（返回空文本，属正常）。'
  } catch (error) {
    return error instanceof Error ? `Whisper 连接失败：${error.message}` : 'Whisper 连接失败'
  }
}
