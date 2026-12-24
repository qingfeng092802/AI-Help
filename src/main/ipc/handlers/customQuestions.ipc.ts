import { selectWeightedCustomQuestions } from '../../../shared/mockAnalytics'
import { services } from '../../container'
import {
  loadCustomQuestions,
  restoreCustomQuestion,
  softDeleteCustomQuestion,
  upsertCustomQuestion
} from '../../store/v3Stores'
import { DATA_CHANGED, mutating } from '../guards'
import { handleTyped } from '../typedIpc'

export function registerCustomQuestionsHandlers(): void {
  handleTyped('customQuestions:list', (_event, includeDeleted?: boolean) => {
    const all = loadCustomQuestions(services.database.getDataDir())
    return includeDeleted ? all : all.filter((q) => !q.deletedAt)
  })

  handleTyped(
    'customQuestions:upsert',
    mutating(
      DATA_CHANGED,
      (_event, payload: { id?: string; question: string; tags?: string[] }) =>
        upsertCustomQuestion(services.database.getDataDir(), payload)
    )
  )

  handleTyped(
    'customQuestions:softDelete',
    mutating(DATA_CHANGED, (_event, id: string) => ({
      ok: softDeleteCustomQuestion(services.database.getDataDir(), String(id ?? ''))
    }))
  )

  handleTyped(
    'customQuestions:restore',
    mutating(DATA_CHANGED, (_event, id: string) => ({
      ok: restoreCustomQuestion(services.database.getDataDir(), String(id ?? ''))
    }))
  )

  handleTyped('customQuestions:pickWeighted', (_event, count?: number) => {
    const all = loadCustomQuestions(services.database.getDataDir())
    return selectWeightedCustomQuestions(all, Number(count ?? 5))
  })
}
