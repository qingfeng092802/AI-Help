/**
 * R5 PoC：系统提示词到底被谁占满了。
 *
 * 只测量、不改行为：把「整库平铺注入」在不同库规模下真实跑一遍，
 * 报出 KB 段字符、系统提示词总字符、按 DeepSeek 口径折算的 token，
 * 以及触发 `onKbTruncated` 的那一刻——这是判断「要不要上分段预算」的依据。
 *
 * 跑法（不落盘 bundle）：
 *   npx esbuild _qa/prompt-budget-poc.ts --bundle --platform=node --format=cjs \
 *     --outfile=_qa/prompt-budget-poc.cjs --external:electron && node _qa/prompt-budget-poc.cjs
 */
import { buildSystemPrompt, knowledgeBaseTextWithStats, PROMPT_CHAR_BUDGET } from '../src/main/ai/prompts'
import type { KnowledgeBase, KnowledgeEntry } from '../src/shared/types'

/** DeepSeek 口径：中文 1 字 ≈ 0.6 token，其它 ≈ 0.3 token */
function estimateTokens(text: string): number {
  let cjk = 0
  for (const ch of text) if (ch.charCodeAt(0) > 0x2e7f) cjk += 1
  const other = text.length - cjk
  return Math.round(cjk * 0.6 + other * 0.3)
}

const UNIT =
  '这个问题通常从三层来回答：先说结论，再讲原理，最后给出工程上的取舍。' +
  '结论要一句话说清，别铺垫；原理部分讲清数据在内存里怎么走、边界条件在哪；' +
  '取舍部分至少给两个方案的对比，说明在这个场景下为什么选前者。' +
  '面试官真正想听的是你有没有踩过坑，所以最后补一个真实故障的例子，' +
  '说清现象、定位过程和最终改法。'

function makeEntry(index: number, targetChars: number): KnowledgeEntry {
  let content = ''
  while (content.length < targetChars) content += UNIT
  return {
    id: `entry-${index}`,
    title: `第 ${index} 个技术点：缓存与并发`,
    content: content.slice(0, targetChars),
    aliases: [],
    /** prompts.ts 的 KB 段只收 isEnabled 的条目；漏了它整段会静默变空 */
    isEnabled: true,
    source: 'manual',
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
}

function makeKb(entryCount: number, entryChars: number): KnowledgeBase {
  const entries: KnowledgeEntry[] = []
  for (let i = 1; i <= entryCount; i += 1) entries.push(makeEntry(i, entryChars))
  return {
    id: 'kb-1',
    name: '默认资料库',
    desc: 'PoC',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    entries
  }
}

const CONTEXT = '候选人应聘后端开发，5 年经验，主要写 Java 与 Go，简历里写了缓存治理和消息队列。'

interface Row {
  entries: number
  entryChars: number
  kbChars: number
  promptChars: number
  promptTokens: number
  kbShare: string
  truncated: string
}

const rows: Row[] = []

for (const entries of [1, 5, 10, 20, 30]) {
  const kb = makeKb(entries, 1500)
  const stats = knowledgeBaseTextWithStats([kb], [kb.id])
  let truncatedInfo = 'no'
  const prompt = buildSystemPrompt({
    context: CONTEXT,
    knowledgeBases: [kb],
    activeIDs: [kb.id],
    onKbTruncated: (info) => {
      truncatedInfo = JSON.stringify(info)
    }
  })
  rows.push({
    entries,
    entryChars: 1500,
    kbChars: stats.text.length,
    promptChars: prompt.length,
    promptTokens: estimateTokens(prompt),
    kbShare: `${((stats.text.length / prompt.length) * 100).toFixed(1)}%`,
    truncated: truncatedInfo
  })
}

console.log(`PROMPT_CHAR_BUDGET = ${PROMPT_CHAR_BUDGET}`)
console.table(rows)

const heaviest = rows[rows.length - 2] // 20 条这一档：还没被整段丢弃的最重情况
console.log(
  `\n最重一档（KB 未被丢弃）：KB ${heaviest.kbChars} 字符 / 提示词 ${heaviest.promptChars} 字符 ≈ ${heaviest.promptTokens} token，KB 占 ${heaviest.kbShare}`
)
const kbTokens = Math.round(heaviest.kbChars * 0.6)
console.log(
  `其中 KB 段 ≈ ${kbTokens} token，静态部分 ≈ ${heaviest.promptTokens - kbTokens} token`
)
console.log(
  `KB 段是原版 2500 token 预算的 ${(kbTokens / 2500).toFixed(1)} 倍；30 条一档直接触发「整段丢弃」（usedEntries=0）。`
)