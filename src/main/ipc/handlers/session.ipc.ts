import { app, dialog, ipcMain } from 'electron'
import path from 'path'
import {
  buildExportFileName,
  EXPORT_FORMATS,
  type ExportFormat,
  type ExportSessionResult
} from '../../../shared/export'
import { abortActiveAsk, services, writeDiagLog } from '../../container'
import { writeSessionExport } from '../../export'
import { broadcastToAll, getMainWindow } from '../../windows'
import {
  DATA_CHANGED,
  MAX_TURN_TEXT,
  mutating,
  pickWritable,
  SESSION_WRITABLE_KEYS,
  TURN_WRITABLE_KEYS
} from '../guards'
import { clearAnswerLanguageState } from './ai.ipc'

export function registerSessionHandlers(): void {
  ipcMain.handle('session:list', () => services.database.listSessions())

  ipcMain.handle(
    'session:create',
    (
      _event,
      input: {
        title: string
        role?: string
        context?: string
        activeKBIds?: string[]
        kind?: 'formal' | 'mock'
      }
    ) => {
      const session = services.database.createSession(input)
      broadcastToAll('data:changed')
      return session
    }
  )

  ipcMain.handle('session:update', (_event, id: string, patch: Record<string, unknown>) => {
    const safe = pickWritable(patch, SESSION_WRITABLE_KEYS)
    const session = services.database.updateSession(id, safe)
    if (safe.endedAt) {
      services.asr.stop()
      abortActiveAsk()
      clearAnswerLanguageState(id)
      broadcastToAll('session:ended', { sessionId: id })
    }
    broadcastToAll('data:changed')
    return session
  })

  ipcMain.handle(
    'session:end',
    mutating(DATA_CHANGED, (_event, id: string) => {
      const session = services.database.updateSession(id, { endedAt: Date.now() })
      services.asr.stop()
      abortActiveAsk()
      clearAnswerLanguageState(id)
      broadcastToAll('session:ended', { sessionId: id })
      return session
    })
  )

  ipcMain.handle('session:getScreenshot', async (_event, turnId: string) => {
    for (const session of services.database.listSessions()) {
      const turn = session.turns.find((item) => item.id === turnId)
      if (!turn) continue
      const value = turn.screenshotData
      if (!value) return null

      if (value.startsWith('data:')) {
        const rel = await services.shots.saveAsync(turn.id, value)
        if (rel) {
          services.database.setTurnScreenshot(session.id, turn.id, rel)
          return (await services.shots.readAsync(rel)) ?? value
        }
        return value
      }

      return services.shots.readAsync(value)
    }
    return null
  })

  ipcMain.handle(
    'session:export',
    async (
      _event,
      payload: { sessionId: string; format: ExportFormat }
    ): Promise<ExportSessionResult> => {
      const session = services.database
        .listSessions()
        .find((item) => item.id === payload?.sessionId)
      if (!session) return { ok: false, error: '找不到这场面试记录' }

      const meta = EXPORT_FORMATS.find((item) => item.id === payload?.format)
      if (!meta) return { ok: false, error: '不支持的导出格式' }

      const mainWindow = getMainWindow()
      const dialogOptions: Electron.SaveDialogOptions = {
        title: '导出面试记录',
        defaultPath: path.join(app.getPath('downloads'), buildExportFileName(session, meta.id)),
        filters: [
          { name: meta.label, extensions: [meta.ext.replace('.', '')] },
          { name: '所有文件', extensions: ['*'] }
        ]
      }
      const picked = mainWindow
        ? await dialog.showSaveDialog(mainWindow, dialogOptions)
        : await dialog.showSaveDialog(dialogOptions)
      if (picked.canceled || !picked.filePath) return { ok: false, canceled: true }

      try {
        const written = writeSessionExport(session, meta.id, picked.filePath, {
          dataDir: services.settings.get('dataDir')
        })
        return { ok: true, path: written.path, shots: written.shots }
      } catch (error) {
        return {
          ok: false,
          error: `导出失败：${error instanceof Error ? error.message : String(error)}`
        }
      }
    }
  )

  ipcMain.handle('session:delete', (_event, id: string) => {
    const shotsToRemove =
      services.database
        .listSessions()
        .find((item) => item.id === id)
        ?.turns.map((turn) => turn.screenshotData)
        .filter((value): value is string => !!value && value.startsWith('shots/')) ?? []
    const result = services.database.deleteSession(id)
    if (result) {
      void services.shots.removeAllAsync(shotsToRemove)
      clearAnswerLanguageState(id)
    }
    broadcastToAll('data:changed')
    return result
  })

  ipcMain.handle(
    'session:addTurn',
    mutating(
      DATA_CHANGED,
      (
        _event,
        sessionId: string,
        input: {
          question: string
          answer: string
          speakerLabel?: 'unknown' | 'candidate' | 'interviewer'
        }
      ) => {
        if (typeof sessionId !== 'string' || !sessionId) throw new Error('会话 ID 无效')
        if (!input || typeof input.question !== 'string' || typeof input.answer !== 'string') {
          throw new Error('问答内容必须是字符串')
        }
        const label =
          input.speakerLabel === 'candidate' || input.speakerLabel === 'interviewer'
            ? input.speakerLabel
            : 'unknown'
        return services.database.addTurn(sessionId, {
          question: input.question.slice(0, MAX_TURN_TEXT),
          answer: input.answer.slice(0, MAX_TURN_TEXT),
          speakerLabel: label
        })
      }
    )
  )

  ipcMain.handle(
    'session:updateTurn',
    mutating(
      DATA_CHANGED,
      (_event, sessionId: string, turnId: string, patch: Record<string, unknown>) =>
        services.database.updateTurn(sessionId, turnId, pickWritable(patch, TURN_WRITABLE_KEYS))
    )
  )

  ipcMain.handle(
    'ai:overrideLastSpoken',
    mutating(
      DATA_CHANGED,
      (_event, payload: { sessionId: string; text: string; turnId?: string }) => {
        const sessionId = String(payload?.sessionId ?? '')
        const text = String(payload?.text ?? '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, MAX_TURN_TEXT)
        if (!text) return { ok: false, error: '纠偏内容不能为空' }

        const session = services.database.listSessions().find((item) => item.id === sessionId)
        const list = session?.turns ?? []
        const wanted = String(payload?.turnId ?? '')
        const target = wanted
          ? list.find((item) => item.id === wanted)
          : [...list].sort((a, b) => a.createdAt - b.createdAt).at(-1)
        if (!target) return { ok: false, error: '没有找到可修正的那一轮问答' }

        services.database.updateTurn(sessionId, target.id, {
          actualSpokenAnswer: text,
          truthSource: 'manual_override'
        })
        writeDiagLog(
          `[override] turn=${target.id} source=manual chars=${text.length} text=${JSON.stringify(text)}`
        )
        return { ok: true, turnId: target.id, question: target.question }
      }
    )
  )

  ipcMain.handle(
    'session:deleteTurn',
    mutating(DATA_CHANGED, (_event, sessionId: string, turnId: string) => {
      const session = services.database.listSessions().find((item) => item.id === sessionId)
      const rel = session?.turns.find((item) => item.id === turnId)?.screenshotData
      const result = services.database.deleteTurn(sessionId, turnId)
      if (result && rel && rel.startsWith('shots/')) void services.shots.removeAsync(rel)
      return result
    })
  )
}
