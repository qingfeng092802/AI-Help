/**
 * 1.0.5 匹配算法的对照基线（**仅基准脚本用，不参与生产**）。
 *
 * ⚠️ 说明：原始 `_qa/fixtures/kbMatch-legacy.ts` 已丢失，且**不在 git 历史里**
 * （`git log --all -- _qa/fixtures/kbMatch-legacy.ts` 无任何提交）。本文件按
 * 下列已落盘记录重建语义，不保证与原始文件逐字一致：
 *   · CHANGELOG.md 1.0.3 / 1.0.5 / 1.0.6 / 1.0.7 各节
 *   · _qa/kb-alias-context-eval-2026-10-20.md（「1.0.5 的原始算法，逻辑一字未动」）
 *
 * 重建出的 1.0.5 语义：
 *   - **字符级**覆盖率（不是 1.0.6 起的 token 级）
 *   - 正向 ≥ 0.75 命中
 *   - 反向 ≥ 1.0 无条件命中；反向 ≥ 0.75 需过 TOPIC_SHIFT 闸门
 *   - 正文原样包含问题
 *   - 多命中按 entryChars 升序（1.0.6 才改成 score 降序 → entryChars 升序）
 *   - 没有：意图槽位 / 岗位加权 / 别名 / 停用词清洗 / COMPARE_TAIL / BM25
 */
import type { KnowledgeBase } from '../../src/shared/types'
import {
  effectiveEntryTitle,
  KB_MATCH_MIN_QUERY,
  KB_MATCH_MIN_SUBSTRING,
  KB_MATCH_MIN_TITLE,
  KB_MATCH_THRESHOLD
} from '../../src/shared/kbMatch'

const LEAD_INDEX =
  /^\s*(?:(?:\d{1,3}|[一二三四五六七八九十]{1,2})[.、）)．]|(?:\d{1,3}|[一二三四五六七八九十]{1,2})\s+)\s*/
const PUNCT = /[\s。．.，,、！!？?；;：:…~～"'“”‘’（）()【】\[\]《》<>—\-_/\\|]/g
const TOPIC_SHIFT =
  /(项目|经历|工作|实习|公司|团队|算法|代码|实现|原理|机制|区别|优缺点|缺点|优点|冲突|失败|挑战|规划|难点|架构|性能|面试官|岗位|简历)/

function normalizeLegacy(text: string): string {
  return String(text ?? '')
    .replace(LEAD_INDEX, '')
    .replace(PUNCT, '')
    .toLowerCase()
}

function chars(text: string): string[] {
  return Array.from(text)
}

/** 字符级多重集覆盖率：needle 的每个字符在 haystack 里消账一次 */
function coverageLegacy(needle: string, haystack: string): number {
  if (!needle) return 0
  const pool = chars(haystack)
  let hit = 0
  const need = chars(needle)
  for (const ch of need) {
    const index = pool.indexOf(ch)
    if (index >= 0) {
      hit += 1
      pool.splice(index, 1)
    }
  }
  return need.length === 0 ? 0 : hit / need.length
}

export interface LegacyMatch {
  kbId: string
  kbName: string
  entryId: string
  entryTitle: string
  entryChars: number
  via: 'title' | 'content'
  matchSource: 'exact'
}

export function findKbMatchLegacy(
  question: string,
  knowledgeBases: KnowledgeBase[],
  activeIds: string[]
): LegacyMatch | null {
  const raw = normalizeLegacy(question)
  if (raw.length < KB_MATCH_MIN_QUERY) return null

  const active = new Set(activeIds)
  let best: { match: LegacyMatch; entryChars: number } | null = null

  for (const kb of knowledgeBases) {
    if (!active.has(kb.id)) continue
    for (const entry of kb.entries) {
      if (entry.isEnabled === false) continue

      const titleText = effectiveEntryTitle(entry.title, entry.content)
      const title = normalizeLegacy(titleText)
      const body = normalizeLegacy(entry.content)
      const entryChars = Array.from(String(entry.content ?? '').replace(/\s/g, '')).length

      let via: 'title' | 'content' | null = null

      if (title.length > 0) {
        let hit = coverageLegacy(raw, title) >= KB_MATCH_THRESHOLD
        if (!hit && title.length >= KB_MATCH_MIN_TITLE) {
          const reverse = coverageLegacy(title, raw)
          if (reverse >= 1) hit = true
          else if (reverse >= KB_MATCH_THRESHOLD && !TOPIC_SHIFT.test(raw)) hit = true
        }
        if (hit) via = 'title'
      }

      if (!via && raw.length >= KB_MATCH_MIN_SUBSTRING && body.includes(raw)) via = 'content'
      if (!via) continue

      const match: LegacyMatch = {
        kbId: kb.id,
        kbName: kb.name,
        entryId: entry.id,
        entryTitle: titleText,
        entryChars,
        via,
        matchSource: 'exact'
      }
      if (!best || entryChars < best.entryChars) best = { match, entryChars }
    }
  }

  return best ? best.match : null
}