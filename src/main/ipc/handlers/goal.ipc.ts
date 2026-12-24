import { buildPriorRoundsMemory } from '../../../shared/priorMemory'
import type { InterviewGoal } from '../../../shared/types'
import { services } from '../../container'
import { createGoal, deleteGoal, loadGoals, updateGoal } from '../../store/v3Stores'
import { DATA_CHANGED, mutating } from '../guards'
import { handleTyped } from '../typedIpc'

export function registerGoalHandlers(): void {
  handleTyped('goal:list', () => loadGoals(services.database.getDataDir()))

  handleTyped(
    'goal:create',
    mutating(
      DATA_CHANGED,
      (
        _event,
        payload: { company: string; role: string; inheritRounds?: number; notes?: string }
      ) => createGoal(services.database.getDataDir(), payload)
    )
  )

  handleTyped(
    'goal:update',
    mutating(
      DATA_CHANGED,
      (
        _event,
        id: string,
        patch: Partial<Pick<InterviewGoal, 'company' | 'role' | 'inheritRounds' | 'notes'>>
      ) => updateGoal(services.database.getDataDir(), String(id ?? ''), patch)
    )
  )

  handleTyped(
    'goal:delete',
    mutating(DATA_CHANGED, (_event, id: string) => ({
      ok: deleteGoal(services.database.getDataDir(), String(id ?? ''))
    }))
  )

  handleTyped('goal:extractPriorMemory', (_event, sessionId: string, maxRounds?: number) => {
    const sessions = services.database.listSessions()
    const current = sessions.find((s) => s.id === String(sessionId ?? ''))
    const memory = buildPriorRoundsMemory(sessions, current, maxRounds ?? current?.inheritRounds ?? 2)
    return { memory, chars: memory.length }
  })
}
