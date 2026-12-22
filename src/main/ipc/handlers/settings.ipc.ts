import { app, dialog } from 'electron'
import fs from 'fs'
import path from 'path'
import { PROVIDERS } from '../../../shared/providers'
import type { AppSettings } from '../../../shared/types'
import { replaceStorage, services } from '../../container'
import {
  backupSqliteBeforeRestore,
  buildBackupDocument,
  parseAndValidateBackup
} from '../../store/backup'
import { Database } from '../../store/database'
import { migrateDataDir } from '../../store/migrate'
import { ScreenshotStore } from '../../store/shots'
import { getUpdaterController } from '../../updater'
import { getMainWindow } from '../../windows'
import {
  assertValidProvider,
  assertValidSecretKey,
  DATA_AND_SETTINGS,
  mutating,
  mutatingAsync,
  sanitizeSettingsPatch,
  SETTINGS_CHANGED
} from '../guards'
import { clearAllAnswerLanguageStates } from './ai.ipc'
import { handleTyped } from '../typedIpc'

export function registerUpdaterHandlers(): void {
  handleTyped('updater:check', async () => getUpdaterController().check())
  handleTyped('updater:download', async () => getUpdaterController().download())
  handleTyped('updater:install', () => getUpdaterController().install())
  handleTyped('updater:state', () => getUpdaterController().getState())
}

export function registerSettingsHandlers(): void {
  handleTyped(
    'settings:get',
    (): AppSettings & { apiKeyMasked: Record<string, string>; searchKeyMasked: string } => {
      const all = services.settings.all()
      const apiKeyMasked: Record<string, string> = {}
      for (const provider of Object.keys(PROVIDERS)) {
        apiKeyMasked[provider] = services.secrets.masked(`api-key-${provider}`)
      }
      const searchKeyMasked = services.secrets.masked(`search-api-key-${all.searchProvider}`)
      return { ...all, apiKeyMasked, searchKeyMasked }
    }
  )

  handleTyped(
    'settings:patch',
    mutating(SETTINGS_CHANGED, (_event, patch: Partial<AppSettings>) => {
      return services.settings.patch(sanitizeSettingsPatch(patch))
    })
  )

  handleTyped(
    'settings:setApiKey',
    mutating(SETTINGS_CHANGED, (_event, provider: string, key: string) => {
      const validProvider = assertValidProvider(provider)
      services.secrets.write(`api-key-${validProvider}`, key)
      return services.secrets.masked(`api-key-${validProvider}`)
    })
  )

  handleTyped(
    'settings:setAsrCredential',
    mutating(SETTINGS_CHANGED, (_event, name: string, value: string) => {
      const validKey = assertValidSecretKey(name)
      services.secrets.write(validKey, value)
      return services.secrets.masked(validKey)
    })
  )

  handleTyped('settings:getAsrCredentialMasked', (_event, name: string) =>
    services.secrets.masked(assertValidSecretKey(name))
  )

  handleTyped(
    'settings:chooseDataDir',
    mutatingAsync(
      DATA_AND_SETTINGS,
      async () => {
        const window = getMainWindow()
        const dialogOptions: Electron.OpenDialogOptions = {
          title: '选择数据存储位置',
          properties: ['openDirectory', 'createDirectory']
        }
        const result = window
          ? await dialog.showOpenDialog(window, dialogOptions)
          : await dialog.showOpenDialog(dialogOptions)
        if (result.canceled || result.filePaths.length === 0) return null

        const parent = result.filePaths[0]
        const target = path.join(parent, 'InterviewAssistantData')
        const previous = services.settings.get('dataDir')

        try {
          services.database.flush()
          fs.mkdirSync(target, { recursive: true })
          migrateDataDir(previous, target)

          const nextDatabase = new Database(target)
          const nextShots = new ScreenshotStore(target)

          services.settings.patch({ dataDir: target })
          replaceStorage(nextDatabase, nextShots)
          clearAllAnswerLanguageStates()
          return target
        } catch (error) {
          throw new Error(
            error instanceof Error
              ? `切换数据目录失败（原数据目录未改动）：${error.message}`
              : '切换数据目录失败（原数据目录未改动）'
          )
        }
      },
      (target) => target !== null
    )
  )

  handleTyped(
    'settings:clearAllData',
    mutating(DATA_AND_SETTINGS, () => {
      services.database.clearAll()
      services.database.removeAllShots()
      clearAllAnswerLanguageStates()
      return true
    })
  )

  handleTyped('settings:exportBackup', async () => {
    const window = getMainWindow()
    const dateTag = new Date().toISOString().slice(0, 10)
    const dialogOptions: Electron.SaveDialogOptions = {
      title: '导出全库备份（不含 shots/ 图片目录）',
      defaultPath: path.join(app.getPath('downloads'), `interview-assistant-backup-${dateTag}.json`),
      filters: [{ name: 'JSON 备份', extensions: ['json'] }]
    }
    const picked = window
      ? await dialog.showSaveDialog(window, dialogOptions)
      : await dialog.showSaveDialog(dialogOptions)
    if (picked.canceled || !picked.filePath) return { ok: false as const, canceled: true }

    try {
      const raw = services.database.exportRaw()
      const doc = buildBackupDocument(raw, app.getVersion())
      fs.writeFileSync(picked.filePath, JSON.stringify(doc, null, 2), 'utf-8')
      return {
        ok: true as const,
        path: picked.filePath,
        kbCount: raw.knowledgeBases.length,
        sessionCount: raw.sessions.length,
        hasShotsDir: fs.existsSync(services.database.getShotsDir())
      }
    } catch (error) {
      return {
        ok: false as const,
        error: `导出备份失败：${error instanceof Error ? error.message : String(error)}`
      }
    }
  })

  handleTyped(
    'settings:importBackup',
    mutatingAsync(
      DATA_AND_SETTINGS,
      async () => {
        const window = getMainWindow()
        const dialogOptions: Electron.OpenDialogOptions = {
          title: '从备份恢复全库',
          properties: ['openFile'],
          filters: [{ name: 'JSON 备份', extensions: ['json'] }]
        }
        const picked = window
          ? await dialog.showOpenDialog(window, dialogOptions)
          : await dialog.showOpenDialog(dialogOptions)
        if (picked.canceled || picked.filePaths.length === 0) {
          return { ok: false as const, canceled: true }
        }

        const filePath = picked.filePaths[0]
        let rawText: string
        try {
          rawText = fs.readFileSync(filePath, 'utf-8')
        } catch (error) {
          return {
            ok: false as const,
            error: `读取备份文件失败：${error instanceof Error ? error.message : String(error)}`
          }
        }

        const validated = parseAndValidateBackup(rawText)
        if (!validated.ok) return { ok: false as const, error: validated.error }

        try {
          services.database.flush()
          const backupFile = backupSqliteBeforeRestore(services.database.path)
          services.database.importRaw(validated.data)
          clearAllAnswerLanguageStates()
          return {
            ok: true as const,
            kbCount: validated.kbCount,
            sessionCount: validated.sessionCount,
            backupFile
          }
        } catch (error) {
          return {
            ok: false as const,
            error: `恢复备份失败：${error instanceof Error ? error.message : String(error)}`
          }
        }
      },
      (result) => Boolean(result && 'ok' in result && result.ok)
    )
  )
}
