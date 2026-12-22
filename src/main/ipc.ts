import { AIError } from './ai'
import {
  closeDatabase,
  flushDatabase,
  initServices,
  readSettings,
  stopDuoServer
} from './container'
import { installSenderGuard } from './ipc/guards'
import { registerAiHandlers } from './ipc/handlers/ai.ipc'
import { registerAsrHandlers } from './ipc/handlers/asr.ipc'
import { registerKnowledgeHandlers } from './ipc/handlers/kb.ipc'
import { registerMockHandlers } from './ipc/handlers/mock.ipc'
import { registerSessionHandlers } from './ipc/handlers/session.ipc'
import {
  registerSettingsHandlers,
  registerUpdaterHandlers
} from './ipc/handlers/settings.ipc'
import {
  registerAppHandlers,
  registerCaptureHandlers,
  registerWindowHandlers,
  setShortcutUpdater
} from './ipc/handlers/window.ipc'

export {
  AIError,
  closeDatabase,
  flushDatabase,
  initServices,
  readSettings,
  setShortcutUpdater,
  stopDuoServer
}

export function registerIpcHandlers(): void {
  installSenderGuard()
  registerSettingsHandlers()
  registerAiHandlers()
  registerKnowledgeHandlers()
  registerSessionHandlers()
  registerMockHandlers()
  registerAsrHandlers()
  registerCaptureHandlers()
  registerWindowHandlers()
  registerAppHandlers()
  registerUpdaterHandlers()
}
