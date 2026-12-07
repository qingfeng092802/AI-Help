import { useCallback, useEffect, useRef, useState } from 'react'
import { TARGET_SAMPLE_RATE, floatToPCM16, resample } from '@shared/pcm'

/**
 * 口述麦克风。
 *
 * 模拟面试的「语音作答」用：只采麦克风、只推音频，不做电平判定也不判说话人——
 * 这里听到的每一句都是用户自己的回答，没有「谁在说」的问题。
 *
 * 与提示板的 `useAudioCapture` 刻意不复用：那个 hook 要处理系统回环、
 * 双路电平、说话人门控、旁听通道，把它塞进主窗口会连带拖进一堆
 * 只属于提示板的约束（sink 到 destination、source 切换语义、镜像状态）。
 * 这里需要的东西很少，写清楚反而更好维护。
 */
export interface DictationState {
  /** 是否正在采集 */
  listening: boolean
  /** 最近一次错误（给用户看的原文） */
  error: string
  start: () => Promise<boolean>
  stop: () => void
}

export function useDictation(onAudio: (chunk: ArrayBuffer) => void): DictationState {
  const [listening, setListening] = useState(false)
  const [error, setError] = useState('')

  const streamRef = useRef<MediaStream | null>(null)
  const contextRef = useRef<AudioContext | null>(null)
  const processorRef = useRef<ScriptProcessorNode | null>(null)
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const sinkRef = useRef<GainNode | null>(null)
  const onAudioRef = useRef(onAudio)
  onAudioRef.current = onAudio

  const teardown = useCallback((): void => {
    try {
      if (processorRef.current) {
        processorRef.current.onaudioprocess = null
        processorRef.current.disconnect()
      }
    } catch {
      /* ignore */
    }
    processorRef.current = null
    try {
      sourceRef.current?.disconnect()
    } catch {
      /* ignore */
    }
    sourceRef.current = null
    try {
      sinkRef.current?.disconnect()
    } catch {
      /* ignore */
    }
    sinkRef.current = null
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (contextRef.current && contextRef.current.state !== 'closed') {
      void contextRef.current.close().catch(() => undefined)
    }
    contextRef.current = null
  }, [])

  const stop = useCallback((): void => {
    teardown()
    setListening(false)
  }, [teardown])

  const start = useCallback(async (): Promise<boolean> => {
    setError('')
    teardown()

    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          // 口述要的是「我说的话」，回声消除与降噪会让识别更准；
          // 自动增益会让小声说话也进得来
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      })
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'NotAllowedError'
          ? '麦克风被拒绝了。请在系统设置里允许本应用使用麦克风。'
          : '打不开麦克风，请检查设备是否被其他程序占用。'
      setError(message)
      setListening(false)
      return false
    }

    try {
      const context = new AudioContext()
      const source = context.createMediaStreamSource(stream)
      // 4096 帧 @48k ≈ 85ms 一块：够小到延迟可接受，够大到 IPC 不刷屏
      const processor = context.createScriptProcessor(4096, 1, 1)
      // 必须接到 destination 才会持续触发 onaudioprocess；
      // 用 0 增益把它静音，否则麦克风原声会被播出来（啸叫）
      const sink = context.createGain()
      sink.gain.value = 0

      processor.onaudioprocess = (event): void => {
        const input = event.inputBuffer.getChannelData(0)
        const resampled = resample(input, context.sampleRate, TARGET_SAMPLE_RATE)
        const pcm = floatToPCM16(resampled)
        // 复制一份独立的 ArrayBuffer：原始视图会被复用
        const copy = new Int16Array(pcm)
        onAudioRef.current(copy.buffer)
      }

      source.connect(processor)
      processor.connect(sink)
      sink.connect(context.destination)

      streamRef.current = stream
      contextRef.current = context
      sourceRef.current = source
      processorRef.current = processor
      sinkRef.current = sink
      setListening(true)
      return true
    } catch (err) {
      stream.getTracks().forEach((track) => track.stop())
      setError(err instanceof Error ? err.message : '音频初始化失败')
      setListening(false)
      return false
    }
  }, [teardown])

  // 组件卸载时一定要释放设备，否则麦克风指示灯一直亮着
  useEffect(() => () => teardown(), [teardown])

  return { listening, error, start, stop }
}