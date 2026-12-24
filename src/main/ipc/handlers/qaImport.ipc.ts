import { parseAndCheckQaDuplicates } from '../../../shared/qaImport'
import type { QaImportAction, QaImportCandidate } from '../../../shared/types'
import { callAIModel } from '../../ai'
import { services } from '../../container'
import { currentAPIConfig } from '../../services/configBuilder'
import { DATA_CHANGED, mutating } from '../guards'
import { handleTyped } from '../typedIpc'

const QA_FORMAT_SYSTEM_PROMPT =
  '你是一名面试题库整理助手。请把用户粘贴的原始面经整理成清晰的问答对格式：\n' +
  '每题严格使用以下格式输出，不要输出多余寒暄或解释：\n' +
  'Q: 问题内容\n' +
  'A: 参考回答或要点（如果原文没有答案，请给出一句简明扼要的答题要点占位）\n\n' +
  '请保留原文的技术术语、数字与真实场景，不要杜撰未提及的经历。'

export function registerQaImportHandlers(): void {
  handleTyped(
    'qaImport:parseAndCheck',
    async (
      _event,
      payload: { rawText: string; targetKbId?: string; useAiFormat?: boolean }
    ) => {
      const rawText = String(payload?.rawText ?? '').trim()
      if (!rawText) return { candidates: [], usedAi: false }

      const kbs = services.database.listKnowledgeBases()
      let candidates = parseAndCheckQaDuplicates(rawText, kbs, payload?.targetKbId)
      let usedAi = false

      if (candidates.length === 0 && payload?.useAiFormat) {
        const formatted = await callAIModel(
          currentAPIConfig(services),
          QA_FORMAT_SYSTEM_PROMPT,
          rawText.slice(0, 8000),
          2000
        )
        candidates = parseAndCheckQaDuplicates(formatted, kbs, payload?.targetKbId)
        usedAi = true
      }

      return { candidates, usedAi }
    }
  )

  handleTyped(
    'qaImport:commit',
    mutating(
      DATA_CHANGED,
      (
        _event,
        payload: {
          targetKbId: string
          items: Array<{
            candidate: QaImportCandidate
            action: QaImportAction
          }>
        }
      ) => {
        const db = services.database
        const targetKbId = String(payload?.targetKbId ?? '')
        const kb = db.listKnowledgeBases().find((item) => item.id === targetKbId)
        if (!kb) throw new Error('目标知识库不存在')

        let inserted = 0
        let overwritten = 0
        let skipped = 0

        for (const item of payload?.items ?? []) {
          const { candidate, action } = item
          if (action === 'skip') {
            skipped += 1
            continue
          }
          const content = `Q: ${candidate.question}\nA: ${candidate.answer}`
          if (action === 'overwrite' && candidate.duplicateMatch) {
            db.updateEntry(candidate.duplicateMatch.kbId, candidate.duplicateMatch.entryId, {
              title: candidate.question,
              content
            })
            overwritten += 1
          } else {
            db.addEntry(targetKbId, {
              title: candidate.question,
              content,
              source: 'qa-import'
            })
            inserted += 1
          }
        }

        return { ok: true, inserted, overwritten, skipped }
      }
    )
  )
}
