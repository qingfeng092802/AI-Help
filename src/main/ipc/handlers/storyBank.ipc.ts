import { searchStarStories } from '../../../shared/storyBank'
import type { StarStory } from '../../../shared/types'
import { services } from '../../container'
import { deleteStarStory, loadStarStories, upsertStarStory } from '../../store/v3Stores'
import { DATA_CHANGED, mutating } from '../guards'
import { handleTyped } from '../typedIpc'

export function registerStoryBankHandlers(): void {
  handleTyped('storyBank:list', () => loadStarStories(services.database.getDataDir()))

  handleTyped(
    'storyBank:upsert',
    mutating(DATA_CHANGED, (_event, payload: Partial<StarStory> & { id?: string }) =>
      upsertStarStory(services.database.getDataDir(), payload)
    )
  )

  handleTyped(
    'storyBank:delete',
    mutating(DATA_CHANGED, (_event, id: string) => ({
      ok: deleteStarStory(services.database.getDataDir(), String(id ?? ''))
    }))
  )

  handleTyped('storyBank:search', (_event, query: string, topK?: number) => {
    const stories = loadStarStories(services.database.getDataDir())
    return searchStarStories(stories, String(query ?? ''), topK ?? 5)
  })
}
