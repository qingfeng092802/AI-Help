import { useCallback, useEffect, useRef, useState } from 'react'

export type CaptureSource = 'microphone' | 'system' | 'mute'

/** 目标采样率，与原版 VAD / 识别管线一致 */
const TARGET_SAMPLE_RATE = 16_000

/** 线性插值重采样（够用且开销低，避免引入额外依赖） */
function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input
  const ratio = fromRate / toRate
  const outputLength = Math.floor(input.length / ratio)
  const output = new Float32Array(outputLength)
  for (let i = 0; i < outputLength; i += 1) {
    const position = i * ratio
    const index = Math.floor(position)
    const fraction = position - index
    const a = input[index] ?? 0
    const b = input[index + 1] ?? a
    output[i] = a + (b - a) * fraction
  }
  return output
}

/** Float32 [-1,1] → PCM16 */
function floatToPCM16(input: Float32Array): Int16Array {
  const output = new Int16Array(input.length)
  for (let i = 0; i < input.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, input[i]))
    output[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
  }
  return output
}

export interface AudioCaptureState {
  source: CaptureSource
  running: boolean
  error: string
  start: (source: 'microphone' | 'system') => Promise<boolean>
  stop: () => void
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
export function useAudioCapture(onError: (message: string) => void): AudioCaptureState {
  const [source, setSource] = useState<CaptureSource>('mute')
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')

  const streamRef = useRef<MediaStream | null>(null)
  const contextRef = useRef<AudioContext | null>(null)
  const processorRef = useRef<ScriptProcessorNode | null>(null)
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const sinkRef = useRef<GainNode | null>(null)
  const errorRef = useRef(onError)
  errorRef.current = onError

  const teardown = useCallback((): void => {
    try {
      processorRef.current?.disconnect()
      sourceRef.current?.disconnect()
      sinkRef.current?.disconnect()
    } catch {
      /* ignore */
    }
    processorRef.current = null
    sourceRef.current = null
    sinkRef.current = null

    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null

    void contextRef.current?.close().catch(() => undefined)
    contextRef.current = null
  }, [])

  const stop = useCallback((): void => {
    teardown()
    setRunning(false)
    setSource('mute')
  }, [teardown])

  const start = useCallback(
    async (nextSource: 'microphone' | 'system'): Promise<boolean> => {
      teardown()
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
          // 主进程已配置好 loopback 音频，这里不会弹选择器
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
        const message = err instanceof Error ? err.message : '无法获取音频输入'
        setError(message)
        errorRef.current(message)
        setRunning(false)
        setSource('mute')
        return false
      }

      streamRef.current = stream

      const context = new AudioContext()
      contextRef.current = context
      if (context.state === 'suspended') await context.resume()

      const mediaSource = context.createMediaStreamSource(stream)
      sourceRef.current = mediaSource

      const processor = context.createScriptProcessor(4096, 1, 1)
      processorRef.current = processor

      processor.onaudioprocess = (event): void => {
        const channel = event.inputBuffer.getChannelData(0)
        const resampled = resample(channel, context.sampleRate, TARGET_SAMPLE_RATE)
        const pcm = floatToPCM16(resampled)
        // 拷贝一份再发送，避免 buffer 被复用
        const copy = new Int16Array(pcm)
        window.api.asr.pushAudio(copy.buffer as ArrayBuffer)
      }

      // 必须接到 destination 才会触发 onaudioprocess；
      // 用 0 增益的节点兜住，避免把自己的声音播出去造成回声。
      const sink = context.createGain()
      sink.gain.value = 0
      sinkRef.current = sink

      mediaSource.connect(processor)
      processor.connect(sink)
      sink.connect(context.destination)

      // 系统音频流被系统中断（例如停止共享）时自动复位
      stream.getAudioTracks().forEach((track) => {
        track.addEventListener('ended', () => {
          stop()
          errorRef.current('音频输入已中断')
        })
      })

      setSource(nextSource)
      setRunning(true)
      return true
    },
    [teardown, stop]
  )

  useEffect(() => teardown, [teardown])

  return { source, running, error, start, stop }
}

