import {
  evaluateMockAnswer,
  generateMockFollowup,
  generateMockSummary,
  startMockInterview,
  type MockEvaluateInput,
  type MockStartInput
} from '../../services/mockInterviewService'
import { DATA_CHANGED, mutatingAsync } from '../guards'
import { handleTyped } from '../typedIpc'

export function registerMockHandlers(): void {
  handleTyped(
    'mock:start',
    mutatingAsync(DATA_CHANGED, async (_event, payload: MockStartInput) => startMockInterview(payload))
  )

  handleTyped(
    'mock:evaluate',
    mutatingAsync(DATA_CHANGED, async (_event, payload: MockEvaluateInput) =>
      evaluateMockAnswer(payload)
    )
  )

  handleTyped(
    'mock:followup',
    mutatingAsync(DATA_CHANGED, async (_event, payload: { sessionId?: string; turnId?: string }) =>
      generateMockFollowup(payload)
    )
  )

  handleTyped(
    'mock:summary',
    mutatingAsync(DATA_CHANGED, async (_event, sessionId: string) => generateMockSummary(sessionId))
  )
}
