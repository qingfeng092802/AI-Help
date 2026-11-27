/* eslint-disable */
/**
 * R6 前置 PoC 的提示词构造器（只做打包，供 Electron 侧 require）。
 *
 * 目的：在真实知识库上，生成三种排法的 system prompt，交给真实请求量命中率：
 *   prefix-all  今天的做法：整库进静态前缀
 *   prefix-top5 检索化但把检索结果塞进前缀（naive 迁移，预期最差）
 *   tail-top5   检索化且把检索结果挪到动态段末尾（预期命中最高）
 */
import { buildSystemPrompt } from '../src/main/ai/prompts'
import type { KnowledgeBase, KnowledgeEntry } from '../src/shared/types'

export type Layout = 'prefix-all' | 'prefix-top5' | 'tail-top5'

export function buildPocPrompt(params: {
  context: string
  knowledgeBases: KnowledgeBase[]
  activeIDs: string[]
  layout: Layout
  questionType?: string
  /**
   * 模拟「按题检索」：每问换一批条目。
   * 固定取前 5 条等于把检索当成了常量，测出来的命中率是假的 —— 首轮 PoC 就栽在这。
   */
  kbOffset?: number
}): string {
  const { context, knowledgeBases, activeIDs, layout, questionType = 'general', kbOffset = 0 } = params

  const withTop5 = (): KnowledgeBase[] =>
    knowledgeBases.map((kb) => {
      const all = [...(kb.entries ?? [])]
        .filter((e) => e.isEnabled !== false)
        .map((e) => e as KnowledgeEntry)
      const entries = all.length <= 5 ? all : Array.from({ length: 5 }, (_, i) => all[(kbOffset + i) % all.length])
      return { ...kb, entries }
    })

  const isTail = layout === 'tail-top5'
  const kbs = layout === 'prefix-all' ? knowledgeBases : withTop5()

  return buildSystemPrompt({
    context,
    knowledgeBases: kbs,
    activeIDs,
    questionType: questionType as never,
    kbLimits: { maxEntries: 60, contentLimit: 2000 },
    kbPlacement: isTail ? 'tail' : 'prefix'
  })
}