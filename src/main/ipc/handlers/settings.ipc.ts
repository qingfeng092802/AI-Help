import { dialog, ipcMain } from 'electron'
import fs from 'fs'
import path from 'path'
import { PROVIDERS } from '../../../shared/providers'
import type { AppSettings } from '../../../shared/types'
import { replaceStorage, services } from '../../container'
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

export function registerUpdaterHandlers(): void {
  ipcMain.handle('updater:check', async () => getUpdaterController().check())
  ipcMain.handle('updater:download', async () => getUpdaterController().download())
  ipcMain.handle('updater:install', () => getUpdaterController().install())
  ipcMain.handle('updater:state', () => getUpdaterController().getState())
}

export function registerSettingsHandlers(): void {
  ipcMain.handle(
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

  ipcMain.handle(
    'settings:patch',
    mutating(SETTINGS_CHANGED, (_event, patch: Partial<AppSettings>) => {
      return services.settings.patch(sanitizeSettingsPatch(patch))
    })
  )

  ipcMain.handle(
    'settings:setApiKey',
    mutating(SETTINGS_CHANGED, (_event, provider: string, key: string) => {
      const validProvider = assertValidProvider(provider)
      services.secrets.write(`api-key-${validProvider}`, key)
      return services.secrets.masked(`api-key-${validProvider}`)
    })
  )

  ipcMain.handle(
    'settings:setAsrCredential',
    mutating(SETTINGS_CHANGED, (_event, name: string, value: string) => {
      const validKey = assertValidSecretKey(name)
      services.secrets.write(validKey, value)
      return services.secrets.masked(validKey)
    })
  )

  ipcMain.handle('settings:getAsrCredentialMasked', (_event, name: string) =>
    services.secrets.masked(assertValidSecretKey(name))
  )

  ipcMain.handle(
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

  ipcMain.handle(
    'settings:clearAllData',
    mutating(DATA_AND_SETTINGS, () => {
      services.database.clearAll()
      services.database.removeAllShots()
      clearAllAnswerLanguageStates()
      return true
    })
  )
}
