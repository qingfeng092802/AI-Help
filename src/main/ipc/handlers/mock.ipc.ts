import { ipcMain } from 'electron'
import {
  evaluateMockAnswer,
  generateMockFollowup,
  generateMockSummary,
  startMockInterview,
  type MockEvaluateInput,
  type MockStartInput
} from '../../services/mockInterviewService'
import { DATA_CHANGED, mutatingAsync } from '../guards'

export function registerMockHandlers(): void {
  ipcMain.handle(
    'mock:start',
    mutatingAsync(DATA_CHANGED, async (_event, payload: MockStartInput) => startMockInterview(payload))
  )

  ipcMain.handle(
    'mock:evaluate',
    mutatingAsync(DATA_CHANGED, async (_event, payload: MockEvaluateInput) =>
      evaluateMockAnswer(payload)
    )
  )

  ipcMain.handle(
    'mock:followup',
    mutatingAsync(DATA_CHANGED, async (_event, payload: { sessionId?: string; turnId?: string }) =>
      generateMockFollowup(payload)
    )
  )

  ipcMain.handle(
    'mock:summary',
    mutatingAsync(DATA_CHANGED, async (_event, sessionId: string) => generateMockSummary(sessionId))
  )
}
