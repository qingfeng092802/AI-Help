import { describeHandshakeFailure } from './volcanoMessages'
import WebSocket from 'ws'
import { gzipSync, gunzipSync, inflateSync } from 'zlib'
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

/** 解压：先按 gzip 解，失败再按 zlib 解（对应原版 MAX_WBITS+32 的兼容行为） */
function decompress(data: Buffer): Buffer {
  if (data.length === 0) return data
  try {
    return gunzipSync(data)
  } catch {
    try {
      return inflateSync(data, { windowBits: 47 })
    } catch {
      return data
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

/** 构造 V3 协议帧 —— 对应原版 `buildFrame` */
function buildFrame(options: FrameOptions): Buffer {
  const { messageType, flags, serialization, compression, sequence, payload } = options
  const headerParts: Buffer[] = []

  headerParts.push(Buffer.from([(PROTOCOL_VERSION << 4) | DEFAULT_HEADER_SIZE_WORDS]))
  headerParts.push(Buffer.from([(messageType << 4) | flags]))
  headerParts.push(Buffer.from([(serialization << 4) | compression]))
  headerParts.push(Buffer.from([0x00]))

  if (sequence !== undefined) {
    const seqBuffer = Buffer.alloc(4)
    seqBuffer.writeInt32BE(sequence, 0)
    headerParts.push(seqBuffer)
  }

  const sizeBuffer = Buffer.alloc(4)
  sizeBuffer.writeInt32BE(payload.length, 0)
  headerParts.push(sizeBuffer)

  return Buffer.concat([...headerParts, payload])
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
        const ok = await this.sendFullClientRequest()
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
        let body = ''
        res.on('data', (chunk: Buffer) => {
          body += chunk.toString()
        })
        res.on('end', () => {
          this.handshakeBodyPending = false
          this.handshakeBody = body.trim().slice(0, 300) || null
          this.reportHandshakeFailure()
          this.releaseRejectedSocket(socket)
        })
        // 被中途掐断时不能立刻报错：此刻 data 事件可能还没派发完，
        // 抢跑会丢掉响应体。交给下面的兜底定时器统一处理即可。
        res.on('aborted', () => { /* 交给兜底定时器 */ })
        res.on('error', () => { /* 交给兜底定时器 */ })
        res.resume()
        // 兜底：响应体异常结束时也要保证有报错出去（此时用已读到的部分）
        setTimeout(() => {
          this.handshakeBodyPending = false
          this.reportHandshakeFailure()
          this.releaseRejectedSocket(socket)
        }, 400)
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

    const payload = gzipSync(Buffer.from(JSON.stringify(payloadObject), 'utf-8'))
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
   * 对应原版 `sendAudioChunk`。
   */
  sendAudio(pcm: Buffer): void {
    if (!this.connected || !this.socket || this.socket.readyState !== WebSocket.OPEN) return
    this.sequenceNumber += 1
    const frame = buildFrame({
      messageType: MSG_AUDIO_ONLY_REQUEST,
      flags: FLAG_POSITIVE_SEQUENCE,
      serialization: SERIALIZATION_NONE,
      compression: COMPRESSION_GZIP,
      sequence: this.sequenceNumber,
      payload: gzipSync(pcm)
    })
    this.hasSentAudio = true
    this.socket.send(frame, () => {
      /* 音频帧不等待回执 */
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
      // 若只把 0x01/0x03 当作「有序列号」，负载边界会错位，识别结果会被静默丢弃。
      if ((flags & FLAG_POSITIVE_SEQUENCE) !== 0) payloadSizeOffset += 4
      if ((flags & 0x04) !== 0) payloadSizeOffset += 4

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
    const decoded = responseCompression === COMPRESSION_GZIP ? decompress(payload) : payload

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

  /** 正常结束：先发一个负序列号包告诉服务端音频结束，再关闭 */
  stop(): void {
    if (this.connected && this.socket && this.socket.readyState === WebSocket.OPEN && this.hasSentAudio) {
      this.sequenceNumber += 1
      const frame = buildFrame({
        messageType: MSG_AUDIO_ONLY_REQUEST,
        flags: FLAG_NEGATIVE_SEQUENCE,
        serialization: SERIALIZATION_NONE,
        compression: COMPRESSION_GZIP,
        sequence: -this.sequenceNumber,
        payload: gzipSync(Buffer.alloc(0))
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
