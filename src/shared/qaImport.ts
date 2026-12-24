import { segmentForSearch } from './kbMatch'
import { parseQaMaterial } from './preparedAnswers'
import type { KnowledgeBase, QaImportCandidate } from './types'

export const QA_DUPLICATE_SIMILARITY_THRESHOLD = 0.62

function diceSimilarity(a: string, b: string): number {
  const ta = new Set(segmentForSearch(a.toLowerCase()))
  const tb = new Set(segmentForSearch(b.toLowerCase()))
  if (ta.size === 0 || tb.size === 0) return 0
  let overlap = 0
  for (const tok of ta) {
    if (tb.has(tok)) overlap += 1
  }
  return (2 * overlap) / (ta.size + tb.size)
}

/**
 * 面经一键拆题 + BM25/词面相似度查重：
 * 1. 先走 parseQaMaterial 0 成本本地拆题；
 * 2. 逐题与现有知识库计算相似度，超过阈值标黄供用户勾选跳过/覆盖/保留。
 */
export function parseAndCheckQaDuplicates(
  rawText: string,
  knowledgeBases: KnowledgeBase[],
  targetKbId?: string,
  threshold = QA_DUPLICATE_SIMILARITY_THRESHOLD
): QaImportCandidate[] {
  const parsed = parseQaMaterial(rawText, '面经导入')
  if (parsed.length === 0) return []

  const scopedKbs = targetKbId
    ? knowledgeBases.filter((kb) => kb.id === targetKbId)
    : knowledgeBases
  const pool = scopedKbs.length > 0 ? scopedKbs : knowledgeBases

  return parsed.map((qa, index) => {
    let bestMatch: QaImportCandidate['duplicateMatch'] = null
    for (const kb of pool) {
      for (const entry of kb.entries) {
        const titleSim = diceSimilarity(qa.question, entry.title)
        const contentHeadSim = diceSimilarity(qa.question, entry.content.slice(0, 120))
        const sim = Math.max(titleSim, contentHeadSim * 0.9)
        if (sim >= threshold && (!bestMatch || sim > bestMatch.similarity)) {
          bestMatch = {
            kbId: kb.id,
            kbName: kb.name,
            entryId: entry.id,
            entryTitle: entry.title,
            similarity: Number(sim.toFixed(2))
          }
        }
      }
    }
    return {
      id: `qa-import-${index + 1}`,
      question: qa.question,
      answer: qa.answer,
      duplicateMatch: bestMatch
    }
  })
}
