/* eslint-disable no-undef */
/**
 * 独立音频渲染线程采集处理器（C2）。
 *
 * - 在 AudioWorkletGlobalScope 中完成跨块线性重采样至 16kHz、Float32 → Int16 PCM 与 RMS dBFS；
 * - 按 3200 样本（200ms @ 16kHz）攒满后通过 Transferable ArrayBuffer 零拷贝移交主线程；
 * - 独立外链文件置于 public/，满足生产严格 CSP（script-src 'self'，无 'unsafe-inline'/data:）。
 */
const TARGET_RATE = 16000
const CHUNK_SAMPLES = 3200

class IaPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super()
    const processorOptions = (options && options.processorOptions) || {}
    this.targetRate = processorOptions.targetSampleRate || TARGET_RATE
    this.chunkSamples = processorOptions.chunkSamples || CHUNK_SAMPLES
    this.ratio = sampleRate / this.targetRate
    this.phase = 0
    this.prevSample = 0
    this.out = new Int16Array(this.chunkSamples)
    this.outLen = 0
    this.sumSq = 0
    this.inCount = 0
  }

  process(inputs) {
    const input = inputs && inputs[0]
    const channel = input && input[0]
    if (!channel || channel.length === 0) return true

    for (let i = 0; i < channel.length; i += 1) {
      const s = channel[i]
      this.sumSq += s * s
    }
    this.inCount += channel.length

    while (this.phase < channel.length) {
      const index = Math.floor(this.phase)
      const fraction = this.phase - index
      const a = index < 0 ? this.prevSample : channel[index]
      const b = index + 1 < channel.length ? channel[index + 1] : a
      const raw = a + (b - a) * fraction
      const clamped = raw < -1 ? -1 : raw > 1 ? 1 : raw
      this.out[this.outLen] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
      this.outLen += 1

      if (this.outLen >= this.chunkSamples) {
        const rms = this.inCount > 0 ? Math.sqrt(this.sumSq / this.inCount) : 0
        const db = rms > 0 ? Math.max(-100, 20 * Math.log10(rms)) : Number.NEGATIVE_INFINITY
        const transfer = this.out
        this.port.postMessage({ pcm: transfer.buffer, db }, [transfer.buffer])
        this.out = new Int16Array(this.chunkSamples)
        this.outLen = 0
        this.sumSq = 0
        this.inCount = 0
      }

      this.phase += this.ratio
    }

    this.prevSample = channel[channel.length - 1]
    this.phase -= channel.length
    return true
  }
}

registerProcessor('ia-pcm-capture', IaPcmCaptureProcessor)
