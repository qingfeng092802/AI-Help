import { logger } from '../logger'
import { describeHandshakeFailure } from './volcanoMessages'
import WebSocket from 'ws'
import { promisify } from 'util'
import { gunzip, gzip, gzipSync, inflate } from 'zlib'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)
const inflateAsync = promisify(inflate)
/** 结束包空负载预压缩常量，避免 stop() 再次触发同步 gzipSync */
const EMPTY_GZIP = gzipSync(Buffer.alloc(0))
const MAX_PENDING_SEND_FRAMES = 8
import { buildRequestContext } from '../../shared/hotwords'
import type { AudioSource, VolcanoASRConfig } from '../../shared/types'

/**
 * 火山引擎 / 豆包流式语音识别（V3 二进制协议）
 *
 * 对应原 Swift `Receiver/VolcanoASREngine.swift`。协议要点：
 *  - WebSocket 端点 `wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async`
 *  - 鉴权走自定义 HTTP 头（X-Api-App-Key 等）——**这正是必须在主进程用 `ws` 库
 *    而不能用渲染进程浏览器 WebSocket 的原因**：浏览器 WebSocket API 无法设置自定义头。
 *  - 每帧结构：[协议头 4B][可选序列号 4B][负载长度 4B][负载]
 *  - 负载用 gzip(RFC1952) 压缩
 */

/* ---------------------------- 协议常量 ---------------------------- */

const PROTOCOL_VERSION = 0x01
const DEFAULT_HEADER_SIZE_WORDS = 0x01

const MSG_FULL_CLIENT_REQUEST = 0x01
const MSG_AUDIO_ONLY_REQUEST = 0x02
const MSG_ERROR_RESPONSE = 0x0f

const FLAG_POSITIVE_SEQUENCE = 0x01
const FLAG_LAST_WITHOUT_SEQUENCE = 0x02
const FLAG_NEGATIVE_SEQUENCE = 0x03
const FLAG_EVENT = 0x04

const HANDSHAKE_BODY_MAX_BYTES = 4096
const DROP_LOG_INTERVAL_MS = 5000

const SERIALIZATION_JSON = 0x01
const SERIALIZATION_NONE = 0x00

const COMPRESSION_NONE = 0x00
const COMPRESSION_GZIP = 0x01

const ENDPOINT = 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async'

/* ---------------------------- 工具函数 ---------------------------- */

/**
 * 构造热词直传的 `request.corpus` 字段。热词为空时返回 null（不发送该字段）。
 *
 * **这里有个极易写错的点**：`corpus` 本身是对象，但它内部的 `context`
 * 必须是**字符串**，内容是序列化后的 JSON。也就是要「二次序列化」：
 *
 * ```js
 * corpus = { context: '{"hotwords":[{"word":"Kubernetes"}]}' }
 * ```
 *
 * 如果把 context 写成对象（少一次 stringify），服务端不会报错，
 * 但热词**完全不生效** —— 静默失效，最难排查。所以单独抽出来并配了单测。
 *
 * @deprecated 官方文档（实时语音识别 API）里，直传热词与纠错词的正确通道是
 * **`request.context`**（与 `corpus` 平级的序列化 JSON 字符串，内含
 * `hotwords` / `correct_words`）；`corpus` 的职责是控制台词表 `boosting_table_id`。
 * 本项目曾把热词放在 `corpus.context` —— 位置不对，热词静默失效。
 * 现已迁移到 `buildRequestContext`，此函数仅保留给老数据排查用。
 */
export function buildCorpusContext(hotwords: string[]): { context: string } | null {
  const words = (hotwords ?? []).map((word) => word.trim()).filter(Boolean)
  if (words.length === 0) return null
  return {
    context: JSON.stringify({ hotwords: words.map((word) => ({ word })) })
  }
}

function int32BE(buffer: Buffer, offset: number): number {
  if (buffer.length < offset + 4) return 0
  return buffer.readInt32BE(offset)
}

/** 异步解压：先按 gzip 解，失败再按 zlib 解（在 libuv 线程池运行，不阻塞主事件循环） */
async function decompressAsync(data: Buffer): Promise<{ buffer: Buffer; ok: boolean }> {
  if (data.length === 0) return { buffer: data, ok: true }
  try {
    return { buffer: await gunzipAsync(data), ok: true }
  } catch {
    try {
      return { buffer: await inflateAsync(data, { windowBits: 47 }), ok: true }
    } catch {
      return { buffer: data, ok: false }
    }
  }
}

interface FrameOptions {
  messageType: number
  flags: number
  serialization: number
  compression: number
  sequence?: number
  payload: Buffer
}

/** 构造 V3 协议帧 —— 单次分配避免每帧 6 次小 Buffer + concat 开销 */
function buildFrame(options: FrameOptions): Buffer {
  const { messageType, flags, serialization, compression, sequence, payload } = options
  const hasSeq = sequence !== undefined
  const headerLen = hasSeq ? 12 : 8
  const frame = Buffer.allocUnsafe(headerLen + payload.length)
  frame[0] = (PROTOCOL_VERSION << 4) | DEFAULT_HEADER_SIZE_WORDS
  frame[1] = (messageType << 4) | flags
  frame[2] = (serialization << 4) | compression
  frame[3] = 0x00
  let offset = 4
  if (hasSeq) {
    frame.writeInt32BE(sequence, offset)
    offset += 4
  }
  frame.writeInt32BE(payload.length, offset)
  payload.copy(frame, offset + 4)
  return frame
}

/* ---------------------------- 引擎 ---------------------------- */

export interface VolcanoCallbacks {
  onStatus: (state: 'connecting' | 'listening' | 'error' | 'idle', message: string, partialText?: string) => void
  /** 服务端已定稿的一句（definite: true 或 is_final） */
  onUtterance: (text: string) => void
  /**
   * 连接被动断开（非用户主动 stop）。
   *
   * 必须回调：否则上层 `asr.running` 还停在 true，界面看着在识别、
   * 其实已经没有音频在送，再点语音源也不会重连。
   */
  onDisconnected?: (reason: string) => void
  /** 弱网/拥塞导致实时音频帧丢弃（按 5s 窗口限频回调） */
  onPacketDrop?: (droppedCount: number, reason: string) => void
}

export class VolcanoASREngine {
  private config: VolcanoASRConfig
  private callbacks: VolcanoCallbacks
  private socket: WebSocket | null = null
  private sessionId = ''
  private sequenceNumber = 0
  private connected = false
  private listening = false
  private hasSentAudio = false
  private lastDefiniteIndex = 0
  private closedByUser = false
  /**
   * 握手阶段已经报告过的具体失败原因（形如 `HTTP 401，logid 2026...`）。
   *
   * 必须记住它，因为 `ws` 在服务端拒绝握手时会**连着触发两个事件**：
   *   1. `unexpected-response` —— 带 HTTP 状态码，有诊断价值；
   *   2. `error` —— 内容是笼统的
   *      "WebSocket was closed before the connection was established"。
   * 第二个事件会把第一个的文案覆盖掉，结果用户只看到一句没有信息量的报错，
   * 完全不知道其实是 401。这里记住前者，后者就不再覆盖。
   */
  private handshakeDetail: string | null = null
  /**
   * 握手被拒时服务端响应体里的原文（形如 `load grant: requested grant not found in SaaS storage`）。
   *
   * 这一段才是**真正的原因**，HTTP 状态码只是个笼统的 401/403。实测发现：
   * 没开通资源、填错 AppID、填错 Token，三种情况的HTTP状态码完全一样，
   * 唯有响应体能把它们区分开。所以必须把它读出来并原样展示给用户。
   */
  private handshakeBody: string | null = null
  /**
   * 握手被拒时，响应体是否还没读完。
   *
   * `ws` 在服务端拒绝握手时会**连着触发** `unexpected-response` 和 `error`，
   * 后者往往只早几毫秒。如果 error 里直接报错，读响应体的代码就跑不完了，
   * 用户看到的就是不含真实原因的提示。所以只要还在等响应体，就一律先不报。
   */
  private handshakeBodyPending = false
  /** 握手失败是否已经报过一次，防止 error/close/unexpected-response 三路重复报错 */
  private handshakeReported = false
  private droppedFrames = 0
  private lastDropLogAt = 0
  private lastDecompressWarnAt = 0
  /** 异步压缩发送保序链：cleanup/stop 自增 sendEpoch 即作废未发出旧帧 */
  private sendEpoch = 0
  private pendingSendFrames = 0
  private sendChain: Promise<void> = Promise.resolve()
  /** 异步解压收包保序链：无压缩且队列空闲时同步直通，零多余微任务延迟 */
  private recvEpoch = 0
  private recvBusy = false
  private recvChain: Promise<void> = Promise.resolve()

  /** 音频源类型，仅用于文案区分（系统音频/麦克风） */
  audioSource: AudioSource = 'microphone'

  constructor(config: VolcanoASRConfig, callbacks: VolcanoCallbacks) {
    this.config = config
    this.callbacks = callbacks
  }

  get isConnected(): boolean {
    return this.connected
  }

  get isListening(): boolean {
    return this.listening
  }

  /* -------------------------- 连接 -------------------------- */

  /**
   * 组鉴权头 —— 与官方 `RequestBuilder.new_auth_headers` 逻辑一致。
   *
   * 两套鉴权二选一：
   *  - 新版控制台：`X-Api-Key`（快捷 API 接入签发的一个字符串，无需 App ID）
   *  - 旧版控制台：`X-Api-App-Key` + `X-Api-Access-Key`
   *
   * apiKey 优先：实测从新控制台开通的服务，授权只认 API Key，
   * 混填旧版 App ID + Access Token 会得到 `load grant ... not found`
   * （即使控制台显示「已开通」）。所以两个都填时以 API Key 为准。
   */
  private authHeaders(): Record<string, string> {
    const headers: Record<string, string> = {}
    if (this.config.apiKey?.trim()) {
      headers['X-Api-Key'] = this.config.apiKey.trim()
    } else {
      headers['X-Api-App-Key'] = this.config.appId
      headers['X-Api-Access-Key'] = this.config.accessToken
    }
    return headers
  }

  /** 建立连接并发送初始化请求 —— 对应原版 `connect()` */
  async connect(): Promise<boolean> {
    if (this.connected) return true

    const hasApiKey = !!this.config.apiKey?.trim()
    const hasLegacyPair = !!this.config.appId.trim() && !!this.config.accessToken.trim()
    if (!hasApiKey && !hasLegacyPair) {
      this.callbacks.onStatus(
        'error',
        '请先在「设置 → API 配置 → 语音识别」中填写豆包语音的凭证：' +
          '推荐填新控制台的 API Key；若用旧版控制台，则填 App ID + Access Token。'
      )
      return false
    }

    this.sessionId = crypto.randomUUID().replace(/-/g, '')
    this.sequenceNumber = 0
    this.closedByUser = false
    this.handshakeDetail = null
    this.handshakeBody = null
    this.handshakeReported = false
    this.callbacks.onStatus('connecting', '🔗 正在连接豆包语音…')

    return new Promise<boolean>((resolve) => {
      let settled = false
      const finish = (ok: boolean): void => {
        if (settled) return
        settled = true
        resolve(ok)
      }

      const socket = new WebSocket(ENDPOINT, {
        headers: {
          'X-Api-Request-Id': this.sessionId,
          'X-Api-Connect-Id': this.sessionId,
          'X-Api-Resource-Id': this.config.resourceId,
          'X-Api-Sequence': '-1',
          ...this.authHeaders()
        },
        handshakeTimeout: 10_000
      })
      this.socket = socket

      const openTimer = setTimeout(() => {
        if (!this.connected) {
          this.callbacks.onStatus('error', '连接超时')
          this.cleanup()
          finish(false)
        }
      }, 10_000)

      socket.on('open', async () => {
        clearTimeout(openTimer)
        if (this.closedByUser || this.socket !== socket) {
          finish(false)
          return
        }
        const ok = await this.sendFullClientRequest()
        if (this.closedByUser || this.socket !== socket) {
          finish(false)
          return
        }
        if (!ok) {
          this.cleanup()
          finish(false)
          return
        }
        this.connected = true
        this.callbacks.onStatus('listening', '🔗 豆包语音已连接')
        finish(true)
      })

      socket.on('message', (data: Buffer) => this.handleResponse(data))

      socket.on('unexpected-response', (_req, res) => {
        clearTimeout(openTimer)
        // 官方文档明确建议记录 X-Tt-Logid 作为排错线索，提交工单时要用
        const logid = res.headers['x-tt-logid']
        const logidText = typeof logid === 'string' && logid ? `，logid ${logid}` : ''
        this.handshakeDetail = `HTTP ${res.statusCode}${logidText}`

        // —— 这里有个非常隐蔽的坑，值得写清楚 ——
        // 不能在这个回调里调 this.cleanup()：它会走到 socket.terminate()，
        // 而 terminate() 会**直接毁掉底层 TCP 连接**，正在传输的响应体
        // 就永远读不到了。更麻烦的是调用方（如 testVolcanoConnection）在
        // connect() 返回 false 后会立刻调 cleanup()，同样会把响应体掐断。
        // 所以：先把 socket 引用摘掉，让外部的 cleanup() 无从下手，
        // 由本引擎自己负责善后。
        if (this.socket === socket) this.socket = null

        // 关键：把响应体读完再报错。服务端的真实拒绝原因只在这里面
        // （形如 `load grant: requested grant not found in SaaS storage`），
        // 不读的话用户永远只看到一个没有信息量的 401。
        this.handshakeBodyPending = true
        const chunks: Buffer[] = []
        let totalBytes = 0
        const readBody = (): string | null =>
          chunks.length > 0
            ? Buffer.concat(chunks).toString('utf-8').trim().slice(0, 300) || null
            : null
        const fallbackTimer = setTimeout(() => {
          this.handshakeBodyPending = false
          this.handshakeBody = readBody()
          this.reportHandshakeFailure()
          this.releaseRejectedSocket(socket)
        }, 400)
        res.on('data', (chunk: Buffer) => {
          if (totalBytes >= HANDSHAKE_BODY_MAX_BYTES) return
          const remain = HANDSHAKE_BODY_MAX_BYTES - totalBytes
          const slice = chunk.byteLength > remain ? chunk.subarray(0, remain) : chunk
          chunks.push(slice)
          totalBytes += slice.byteLength
        })
        res.on('end', () => {
          clearTimeout(fallbackTimer)
          this.handshakeBodyPending = false
          this.handshakeBody = readBody()
          this.reportHandshakeFailure()
          this.releaseRejectedSocket(socket)
        })
        // 被中途掐断时不能立刻报错：此刻 data 事件可能还没派发完，
        // 抢跑会丢掉响应体。交给下面的兜底定时器统一处理即可。
        res.on('aborted', () => { /* 交给兜底定时器 */ })
        res.on('error', () => { /* 交给兜底定时器 */ })
        res.resume()
        finish(false)
      })

      socket.on('error', (error: Error) => {
        clearTimeout(openTimer)
        if (!this.connected) {
          // 若握手已被 unexpected-response 报告过（带状态码与 logid），
          // 就不要用这句笼统的 socket 错误把它覆盖掉
          if (!this.handshakeDetail) {
            this.handshakeDetail = error.message
          }
          // 还在等服务端响应体时先忍一下，等读到原文再报（见 handshakeBodyPending）
          if (!this.handshakeBodyPending) this.reportHandshakeFailure()
          finish(false)
        } else {
          this.callbacks.onStatus('error', `⚠️ 豆包语音连接异常：${error.message}`)
          this.connected = false
          this.listening = false
          // 掉线要让上层复位「正在识别」，否则再点语音源不会重连
          if (!this.closedByUser) this.callbacks.onDisconnected?.(error.message)
        }
      })

      socket.on('close', (code: number) => {
        clearTimeout(openTimer)
        if (!this.connected && !settled) {
          if (!this.handshakeDetail) {
            this.handshakeDetail = `连接关闭 (${code})`
          }
          if (!this.handshakeBodyPending) this.reportHandshakeFailure()
          finish(false)
          return
        }
        const wasLive = this.listening
        if (!this.closedByUser && wasLive) {
          this.callbacks.onStatus('error', `⚠️ 豆包语音已断开 (${code})`)
        }
        this.connected = false
        this.listening = false
        // 用户主动 stop 时 closedByUser 已置位，这里不会误报
        if (!this.closedByUser) this.callbacks.onDisconnected?.(`连接已关闭 (${code})`)
      })
    })
  }

  /**
   * 释放一个「握手已被服务端拒绝」的 socket。
   *
   * 必须等响应体读完之后才能 terminate —— 提前 terminate 会毁掉还在传输的响应体，
   * 服务端那句真正的原因（如 `load grant: ...`）就永远拿不到了。
   */
  private releaseRejectedSocket(socket: WebSocket): void {
    this.connected = false
    this.listening = false
    this.hasSentAudio = false
    try {
      socket.terminate()
    } catch {
      /* 已经关了就不用管 */
    }
  }

  /**
   * 把握手失败真正报出去（只报一次）。
   *
   * `unexpected-response` 里响应体是异步读完的，而 `error` / `close` 也会跟着触发，
   * 三者都可能想报错。用这个函数收敛成一次，并优先使用已经读到的响应体原文。
   */
  private reportHandshakeFailure(): void {
    if (this.handshakeReported) return
    if (!this.handshakeDetail) return
    this.handshakeReported = true
    const detail = this.handshakeBody
      ? `${this.handshakeDetail} · ${this.handshakeBody}`
      : this.handshakeDetail
    this.callbacks.onStatus('error', this.handshakeFailureMessage(detail))
  }

  /**
   * 握手失败时给出可操作的提示。
   *
   * 实际判读逻辑在  里（可离线单测，每一条分支都对应一次真实网络探测）。
   */
  private handshakeFailureMessage(detail: string): string {
    const usingApiKey = !!this.config.apiKey?.trim()
    const usingLegacy = !!this.config.appId.trim() && !!this.config.accessToken.trim()
    const authMode = usingApiKey ? 'api-key' : usingLegacy ? 'legacy' : 'none'
    return describeHandshakeFailure(this.config.resourceId, detail, authMode)
  }

  /** 发送 full client request（会话初始化） */
  private async sendFullClientRequest(): Promise<boolean> {
    const request: Record<string, unknown> = {
      model_name: 'bigmodel',
      enable_itn: true,
      enable_punc: true,
      enable_ddc: true,
      show_utterances: true,
      enable_accelerate_text: true,
      enable_nonstream: true,
      // 让豆包在保持长连接的同时定稿每一句，900ms 在其推荐区间 800–1000ms 内
      end_window_size: 900,
      force_to_speech_time: 1000
    }

    // 直传热词与纠错词：官方通道是 request.context（序列化 JSON 字符串），
    // 内含 hotwords 数组与 correct_words map。曾放在 corpus.context —— 位置不对，
    // 热词静默失效（这正是「加了热词英文还是识别不准」的根因之一），已迁移。
    // 上限：热词 + 纠错词合计 100 tokens，调用方已按预算截断，这里不再重复判断。
    // 注意仍要「二次序列化」：写成对象会被服务端忽略。
    const requestContext = buildRequestContext(this.config.hotwords, this.config.corrections)
    if (requestContext) request.context = requestContext

    const payloadObject = {
      user: { uid: `user_${this.sessionId}` },
      audio: {
        format: 'pcm',
        codec: 'raw',
        rate: 16_000,
        bits: 16,
        channel: 1,
        // 'auto' = 跟随面试官：bigmodel_async 支持中英混合识别，此时**不发** language
        // 字段（发了会被锁定成单一语言）。其它值照旧。
        ...(this.config.language === 'auto' ? {} : { language: this.config.language })
      },
      request
    }

    const payload = await gzipAsync(Buffer.from(JSON.stringify(payloadObject), 'utf-8'))
    if (this.closedByUser || !this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return false
    }
    this.sequenceNumber += 1
    const frame = buildFrame({
      messageType: MSG_FULL_CLIENT_REQUEST,
      flags: FLAG_POSITIVE_SEQUENCE,
      serialization: SERIALIZATION_JSON,
      compression: COMPRESSION_GZIP,
      sequence: this.sequenceNumber,
      payload
    })

    return new Promise<boolean>((resolve) => {
      if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
        resolve(false)
        return
      }
      this.socket.send(frame, (error) => {
        if (error) {
          this.callbacks.onStatus('error', `豆包语音连接失败：${error.message}`)
          resolve(false)
        } else {
          resolve(true)
        }
      })
    })
  }

  /* -------------------------- 音频 -------------------------- */

  /** 开始监听（连接已就绪后由外部调用） */
  markListening(): void {
    this.listening = true
  }

  /**
   * 发送一块 16k / 单声道 / PCM16 音频。
   * 若底层 WebSocket 写缓冲积压超过 256KB（弱网/拥塞），主动丢弃过时实时帧防止内存膨胀与延迟雪崩。
   */
  private recordDroppedFrame(detail: string): void {
    this.droppedFrames += 1
    const now = Date.now()
    if (now - this.lastDropLogAt >= DROP_LOG_INTERVAL_MS) {
      const count = this.droppedFrames
      this.lastDropLogAt = now
      this.droppedFrames = 0
      logger.warn(`[volcano] ${detail}，已丢弃 ${count} 帧实时音频`)
      this.callbacks.onPacketDrop?.(count, detail)
    }
  }

  /**
   * 发送一块 16k / 单声道 / PCM16 音频。
   * 压缩在 libuv 线程池异步完成，并通过单连接 Promise 队列严格保序与递增 seq；
   * 若底层写缓冲 > 256KB 或在途压缩帧 >= 8，主动丢弃过时帧防内存膨胀。
   */
  sendAudio(pcm: Buffer): void {
    if (!this.connected || !this.socket || this.socket.readyState !== WebSocket.OPEN) return
    if (this.socket.bufferedAmount > 256 * 1024) {
      this.recordDroppedFrame(`写缓冲积压(${this.socket.bufferedAmount}B)`)
      return
    }
    if (this.pendingSendFrames >= MAX_PENDING_SEND_FRAMES) {
      this.recordDroppedFrame(`异步压缩队列已满(${this.pendingSendFrames})`)
      return
    }

    const epoch = this.sendEpoch
    const snapshot = Buffer.from(pcm)
    this.pendingSendFrames += 1
    this.sendChain = this.sendChain
      .then(async () => {
        if (epoch !== this.sendEpoch || !this.connected || !this.socket) return
        const useRaw = this.config.disableGzip === true
        const payload = useRaw ? snapshot : await gzipAsync(snapshot)
        if (
          epoch !== this.sendEpoch ||
          !this.connected ||
          !this.socket ||
          this.socket.readyState !== WebSocket.OPEN
        ) {
          return
        }
        this.sequenceNumber += 1
        const frame = buildFrame({
          messageType: MSG_AUDIO_ONLY_REQUEST,
          flags: FLAG_POSITIVE_SEQUENCE,
          serialization: SERIALIZATION_NONE,
          compression: useRaw ? COMPRESSION_NONE : COMPRESSION_GZIP,
          sequence: this.sequenceNumber,
          payload
        })
        this.hasSentAudio = true
        this.socket.send(frame, () => {
          /* 音频帧不等待回执 */
        })
      })
      .catch((error) => {
        if (epoch === this.sendEpoch) {
          logger.warn('[volcano] 异步音频压缩/发送失败:', error)
        }
      })
      .finally(() => {
        if (epoch === this.sendEpoch && this.pendingSendFrames > 0) {
          this.pendingSendFrames -= 1
        }
      })
  }

  /**
   * 手动触发一次识别。
   *
   * 注意：这里刻意**不发送负序列号（last）包**，因为那会直接结束整个识别请求。
   * 原版注释也强调过这一点——送静音 PCM 即可让服务端 VAD 定稿当前句。
   */
  forceTrigger(): void {
    if (!this.connected) return
    const silence = Buffer.alloc(6400) // 200ms @ 16kHz Int16 单声道
    for (let i = 0; i < 5; i += 1) this.sendAudio(silence)
    this.callbacks.onStatus('listening', '🔍 转写中…')
  }

  /* -------------------------- 收包 -------------------------- */

  private handleResponse(data: Buffer): void {
    const messageType = data.length > 1 ? data[1] >> 4 : 0
    if (messageType === MSG_ERROR_RESPONSE) {
      this.handleErrorResponse(data)
      return
    }

    const flags = data.length > 1 ? data[1] & 0x0f : 0
    const isLastPackageFromHeader = (flags & FLAG_LAST_WITHOUT_SEQUENCE) !== 0

    let payload: Buffer
    if (data.length > 4) {
      const headerSize = (data[0] & 0x0f) * 4
      let payloadSizeOffset = headerSize

      // V3 的 flags 是位域而非枚举：一个响应可以同时带序列号和事件（例如 0x05）。
      // 0x01 覆盖正/负序列号（0x01/0x03），0x04 表示附带事件字段。
      if ((flags & FLAG_POSITIVE_SEQUENCE) !== 0) payloadSizeOffset += 4
      if ((flags & FLAG_EVENT) !== 0) payloadSizeOffset += 4

      const payloadOffset = payloadSizeOffset + 4
      if (data.length < payloadOffset) return

      const payloadSize = int32BE(data, payloadSizeOffset)
      if (payloadSize > 0 && data.length >= payloadOffset + payloadSize) {
        payload = data.subarray(payloadOffset, payloadOffset + payloadSize)
      } else if (data.length > payloadOffset) {
        payload = data.subarray(payloadOffset)
      } else {
        return
      }
    } else {
      payload = data
    }

    const responseCompression = data.length > 2 ? data[2] & 0x0f : COMPRESSION_NONE
    if (responseCompression !== COMPRESSION_GZIP && !this.recvBusy) {
      this.processDecodedPayload(payload, isLastPackageFromHeader, true)
      return
    }

    const epoch = this.recvEpoch
    this.recvBusy = true
    this.recvChain = this.recvChain
      .then(async () => {
        if (epoch !== this.recvEpoch) return
        if (responseCompression === COMPRESSION_GZIP) {
          const result = await decompressAsync(payload)
          if (epoch !== this.recvEpoch) return
          this.processDecodedPayload(result.buffer, isLastPackageFromHeader, result.ok)
        } else {
          this.processDecodedPayload(payload, isLastPackageFromHeader, true)
        }
      })
      .catch(() => {
        /* 异常已在 processDecodedPayload 内部处理 */
      })
      .finally(() => {
        if (epoch === this.recvEpoch) this.recvBusy = false
      })
  }

  private processDecodedPayload(
    decoded: Buffer,
    isLastPackageFromHeader: boolean,
    decompressOk: boolean
  ): void {
    if (!decompressOk) {
      const now = Date.now()
      if (now - this.lastDecompressWarnAt >= DROP_LOG_INTERVAL_MS) {
        this.lastDecompressWarnAt = now
        logger.warn('[volcano] gzip 响应解压失败，尝试按原文解析')
      }
    }

    let rootJSON: Record<string, unknown>
    try {
      rootJSON = JSON.parse(decoded.toString('utf-8'))
    } catch {
      this.callbacks.onStatus('error', '火山 ASR 返回内容无法解析')
      return
    }

    const code = typeof rootJSON.code === 'number' ? rootJSON.code : 0
    if (code !== 0) {
      const message =
        (rootJSON.message as string) ?? (rootJSON.msg as string) ?? '服务端返回未知错误'
      this.callbacks.onStatus('error', `豆包语音 ${code}：${message}`)
      return
    }

    // 官方示例会把真正的 ASR 对象包在 payload_msg 里；两种形状都兼容
    const json = this.responseBody(rootJSON)
    const text = this.extractText(json)
    const isFinal =
      isLastPackageFromHeader ||
      rootJSON.is_last_package === true ||
      json.is_last_package === true ||
      json.is_final === true ||
      json.isFinal === true ||
      (json.result as Record<string, unknown> | undefined)?.is_final === true

    // 服务端 VAD：逐个吐出已定稿（definite: true）的分句
    const utterances = this.responseUtterances(json)
    // 服务端若重置/裁剪了历史 utterances，复位游标避免后续定稿被永久吞掉
    if (utterances.length < this.lastDefiniteIndex) {
      this.lastDefiniteIndex = 0
    }
    if (utterances.length > 0) {
      for (let i = this.lastDefiniteIndex; i < utterances.length; i += 1) {
        const utterance = utterances[i]
        if (utterance.definite !== true) break
        const utteranceText = String(utterance.text ?? '').trim()
        this.lastDefiniteIndex = i + 1
        if (utteranceText) {
          this.hasSentAudio = false
          this.callbacks.onUtterance(utteranceText)
        }
      }
    }

    if (isFinal) {
      // 吐出尚未被 definite 分句覆盖的剩余文本
      let remaining = ''
      if (this.lastDefiniteIndex < utterances.length) {
        remaining = utterances
          .slice(this.lastDefiniteIndex)
          .map((item) => String(item.text ?? ''))
          .join('')
          .trim()
      } else if (this.lastDefiniteIndex === 0) {
        remaining = text
      }
      this.lastDefiniteIndex = 0
      this.hasSentAudio = false
      if (remaining) this.callbacks.onUtterance(remaining)
      this.callbacks.onStatus('listening', this.listeningText())
    } else if (text) {
      this.callbacks.onStatus('listening', `💬 ${text.slice(0, 30)}…`, text)
    }
  }

  private listeningText(): string {
    if (this.audioSource === 'system') return '🔊 正在用豆包语音识别系统音频…'
    return '🎙 正在用豆包语音识别…'
  }

  private handleErrorResponse(data: Buffer): void {
    if (data.length < 12) return
    const code = data.readUInt32BE(4)
    const size = int32BE(data, 8)
    if (size <= 0 || data.length < 12 + size) {
      this.callbacks.onStatus('error', `火山 ASR 错误：${code}`)
      return
    }
    const message = data.subarray(12, 12 + size).toString('utf-8')
    this.callbacks.onStatus('error', `火山 ASR 错误 ${code}：${message}`)
  }

  /* -------------------------- 解析辅助 -------------------------- */

  private extractText(json: Record<string, unknown>): string {
    const result = json.result
    if (Array.isArray(result)) {
      return result.map((item) => String((item as Record<string, unknown>).text ?? '')).join('')
    }
    if (result && typeof result === 'object') {
      const record = result as Record<string, unknown>
      if (typeof record.text === 'string') return record.text
      if (Array.isArray(record.utterances)) {
        return record.utterances
          .map((item) => String((item as Record<string, unknown>).text ?? ''))
          .join('')
      }
    }
    if (typeof json.text === 'string') return json.text
    return ''
  }

  private responseBody(json: Record<string, unknown>): Record<string, unknown> {
    const body = json.payload_msg
    if (body && typeof body === 'object') return body as Record<string, unknown>
    if (typeof body === 'string') {
      try {
        return JSON.parse(body)
      } catch {
        /* ignore */
      }
    }
    return json
  }

  private responseUtterances(json: Record<string, unknown>): Record<string, unknown>[] {
    const result = json.result
    if (result && !Array.isArray(result) && typeof result === 'object') {
      const utterances = (result as Record<string, unknown>).utterances
      return Array.isArray(utterances) ? (utterances as Record<string, unknown>[]) : []
    }
    if (Array.isArray(result)) {
      return result.flatMap((item) => {
        const utterances = (item as Record<string, unknown>).utterances
        return Array.isArray(utterances) ? (utterances as Record<string, unknown>[]) : []
      })
    }
    return []
  }

  /* -------------------------- 关闭 -------------------------- */

  cleanup(): void {
    this.closedByUser = true
    this.sendEpoch += 1
    this.pendingSendFrames = 0
    this.sendChain = Promise.resolve()
    this.recvEpoch += 1
    this.recvBusy = false
    this.recvChain = Promise.resolve()
    if (this.socket) {
      try {
        if (this.socket.readyState === WebSocket.OPEN) {
          this.socket.close(1000)
        } else {
          this.socket.terminate()
        }
      } catch {
        /* ignore */
      }
      this.socket = null
    }
    this.connected = false
    this.listening = false
    this.hasSentAudio = false
    this.lastDefiniteIndex = 0
  }

  /** 正常结束：立即作废在途未发帧，用预压缩空包发负序列号通知结束，再关闭 */
  stop(): void {
    this.sendEpoch += 1
    if (this.connected && this.socket && this.socket.readyState === WebSocket.OPEN && this.hasSentAudio) {
      this.sequenceNumber += 1
      const useRaw = this.config.disableGzip === true
      const frame = buildFrame({
        messageType: MSG_AUDIO_ONLY_REQUEST,
        flags: FLAG_NEGATIVE_SEQUENCE,
        serialization: SERIALIZATION_NONE,
        compression: useRaw ? COMPRESSION_NONE : COMPRESSION_GZIP,
        sequence: -this.sequenceNumber,
        payload: useRaw ? Buffer.alloc(0) : EMPTY_GZIP
      })
      try {
        this.socket.send(frame)
      } catch {
        /* ignore */
      }
    }
    this.cleanup()
    this.callbacks.onStatus('idle', '')
  }
}

/** 仅做握手验证的连接测试 */
export async function testVolcanoConnection(config: VolcanoASRConfig): Promise<string> {
  const hasApiKey = !!config.apiKey?.trim()
  const hasLegacyPair = !!config.appId.trim() && !!config.accessToken.trim()
  if (!hasApiKey && !hasLegacyPair) {
    return '请先填写豆包语音的凭证：推荐填新控制台的 API Key；若用旧版控制台，则填 App ID + Access Token。'
  }
  let lastError = ''
  const engine = new VolcanoASREngine(config, {
    onStatus: (state, message) => {
      if (state === 'error') lastError = message
    },
    onUtterance: () => {
      /* 测试不需要识别结果 */
    }
  })
  const ok = await engine.connect()
  await new Promise((resolve) => setTimeout(resolve, 800))
  const connected = engine.isConnected
  engine.cleanup()
  if (ok && connected && !lastError) return '✅ 豆包语音连接成功。'
  return lastError || '豆包语音连接失败，请检查 App ID、Access Token 与模型开通情况。'
}
