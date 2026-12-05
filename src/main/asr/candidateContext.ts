/**
 * 候选人旁听上下文（内存态）。
 *
 * 双通道设计里，系统音频是**主路**（面试官问题），麦克风是**旁听路**（候选人
 * 自己说的话）。旁听文本只有一个用途：让模型知道「我刚才提到的那个项目」
 * 这类追问里的指代到底指什么。
 *
 * 三条硬边界（改之前先读）：
 *   1. **绝不落库**：不进 turns 表，不参与历史重建，进程重启即清空；
 *   2. **绝不触发回答**：不经过 `emitUtterance`，不顶屏、不消耗 token 预算；
 *   3. **容量封顶**：12 条 / 6000 字符 / 900 token，超出从最旧的开始丢。
 *
 * 第 3 条不是洁癖：旁听通道会把候选人整场自述都识别出来，不封顶的话
 * 每轮请求都会把几千字塞进 system prompt，首字延迟和成本都会失控。
 */

import { calcBigramOverlap } from '../../shared/utterances'
import { isFillerOnly } from '../../shared/filler'

export const CANDIDATE_CONTEXT_MAX_ENTRIES = 12
export const CANDIDATE_CONTEXT_MAX_CHARS = 6000
export const CANDIDATE_CONTEXT_MAX_TOKENS = 900

/**
 * 判回声的重合度阈值。
 *
 * 外放时麦克风会把扬声器里的面试官声音再收一遍，两路文本几乎逐字相同；
 * 0.35 是「明显同源」的下限：它要能容忍 ASR 在两路上的少量错字，
 * 又不会把「候选人恰好重复了面试官的一个词」误判成回声。
 */
export const CANDIDATE_ECHO_OVERLAP_THRESHOLD = 0.35

/** 用于回声比对的系统音频文本窗口（最近几条） */
export const ECHO_REFERENCE_WINDOW = 6

/**
 * 粗估 token：中文按 0.6 token/字、其余按 4 字符/token。
 *
 * 不用精确分词器是刻意的 —— 这里只是防止无界增长，估偏 20% 无所谓；
 * 引入 tokenizer 反而会让主进程多一个重依赖。
 */
export function estimateTokens(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length
  const rest = Math.max(0, text.length - cjk)
  return Math.ceil(cjk * 0.6 + rest / 4)
}

/**
 * 这段麦克风文本是不是系统音频的回声。
 *
 * 只和**最近几条**系统文本比，不做全历史比对：回声是「刚刚那一声」的复写，
 * 拿十轮之前的问题去比只会制造误判。
 */
export function isLikelyEcho(
  text: string,
  recentSystemTexts: readonly string[],
  threshold = CANDIDATE_ECHO_OVERLAP_THRESHOLD
): boolean {
  const target = text.trim()
  if (!target) return false
  return recentSystemTexts.some((previous) => {
    if (!previous.trim()) return false
    return calcBigramOverlap(target, previous) >= threshold
  })
}

/** 旁听上下文的内存缓冲。线程安全不在考虑范围：主进程单线程。 */
export class CandidateContextBuffer {
  private items: string[] = []

  /** 追加一条；纯语气词直接丢。返回是否真的写入。 */
  push(text: string): boolean {
    const trimmed = text.trim()
    if (!trimmed || isFillerOnly(trimmed)) return false
    this.items.push(trimmed)
    this.trim()
    return true
  }

  /** 当前快照（按时间顺序，旧的在前） */
  snapshot(): string[] {
    return [...this.items]
  }

  clear(): void {
    this.items = []
  }

  get size(): number {
    return this.items.length
  }

  get charCount(): number {
    return this.items.reduce((sum, item) => sum + item.length, 0)
  }

  get tokenCount(): number {
    return this.items.reduce((sum, item) => sum + estimateTokens(item), 0)
  }

  /**
   * 从最旧的开始丢，直到三条上限同时满足。
   *
   * 先丢旧的而不是截断最新一条：被截断的半句话会让模型误解指代，
   * 丢一条完整但更早的自述损失更小。
   */
  private trim(): void {
    while (
      this.items.length > CANDIDATE_CONTEXT_MAX_ENTRIES ||
      this.charCount > CANDIDATE_CONTEXT_MAX_CHARS ||
      this.tokenCount > CANDIDATE_CONTEXT_MAX_TOKENS
    ) {
      this.items.shift()
      if (this.items.length === 0) break
    }
  }
}