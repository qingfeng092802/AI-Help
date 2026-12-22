import { ipcMain } from 'electron'
import { normalizeLevel, type AnswerFilterLevel } from '../../../shared/answerIntent'
import type { ASRProvider, AudioSource } from '../../../shared/types'
import { testAsrConnection } from '../../asr'
import { services, writeDiagLog } from '../../container'
import { volcanoConfig, whisperConfig } from '../../services/configBuilder'
import { handleTyped } from '../typedIpc'

export function toPcmBuffer(data: unknown): Buffer | null {
  if (Buffer.isBuffer(data)) return data.byteLength > 0 ? data : null
  if (data instanceof ArrayBuffer) return data.byteLength > 0 ? Buffer.from(data) : null
  if (ArrayBuffer.isView(data)) {
    if (data.byteLength <= 0) return null
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  }
  return null
}

export function registerAsrHandlers(): void {
  handleTyped('asr:start', async (_event, payload) => {
    const p = payload as { provider: ASRProvider; audioSource: AudioSource }
    writeDiagLog(`[asr_start] provider=${p.provider} source=${p.audioSource}`)
    services.asr.setWhisperConfig(whisperConfig(services))
    return services.asr.start({
      provider: p.provider,
      audioSource: p.audioSource,
      volcano: volcanoConfig(services),
      silenceDurationSeconds: services.settings.get('silenceDurationSeconds')
    })
  })

  handleTyped('asr:stop', () => {
    services.asr.stop()
    return true
  })

  handleTyped('asr:setCandidateContext', async (_event, enabled: boolean) => {
    const ok = await services.asr.setCandidateContextEnabled(
      Boolean(enabled),
      volcanoConfig(services)
    )
    writeDiagLog(`[candidate_context] enabled=${Boolean(enabled)} active=${ok}`)
    return ok
  })

  ipcMain.on('asr:pushCandidateAudio', (_event, data: ArrayBuffer | Uint8Array) => {
    const buffer = toPcmBuffer(data)
    if (!buffer) return
    services.asr.pushCandidateAudio(buffer)
  })

  handleTyped('asr:setDictation', async (_event, enabled: boolean) => {
    services.asr.setWhisperConfig(whisperConfig(services))
    const ok = await services.asr.setDictationEnabled(
      Boolean(enabled),
      volcanoConfig(services),
      services.settings.get('asrProvider')
    )
    writeDiagLog(
      `[dictation] enabled=${Boolean(enabled)} active=${ok} provider=${services.settings.get('asrProvider')}`
    )
    return ok
  })

  ipcMain.on('asr:pushDictationAudio', (_event, data: ArrayBuffer | Uint8Array) => {
    const buffer = toPcmBuffer(data)
    if (!buffer) return
    services.asr.pushDictationAudio(buffer)
  })

  handleTyped('asr:testConnection', (_event, provider) =>
    testAsrConnection(provider as ASRProvider, volcanoConfig(services), whisperConfig(services))
  )

  ipcMain.on('asr:pushAudio', (_event, data: ArrayBuffer | Uint8Array) => {
    const buffer = toPcmBuffer(data)
    if (!buffer) return
    services.asr.pushAudio(buffer)
  })

  ipcMain.on('asr:pushEnergy', (_event, payload: { micDb?: number; systemDb?: number }) => {
    const micDb = Number(payload?.micDb)
    const systemDb = Number(payload?.systemDb)
    if (!Number.isFinite(micDb) || !Number.isFinite(systemDb)) return
    services.asr.setEnergySnapshot({ micDb, systemDb })
  })

  handleTyped('asr:setAnswerFilterLevel', (_event, level) => {
    const next = normalizeLevel(level as AnswerFilterLevel)
    services.asr.setAnswerFilterLevel(next)
    services.settings.patch({ answerFilterLevel: next })
    return next
  })
}
