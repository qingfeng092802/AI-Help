/**
 * 音频格式转换（渲染端共用）。
 *
 * 原来这两个函数写在 `overlay/useAudioCapture.ts` 里，只有提示板用。
 * 模拟面试的「语音作答」也要把麦克风音频变成 16k/单声道/PCM16 再推给主进程，
 * 复制一份就是两份真相：一边改了重采样精度、另一边还是旧的，谁也不知道哪条对。
 */

/** 目标采样率，与主进程 ASR 管线的约定保持一致 */
export const TARGET_SAMPLE_RATE = 16_000

/**
 * 线性插值重采样。
 *
 * 不用 OfflineAudioContext：音频是实时流，攒一小块就送，等不起一次离线渲染；
 * 也不引第三方库 —— 语音识别对这一点点插值误差不敏感。
 */
export function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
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
export function floatToPCM16(input: Float32Array): Int16Array {
  const output = new Int16Array(input.length)
  for (let i = 0; i < input.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, input[i]))
    output[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
  }
  return output
}