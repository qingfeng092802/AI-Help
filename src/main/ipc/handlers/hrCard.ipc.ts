import {
  buildHrPreparedQAs,
  formatHrContextBlock,
  hasAnyHrHardFacts,
  HR_HARD_FACTS_KB_NAME
} from '../../../shared/hrCard'
import type { HrHardFacts } from '../../../shared/types'
import { services } from '../../container'
import { clearHrCard, loadHrCard, saveHrCard } from '../../store/v3Stores'
import { DATA_CHANGED, mutating } from '../guards'
import { handleTyped } from '../typedIpc'

/**
 * 将 HR 硬信息卡同步到专用知识库（通道 1：preparedAnswers 零延迟命中）
 * 不修改任何冻结的 Prompt 文件。
 */
function syncHrPreparedKnowledgeBase(facts: HrHardFacts): void {
  const db = services.database
  const qas = buildHrPreparedQAs(facts)
  const existing = db.listKnowledgeBases().find((kb) => kb.name === HR_HARD_FACTS_KB_NAME)

  if (qas.length === 0) {
    if (existing) {
      for (const entry of existing.entries) {
        db.deleteEntry(existing.id, entry.id)
      }
    }
    return
  }

  const targetKb =
    existing ??
    db.createKnowledgeBase(HR_HARD_FACTS_KB_NAME, '由 HR 硬信息卡自动同步的标准 Q&A（零延迟命中）')

  // 清理旧的自动同步条目，再写入最新 6 条标准口径
  for (const entry of [...targetKb.entries]) {
    if (entry.source === 'hr-hard-facts') {
      db.deleteEntry(targetKb.id, entry.id)
    }
  }
  for (const qa of qas) {
    const created = db.addEntry(targetKb.id, {
      title: qa.title,
      content: qa.content,
      source: 'hr-hard-facts'
    })
    if (created && qa.aliases.length > 0) {
      db.updateEntry(targetKb.id, created.id, { aliases: qa.aliases, isEnabled: true })
    }
  }
}

export function registerHrCardHandlers(): void {
  handleTyped('hrCard:get', () => {
    const facts = loadHrCard(services.database.getDataDir())
    return {
      facts,
      contextBlock: formatHrContextBlock(facts),
      qaCount: buildHrPreparedQAs(facts).length
    }
  })

  handleTyped(
    'hrCard:save',
    mutating(DATA_CHANGED, (_event, payload: Partial<HrHardFacts>) => {
      const facts = saveHrCard(services.database.getDataDir(), payload)
      syncHrPreparedKnowledgeBase(facts)
      return {
        facts,
        contextBlock: formatHrContextBlock(facts),
        qaCount: buildHrPreparedQAs(facts).length,
        hasFacts: hasAnyHrHardFacts(facts)
      }
    })
  )

  handleTyped(
    'hrCard:clear',
    mutating(DATA_CHANGED, () => {
      const facts = clearHrCard(services.database.getDataDir())
      syncHrPreparedKnowledgeBase(facts)
      return { facts, contextBlock: '', qaCount: 0 }
    })
  )
}
