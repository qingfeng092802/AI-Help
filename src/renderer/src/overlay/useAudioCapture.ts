import { useCallback, useEffect, useRef, useState } from 'react'
import { trailingPeak, type EnergySample } from '@shared/speakerGate'
import { TARGET_SAMPLE_RATE, floatToPCM16, resample } from '@shared/pcm'

export type CaptureSource = 'microphone' | 'system' | 'mute'

/** 从分析器读一帧并换算成 dBFS；全是 0 时返回 -Infinity（未知） */
function dbFromAnalyser(analyser: AnalyserNode): number {
  const data = new Float32Array(analyser.fftSize)
  analyser.getFloatTimeDomainData(data)
  let sum = 0
  for (let i = 0; i < data.length; i += 1) sum += data[i] * data[i]
  const rms = Math.sqrt(sum / data.length)
  if (!rms) return Number.NEGATIVE_INFINITY
  return Math.max(-100, 20 * Math.log10(rms))
}

export interface AudioCaptureState {
  source: CaptureSource
  running: boolean
  error: string
  start: (source: 'microphone' | 'system', options?: { candidateContext?: boolean }) => Promise<boolean>
  stop: () => void
  /**
   * 开/关旁听麦克风。
   *
   * 只有主路是系统音频时才有意义：主路已是麦克风时它本身就在听候选人，
   * 再开一路只会白占设备。开关不重启主路采集。
   */
  setCandidateContext: (enabled: boolean) => void
}

/**
 * 音频采集。
 *
 * - 麦克风：`getUserMedia({ audio: true })`
 * - 系统音频：`getDisplayMedia()` 拿到屏幕流，其中的音频轨在 Windows 上是
 *   **系统回环音频**（主进程已通过 `setDisplayMediaRequestHandler` 授权并指定
 *   `audio: 'loopback'`）。拿到后立即丢弃视频轨，只保留音频。
 *
 * 采集到的数据重采样为 16kHz / 单声道 / PCM16 后经 IPC 推给主进程。
 */
/** 优先走 AudioWorkletNode（独立音频线程 + Transferable 零拷贝），不可用或失败时无感降级 ScriptProcessorNode */
const loadedWorkletContexts = new WeakSet<AudioContext>()

export type CaptureMode = 'worklet' | 'script-processor'

interface CaptureNodeHandle {
  node: AudioNode
  mode: CaptureMode
  fallbackReason?: string
  dispose: () => void
}

async function createCaptureNode(
  context: AudioContext,
  onChunk: (pcmBuffer: ArrayBuffer, db: number) => void
): Promise<CaptureNodeHandle> {
  let fallbackReason: string | undefined
  if (typeof AudioWorkletNode !== 'undefined' && context.audioWorklet) {
    try {
      if (!loadedWorkletContexts.has(context)) {
        await context.audioWorklet.addModule('./audio-worklet-processor.js')
        loadedWorkletContexts.add(context)
      }
      const workletNode = new AudioWorkletNode(context, 'ia-pcm-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        processorOptions: { targetSampleRate: TARGET_SAMPLE_RATE, chunkSamples: 3200 }
      })
      workletNode.port.onmessage = (event: MessageEvent<{ pcm: ArrayBuffer; db: number }>): void => {
        const data = event.data
        if (!data?.pcm) return
        onChunk(data.pcm, data.db)
      }
      return {
        node: workletNode,
        mode: 'worklet',
        dispose: () => {
          workletNode.port.onmessage = null
          try {
            workletNode.port.close()
          } catch {
            /* ignore */
          }
          try {
            workletNode.disconnect()
          } catch {
            /* ignore */
          }
        }
      }
    } catch (error) {
      fallbackReason = error instanceof Error ? error.message : String(error)
      /* file:// 或测试环境 mock 不支持 AudioWorklet 时静默降级 */
    }
  } else {
    fallbackReason = 'audioWorklet unavailable'
  }

  const processor = context.createScriptProcessor(4096, 1, 1)
  processor.onaudioprocess = (event): void => {
    const channel = event.inputBuffer.getChannelData(0)
    let sum = 0
    for (let i = 0; i < channel.length; i += 1) sum += channel[i] * channel[i]
    const rms = Math.sqrt(sum / channel.length)
    const db = rms ? Math.max(-100, 20 * Math.log10(rms)) : Number.NEGATIVE_INFINITY
    const resampled = resample(channel, context.sampleRate, TARGET_SAMPLE_RATE)
    const pcm = floatToPCM16(resampled)
    const copy = new Int16Array(pcm)
    onChunk(copy.buffer as ArrayBuffer, db)
  }
  return {
    node: processor,
    mode: 'script-processor',
    fallbackReason,
    dispose: () => {
      processor.onaudioprocess = null
      try {
        processor.disconnect()
      } catch {
        /* ignore */
      }
    }
  }
}

export function useAudioCapture(onError: (message: string) => void): AudioCaptureState {
  const [source, setSource] = useState<CaptureSource>('mute')
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')

  const streamRef = useRef<MediaStream | null>(null)
  const contextRef = useRef<AudioContext | null>(null)
  const processorRef = useRef<CaptureNodeHandle | null>(null)
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const sinkRef = useRef<GainNode | null>(null)
  /** 当前主路 / 运行态镜像：供开关回调在闭包外读到最新值 */
  const sourceRef = useRef<CaptureSource>('mute')
  const runningRef = useRef(false)
  /** start/stop 生命周期序号，防止异步授权期间被取消或被新 start 覆盖导致幽灵采集 */
  const startSeqRef = useRef(0)
  /**
   * 旁听通道：同一 AudioContext 里再抓一路麦克风。
   * 只测/传候选人声音，不参与主路的 VAD 与状态提示。
   */
  const candidateStreamRef = useRef<MediaStream | null>(null)
  const candidateSourceRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const candidateProcessorRef = useRef<CaptureNodeHandle | null>(null)
  /**
   * 说话人判定 v0：另一路音频只用来测电平，不进 ASR。
   * 主路是麦克风时补系统回环，主路是系统回环时补麦克风。
   */
  const otherStreamRef = useRef<MediaStream | null>(null)
  const otherSourceRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const primaryAnalyserRef = useRef<AnalyserNode | null>(null)
  /** 主路电平直接取自送 ASR 的那份 PCM：分析器在真机上读到过 -100（ASR 却有声音） */
  const primaryDbRef = useRef<number>(Number.NEGATIVE_INFINITY)
  const probeBytesRef = useRef(0)
  const probeTickRef = useRef(0)
  /**
   * 判定要用「最近 2 秒的峰值」，不能用瞬时值：
   * ASR 在静音约 900ms 后才定稿，定稿那一刻读到的是静音，会把刚说完的面试官
   * 误判成候选人（真机实测：系统路 -100、麦克风残留 -40 → candidate）。
   */
  const primarySamplesRef = useRef<EnergySample[]>([])
  const otherSamplesRef = useRef<EnergySample[]>([])
  const otherAnalyserRef = useRef<AnalyserNode | null>(null)
  const energyTimerRef = useRef<number | null>(null)
  const errorRef = useRef(onError)
  errorRef.current = onError

  const detachCandidateMic = useCallback((): void => {
    try {
      candidateProcessorRef.current?.dispose()
      candidateSourceRef.current?.disconnect()
    } catch {
      /* ignore */
    }
    candidateProcessorRef.current = null
    candidateSourceRef.current = null
    candidateStreamRef.current?.getTracks().forEach((track) => track.stop())
    candidateStreamRef.current = null
  }, [])

  /**
   * 开旁听麦克风。
   *
   * 必须复用主路的 AudioContext 与 sink：处理器只有挂到 destination
   * 才会被音频线程拉取；在主进程侧另建上下文会让两路时钟漂移。
   */
  const attachCandidateMic = useCallback(async (): Promise<void> => {
    const context = contextRef.current
    const sink = sinkRef.current
    if (!context || !sink || candidateStreamRef.current) return
    try {
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      })
      // 等待期间主路可能已经被停掉 / 重建：这次采集作废
      if (contextRef.current !== context || !sinkRef.current) {
        mic.getTracks().forEach((track) => track.stop())
        return
      }
      candidateStreamRef.current = mic
      const source = context.createMediaStreamSource(mic)
      const handle = await createCaptureNode(context, (pcmBuffer) => {
        window.api.asr.pushCandidateAudio(pcmBuffer)
      })
      if (contextRef.current !== context || !sinkRef.current) {
        handle.dispose()
        mic.getTracks().forEach((track) => track.stop())
        return
      }
      source.connect(handle.node)
      handle.node.connect(sink)
      candidateSourceRef.current = source
      candidateProcessorRef.current = handle
    } catch {
      detachCandidateMic()
    }
  }, [detachCandidateMic])

  const setCandidateContext = useCallback(
    (enabled: boolean): void => {
      if (enabled && runningRef.current && sourceRef.current === 'system') {
        void attachCandidateMic()
      } else {
        detachCandidateMic()
      }
    },
    [attachCandidateMic, detachCandidateMic]
  )

  const teardown = useCallback((): void => {
    startSeqRef.current += 1
    detachCandidateMic()
    if (energyTimerRef.current !== null) {
      window.clearInterval(energyTimerRef.current)
      energyTimerRef.current = null
    }
    try {
      processorRef.current?.dispose()
      sourceNodeRef.current?.disconnect()
      sinkRef.current?.disconnect()
      otherSourceRef.current?.disconnect()
      primaryAnalyserRef.current?.disconnect()
      otherAnalyserRef.current?.disconnect()
    } catch {
      /* ignore */
    }
    processorRef.current = null
    sourceNodeRef.current = null
    sinkRef.current = null
    otherSourceRef.current = null
    primaryAnalyserRef.current = null
    otherAnalyserRef.current = null

    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    otherStreamRef.current?.getTracks().forEach((track) => track.stop())
    otherStreamRef.current = null

    void contextRef.current?.close().catch(() => undefined)
    contextRef.current = null
  }, [detachCandidateMic])

  const stop = useCallback((): void => {
    teardown()
    runningRef.current = false
    sourceRef.current = 'mute'
    setRunning(false)
    setSource('mute')
  }, [teardown])

  const start = useCallback(
    async (
      nextSource: 'microphone' | 'system',
      options?: { candidateContext?: boolean }
    ): Promise<boolean> => {
      teardown()
      const seq = ++startSeqRef.current
      setError('')

      let stream: MediaStream
      try {
        if (nextSource === 'microphone') {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true
            }
          })
        } else {
          /**
           * 主进程已配置好 loopback 音频，这里不会弹选择器。
           *
           * ⚠️ 这路音频是整块声卡回环，**包含本应用自己播放的声音**
           * （实测见 `_qa/r14-loopback-poc-2026-11-28.md`）。本项目目前不播放
           * 任何音频所以无影响；将来若加 TTS/提示音，先处理自我回灌再上。
           */
          const displayStream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: true
          })
          // 只要音频，视频轨立刻停掉，避免白白占用解码资源
          displayStream.getVideoTracks().forEach((track) => {
            track.stop()
            displayStream.removeTrack(track)
          })
          if (displayStream.getAudioTracks().length === 0) {
            displayStream.getTracks().forEach((track) => track.stop())
            throw new Error(
              '没有捕获到系统音频。请确认正在播放声音，且系统允许应用捕获音频。'
            )
          }
          stream = displayStream
        }
      } catch (err) {
        if (startSeqRef.current !== seq) return false
        const message = err instanceof Error ? err.message : '无法获取音频输入'
        setError(message)
        errorRef.current(message)
        setRunning(false)
        setSource('mute')
        return false
      }

      if (startSeqRef.current !== seq) {
        stream.getTracks().forEach((track) => track.stop())
        return false
      }

      streamRef.current = stream

      try {
        const context = new AudioContext()
        contextRef.current = context
        if (context.state === 'suspended') await context.resume()
        if (startSeqRef.current !== seq) {
          void context.close().catch(() => undefined)
          if (contextRef.current === context) contextRef.current = null
          stream.getTracks().forEach((track) => track.stop())
          if (streamRef.current === stream) streamRef.current = null
          return false
        }

        const mediaSource = context.createMediaStreamSource(stream)
        sourceNodeRef.current = mediaSource

        const primaryAnalyser = context.createAnalyser()
        primaryAnalyser.fftSize = 1024
        mediaSource.connect(primaryAnalyser)
        primaryAnalyserRef.current = primaryAnalyser

        /**
         * 说话人判定 v0：同时拿另一路只测电平。
         * 拿不到就留空 → 判定为 unknown → 完全退回原来的内容门槛，不影响主链路。
         */
        try {
          let probed: MediaStream | null = null
          if (nextSource === 'system') {
            probed = await navigator.mediaDevices.getUserMedia({
              audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
            })
          } else {
            const displayStream = await navigator.mediaDevices.getDisplayMedia({
              video: true,
              audio: true
            })
            displayStream.getVideoTracks().forEach((track) => {
              track.stop()
              displayStream.removeTrack(track)
            })
            probed = displayStream.getAudioTracks().length > 0 ? displayStream : null
          }
          if (startSeqRef.current !== seq) {
            probed?.getTracks().forEach((track) => track.stop())
            return false
          }
          otherStreamRef.current = probed
          if (otherStreamRef.current) {
            const otherSource = context.createMediaStreamSource(otherStreamRef.current)
            const otherAnalyser = context.createAnalyser()
            otherAnalyser.fftSize = 1024
            otherSource.connect(otherAnalyser)
            otherSourceRef.current = otherSource
            otherAnalyserRef.current = otherAnalyser
          }
        } catch {
          if (startSeqRef.current !== seq) return false
          otherStreamRef.current = null
        }

        energyTimerRef.current = window.setInterval(() => {
          const primaryDb = primaryDbRef.current
          const otherDb = otherAnalyserRef.current
            ? dbFromAnalyser(otherAnalyserRef.current)
            : Number.NEGATIVE_INFINITY
          const now = Date.now()
          const primarySamples = primarySamplesRef.current
          const otherSamples = otherSamplesRef.current
          primarySamples.push({ at: now, db: primaryDb })
          otherSamples.push({ at: now, db: otherDb })
          const cutoff = now - 2000
          while (primarySamples.length && primarySamples[0].at < cutoff) primarySamples.shift()
          while (otherSamples.length && otherSamples[0].at < cutoff) otherSamples.shift()
          const primaryPeak = trailingPeak(primarySamples, now)
          const otherPeak = trailingPeak(otherSamples, now)
          const micDb = nextSource === 'microphone' ? primaryPeak : otherPeak
          const systemDb = nextSource === 'system' ? primaryPeak : otherPeak
          window.api.asr.pushEnergy({ micDb, systemDb })

          // 临时排查开关：localStorage.ia.audioDebug = 1 时每 3 秒落一行音频诊断
          if (window.localStorage.getItem('ia.audioDebug') === '1') {
            probeTickRef.current += 1
            if (probeTickRef.current % 12 === 0) {
              window.api.diag.log(
                `[audio_probe] state=${context.state} rate=${context.sampleRate} track=${stream.getAudioTracks()[0]?.readyState ?? 'none'} primaryDb=${primaryDb.toFixed(1)} otherDb=${otherDb.toFixed(1)} pushed=${probeBytesRef.current}`
              )
              probeBytesRef.current = 0
            }
          }
        }, 250)

        const handle = await createCaptureNode(context, (pcmBuffer, db) => {
          primaryDbRef.current = db
          probeBytesRef.current += pcmBuffer.byteLength
          window.api.asr.pushAudio(pcmBuffer)
        })
        if (startSeqRef.current !== seq) {
          handle.dispose()
          return false
        }
        processorRef.current = handle
        window.api.diag.log(
          `[audio_capture] source=${nextSource} mode=${handle.mode}` +
            (handle.fallbackReason ? ` reason=${handle.fallbackReason.slice(0, 120)}` : '')
        )

        // 必须接到 destination 才会触发采集回调；
        // 用 0 增益的节点兜住，避免把自己的声音播出去造成回声。
        const sink = context.createGain()
        sink.gain.value = 0
        sinkRef.current = sink

        mediaSource.connect(handle.node)
        handle.node.connect(sink)
        sink.connect(context.destination)
        /**
         * 分析器必须挂到 sink 才会被音频线程拉取；只从 source 接出来、没有下游时
         * `getFloatTimeDomainData` 可能一直读到 0（真机实测过：ASR 有声音，电平却是 -100）。
         */
        primaryAnalyser.connect(sink)
        if (otherAnalyserRef.current) otherAnalyserRef.current.connect(sink)

        // 系统音频流被系统中断（例如停止共享）时自动复位
        stream.getAudioTracks().forEach((track) => {
          track.addEventListener('ended', () => {
            if (streamRef.current !== stream) return
            stop()
            errorRef.current('音频输入已中断')
          })
        })

        setSource(nextSource)
        setRunning(true)
        runningRef.current = true
        sourceRef.current = nextSource
        // 旁听只在系统音频主路下开：主路麦克风时它本身就在听候选人
        if (options?.candidateContext && nextSource === 'system') {
          await attachCandidateMic()
          if (startSeqRef.current !== seq) return false
        }
        return true
      } catch (err) {
        if (startSeqRef.current !== seq) return false
        teardown()
        const message = err instanceof Error ? err.message : '音频初始化失败'
        setError(message)
        errorRef.current(message)
        runningRef.current = false
        sourceRef.current = 'mute'
        setRunning(false)
        setSource('mute')
        return false
      }
    },
    [teardown, stop, attachCandidateMic]
  )

  useEffect(() => teardown, [teardown])

  return { source, running, error, start, stop, setCandidateContext }
}

