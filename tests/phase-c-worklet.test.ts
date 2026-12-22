import fs from 'fs'
import path from 'path'
import vm from 'vm'
import { describe, expect, it } from 'vitest'

describe('Phase C2: audio-worklet-processor.js 重采样与 Transferable 分块', () => {
  it('48kHz 输入经跨块降采样到 16kHz，凑满 3200 样本零拷贝移交并计算 RMS dBFS', () => {
    const code = fs.readFileSync(
      path.resolve('src/renderer/public/audio-worklet-processor.js'),
      'utf-8'
    )
    const posted: Array<{ msg: { pcm: ArrayBuffer; db: number }; transfer: ArrayBuffer[] }> = []
    let ProcessorCtor!: new (opts?: unknown) => {
      port: { postMessage: (msg: { pcm: ArrayBuffer; db: number }, transfer: ArrayBuffer[]) => void }
      process: (inputs: Float32Array[][]) => boolean
    }

    class FakeAudioWorkletProcessor {
      port = {
        postMessage: (msg: { pcm: ArrayBuffer; db: number }, transfer: ArrayBuffer[]) => {
          posted.push({ msg, transfer })
        }
      }
    }

    vm.runInNewContext(code, {
      sampleRate: 48000,
      AudioWorkletProcessor: FakeAudioWorkletProcessor,
      registerProcessor: (name: string, ctor: typeof ProcessorCtor) => {
        expect(name).toBe('ia-pcm-capture')
        ProcessorCtor = ctor
      }
    })

    const proc = new ProcessorCtor()
    // 48kHz * 0.2s = 9600 输入采样 -> 3200 输出采样；按 128 采样 WebAudio 量子喂 76 帧
    const frame = new Float32Array(128).fill(0.5)
    for (let i = 0; i < 76; i += 1) {
      expect(proc.process([[frame]])).toBe(true)
    }

    expect(posted.length).toBe(1)
    expect(posted[0].msg.pcm.byteLength).toBe(6400)
    expect(posted[0].transfer[0]).toBe(posted[0].msg.pcm)
    expect(posted[0].msg.db).toBeCloseTo(20 * Math.log10(0.5), 1)
    const pcm = new Int16Array(posted[0].msg.pcm)
    expect(pcm[0]).toBe(Math.trunc(0.5 * 0x7fff))
    expect(pcm[3199]).toBe(Math.trunc(0.5 * 0x7fff))
  })
})
