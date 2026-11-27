/**
 * R9 压力语料：用来把「库变大之后还站得住吗」变成断言，而不是等用户踩到。
 *
 * 原版（C#）的做法是 1.6MB 语料 + 埋 needle + 断言「找得到」与「耗时上限」，
 * 这里照抄口径，但把「找得到」落成**可复算的 needle 清单**：
 * 每条 needle 是一个唯一代号（如 `NEBULA-173`），问题里带着它，
 * 期望命中的条目就是埋它的那一条。
 *
 * 内容全部由确定性伪随机生成，不落盘大文件、不依赖网络。
 */
import type { KnowledgeBase, KnowledgeEntry } from '../../src/shared/types'

export interface StressNeedle {
  /** 带代号的问法 */
  question: string
  kbId: string
  entryId: string
  code: string
  title: string
}

export interface StressCorpus {
  knowledgeBases: KnowledgeBase[]
  needles: StressNeedle[]
  totalChars: number
  totalEntries: number
}

/** 小词表：拼出来的填充文本像人话，又不会命中任何具体代号 */
const FILLER = [
  '先讲结论再讲取舍',
  '线上真实案例是订单峰值打满连接池',
  '这块的边界条件要单独确认',
  '面试里更看重你判断取舍的依据',
  '压测数据来自去年双十一的灰度集群',
  '改动前先补监控再动代码',
  '同类方案在小团队里维护成本更高',
  '我当时的角色是主要设计者'
]

/** 确定性伪随机（xorshift32），保证每次生成的语料逐字一致 */
function makeRandom(seed: number): () => number {
  let state = seed >>> 0 || 1
  return () => {
    state ^= state << 13
    state >>>= 0
    state ^= state >>> 17
    state ^= state << 5
    state >>>= 0
    return state / 0x100000000
  }
}

export function buildStressCorpus(options?: {
  kbCount?: number
  entriesPerKb?: number
  entryChars?: number
  needleCount?: number
}): StressCorpus {
  const kbCount = options?.kbCount ?? 8
  const entriesPerKb = options?.entriesPerKb ?? 200
  const entryChars = options?.entryChars ?? 1000
  const needleCount = options?.needleCount ?? 20

  const random = makeRandom(20261127)
  const knowledgeBases: KnowledgeBase[] = []
  const needles: StressNeedle[] = []
  let totalChars = 0
  let totalEntries = 0

  /** needle 落点：均匀铺开，保证「深在库里」也能被找到 */
  const needleTargets = new Set<string>()
  for (let i = 0; i < needleCount; i += 1) {
    const kbIndex = i % kbCount
    const entryIndex = Math.floor((i / kbCount) * (entriesPerKb / Math.ceil(needleCount / kbCount)))
    needleTargets.add(`${kbIndex}:${entryIndex}`)
  }

  for (let k = 0; k < kbCount; k += 1) {
    const kbId = `stress-kb-${k}`
    const entries: KnowledgeEntry[] = []
    for (let e = 0; e < entriesPerKb; e += 1) {
      const entryId = `stress-entry-${k}-${e}`
      const isNeedle = needleTargets.has(`${k}:${e}`)
      const code = isNeedle ? `NEBULA-${k * 1000 + e}` : ''
      const title = isNeedle ? `${code} 的超时与重试配置` : `技术点 ${k}-${e}`

      let body = `${title}：`
      const target = Math.max(entryChars, body.length + 40)
      while (body.length < target) {
        body += FILLER[Math.floor(random() * FILLER.length)] + '。'
      }
      body = body.slice(0, target - 1) + '。'
      if (isNeedle) {
        // needle 放在正文中段，避免「只有标题命中」把检索难度测低了
        const at = Math.floor(body.length / 2)
        body = `${body.slice(0, at)}${code} 的超时阈值是 137 毫秒。${body.slice(at)}`
      }
      totalChars += body.length
      totalEntries += 1
      entries.push({ id: entryId, title, content: body, isEnabled: true, createdAt: 0, updatedAt: 0 } as KnowledgeEntry)

      if (isNeedle) {
        needles.push({
          question: `${code} 的超时阈值是多少？`,
          kbId,
          entryId,
          code,
          title
        })
      }
    }
    knowledgeBases.push({
      id: kbId,
      name: `压力库 ${k}`,
      entries,
      createdAt: 0,
      updatedAt: 0
    } as KnowledgeBase)
  }

  return { knowledgeBases, needles, totalChars, totalEntries }
}