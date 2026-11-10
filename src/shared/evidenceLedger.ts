/**
 * 会话级证据账本 —— 治「复读机」。
 *
 * 2026-11-09 两场前端岗真实记录暴露的问题：
 *   2 分 35 秒里，「210 条 Vitest」被复述 3 次；
 *   「精确 selector 订阅局部切片」「256 帧环形缓冲 + Last-Event-ID」
 *   在连续四道题里逐字重复。面试官听三遍就知道是提词器在念稿。
 *
 * 根因不是模型不会换说法，而是**没有任何一处告诉它「这条已经说过了」**：
 * 提示词里只有「最近 8 轮对话」，模型看到的是文本，不是「已用证据清单」。
 *
 * 这个模块负责把「已经说过的硬论据」抽成结构化锚点并维护成账本，
 * 由调用方注入系统提示词（`already_mentioned_in_this_session`），
 * 强制模型换维度而不是换措辞。
 *
 * 设计约束：
 *  1. **无状态可重建**：账本可以从本场所有 turn 的答案重新算出来，
 *     所以进程重启、导出复盘都不依赖内存里的残留状态；
 *  2. **锚点要窄**：只收「数字 + 单位」「专有技术名词」「项目名」三类，
 *     不收普通短语——否则一条答案能抽出几十个锚点，抑制指令反而变成噪音。
 */

export type EvidenceKind = 'metric' | 'tech' | 'case'

export interface EvidenceAnchor {
  /** 去重键：同一锚点的不同写法归一到这里 */
  key: string
  /** 注入提示词时展示的写法 */
  label: string
  kind: EvidenceKind
}

interface LedgerItem extends EvidenceAnchor {
  /** 被说过的次数；>=2 说明已经在复读了，优先级最高 */
  count: number
}

/* ==========================================================================
 * 抽取
 * ========================================================================== */

/**
 * 数字 + 单位。
 *
 * 只收「有量纲」的数字：光秃秃的「三个维度」不算证据，
 * 「210 条」「256 帧」「2774 条」「42 轮」「0.9952」才算。
 */
const METRIC = /(\d[\d,]*(?:\.\d+)?)\s*(条|个|项|轮|次|帧|秒|毫秒|分钟|小时|张|家|种|层|段|倍|万|%|％|pp)/g

/** 太小的整数多半是「分三层」这类结构词，不是硬论据 */
const MIN_METRIC_VALUE = 10

/**
 * 无单位的高精度数字（`0.9952`、`0.9586`）。
 *
 * 单独一条正则，因为 METRIC 强制要求量纲，而 nDCG 这类指标天然没有单位——
 * 「把 nDCG@5 从 0.9586 提到 0.9952」正是最容易被复述的那种硬论据。
 */
const DECIMAL = /(?<![\d.])(\d+\.\d{2,})(?![\d])/g

/** 专有技术名词：命中即视为「硬论据」，换题时最容易变成复读 */
const TECH_LEXICON: Array<{ key: string; label: string; pattern: RegExp }> = [
  { key: 'last-event-id', label: 'Last-Event-ID 断线续传', pattern: /Last-Event-ID/i },
  { key: 'ring-buffer', label: '有界环形缓冲区', pattern: /环形缓冲/ },
  { key: 'precise-selector', label: '精确 selector 订阅', pattern: /精确\s*selector|精确订阅/i },
  { key: 'zustand', label: 'Zustand', pattern: /Zustand/i },
  { key: 'tanstack-query', label: 'TanStack Query', pattern: /TanStack\s*Query/i },
  { key: 'echarts', label: 'ECharts', pattern: /ECharts/i },
  { key: 'vite', label: 'Vite', pattern: /\bVite\b/i },
  { key: 'vitest', label: 'Vitest', pattern: /Vitest/i },
  { key: 'pytest', label: 'pytest', pattern: /pytest/i },
  { key: 'postgres', label: 'PostgreSQL', pattern: /PostgreSQL/i },
  { key: 'langgraph', label: 'LangGraph', pattern: /LangGraph/i },
  { key: 'milp', label: 'MILP 混合整数规划', pattern: /MILP|混合整数规划/i },
  { key: 'sos2', label: 'SOS2 分段线性化', pattern: /SOS2|分段线性化/i },
  { key: 'ndcg', label: 'nDCG@5', pattern: /nDCG/i },
  { key: 'sse', label: 'SSE 流式', pattern: /\bSSE\b/i },
  { key: 'websocket', label: 'WebSocket', pattern: /WebSocket/i }
]

/** 项目名：跨题复读最常见的载体 */
const CASE_LEXICON: Array<{ key: string; label: string; pattern: RegExp }> = [
  { key: 'agentdeck', label: 'AgentDeck', pattern: /AgentDeck/i },
  { key: 'trinity', label: 'Trinity', pattern: /Trinity/i },
  { key: 'stackpilot', label: 'StackPilot', pattern: /StackPilot/i },
  { key: 'tideshift', label: 'TideShift', pattern: /TideShift/i }
]

function parseMetricValue(raw: string): number {
  const value = Number(raw.replace(/,/g, ''))
  return Number.isFinite(value) ? value : 0
}

/**
 * 从一条答案里抽出锚点。
 *
 * 顺序固定（metric → tech → case），同一 key 只保留第一次出现的 label，
 * 保证「同一段话抽两次」得到完全一样的数组——账本要靠它做幂等合并。
 */
export function extractEvidenceAnchors(answer: string): EvidenceAnchor[] {
  const text = String(answer ?? '')
  if (!text.trim()) return []
  const out: EvidenceAnchor[] = []
  const seen = new Set<string>()

  for (const match of text.matchAll(METRIC)) {
    const value = parseMetricValue(match[1])
    const unit = match[2]
    const isPercent = unit === '%' || unit === '％' || unit === 'pp'
    const isDecimal = match[1].includes('.')
    if (!isPercent && !isDecimal && value < MIN_METRIC_VALUE) continue
    const label = `${match[1]} ${unit}`.replace(/\s+/g, ' ')
    const key = `metric:${label.replace(/\s/g, '')}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ key, label, kind: 'metric' })
  }

  for (const match of text.matchAll(DECIMAL)) {
    const label = match[1]
    const key = `metric:${label}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ key, label, kind: 'metric' })
  }

  for (const entry of TECH_LEXICON) {    if (!entry.pattern.test(text)) continue
    const key = `tech:${entry.key}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ key, label: entry.label, kind: 'tech' })
  }

  for (const entry of CASE_LEXICON) {
    if (!entry.pattern.test(text)) continue
    const key = `case:${entry.key}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ key, label: entry.label, kind: 'case' })
  }

  return out
}

/* ==========================================================================
 * 账本
 * ========================================================================== */

/**
 * 会话级账本。
 *
 * 用法（主进程）：
 *   const ledger = createEvidenceLedger(session.turns)
 *   ... 生成提示词时把 ledger.directive() 拼进去 ...
 *   ledger.record(answer)   // 回答落库后记账，下一题自动抑制
 */
export class EvidenceLedger {
  private items = new Map<string, LedgerItem>()

  /** 记一条回答；返回本次**新增**的锚点（已说过的不会再返回） */
  record(answer: string): EvidenceAnchor[] {
    const added: EvidenceAnchor[] = []
    for (const anchor of extractEvidenceAnchors(answer)) {
      const existing = this.items.get(anchor.key)
      if (existing) {
        existing.count += 1
        continue
      }
      this.items.set(anchor.key, { ...anchor, count: 1 })
      added.push(anchor)
    }
    return added
  }

  has(key: string): boolean {
    return this.items.has(key)
  }

  /** 全部已用锚点，按「被说过几次」降序——复读最多的排最前 */
  get anchors(): Array<EvidenceAnchor & { count: number }> {
    return [...this.items.values()].sort((a, b) => b.count - a.count)
  }

  /** 已经说漏嘴（>=2 次）的锚点 */
  get repeated(): Array<EvidenceAnchor & { count: number }> {
    return this.anchors.filter((item) => item.count >= 2)
  }

  get size(): number {
    return this.items.size
  }

  /**
   * 生成注入系统提示词的抑制指令。
   *
   * 少于 3 个锚点时不注入：前两题本来就没有「复用」可言，
   * 提前挂一段「这些都说过了」只会让模型不敢用任何论据。
   */
  directive(maxItems = 20): string {
    return formatEvidenceDirective(this.anchors.slice(0, maxItems).map((item) => item.label))
  }
}

/**
 * 把「已用锚点」渲染成提示词段落。
 *
 * 上限 20 而不是 12：十题真机压测时账本到第 10 题已有 14 个锚点，
 * 按 12 截断会把排在后半段的 `Last-Event-ID` 挤掉，模型于是在第 10 题
 * 又用了一次——恰恰是抑制指令最该管住的那种逐字复读。
 * 20 条约 120 个字符，比多复读一次指标的代价小得多。
 *
 * 抽成纯函数是为了让提示词侧（`buildSystemPrompt`）和账本侧共用同一段文案：
 * 两处各写一份，改一处漏一处，最后模型收到的约束和行为测试断言的对不上。
 */
export function formatEvidenceDirective(labels: string[], maxItems = 20): string {
  const list = (labels ?? []).filter(Boolean).slice(0, maxItems)
  if (list.length < 3) return ''
  return `
--- ALREADY MENTIONED IN THIS SESSION (hard constraint) ---
already_mentioned_in_this_session: ${list.join('、')}
These exact anchors have already been spoken earlier in this interview. Treat them as spent:
- Never use one of them again as the headline evidence, the opening number, or the closing punchline.
- Never repeat the same number verbatim a second time. If the question truly needs it, reference it in ONE short clause (「正如前面提到的流式机制」) and immediately move to new ground.
- Switch the technical dimension instead of rewording the same story. Dimensions not yet used: 组件拆分与职责边界、自定义 Hooks 的抽象、构建分包与首屏体积、错误边界与异常监控、权限路由、表单与受控组件、长列表虚拟化、缓存与失效策略、可访问性与键盘操作、移动端适配。
- If the previous answer already covered this question's obvious angle, answer from a different angle: 一个具体 bug、一次取舍、一个没做好的地方，都比复述同一个指标强。`
}

/**
 * 账本的一轮输入：只有这两列参与记账，别的字段（评分、提纲）与论据无关。
 */
export interface EvidenceSourceTurn {
  answer: string
  /** 候选人真实说出口的内容；有它就以它为准 */
  actualSpokenAnswer?: string
  createdAt?: number
}

/**
 * 这一轮该按哪段文本记账。
 *
 * 「优先只从 actualSpokenAnswer 提取」不是优化，是修 bug：
 * AI 建议稿里常有候选人根本没念的底牌（建议写「210 条 Vitest」，候选人
 * 临场只说了一句「写了不少单测」）。按 `answer` 记账会把这 210 条记成
 * 「已经说过了」，此后整场都被抑制指令屏蔽——**还没用过就被封了**。
 */
function ledgerTextOf(turn: EvidenceSourceTurn): string {
  const spoken = String(turn.actualSpokenAnswer ?? '').trim()
  return spoken || String(turn.answer ?? '')
}

/**
 * 从一组轮次里收集「已经用过的论据锚点」。
 *
 * 每轮只取一段文本（见 `ledgerTextOf`），顺序按时间正序，
 * 同一 key 只保留第一次出现——与 `extractEvidenceAnchors` 的幂等口径一致。
 */
export function collectUsedEvidenceAnchors(turns: EvidenceSourceTurn[] = []): EvidenceAnchor[] {
  const out: EvidenceAnchor[] = []
  const seen = new Set<string>()
  for (const turn of [...turns].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))) {
    for (const anchor of extractEvidenceAnchors(ledgerTextOf(turn))) {
      if (seen.has(anchor.key)) continue
      seen.add(anchor.key)
      out.push(anchor)
    }
  }
  return out
}

/** 从本场已有 turn 重建账本（顺序按时间正序，保证复读计数正确） */
export function createEvidenceLedger(turns: EvidenceSourceTurn[] = []): EvidenceLedger {
  const ledger = new EvidenceLedger()
  const ordered = [...turns].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
  // 记账文本与 `collectUsedEvidenceAnchors` 同一口径：有实际口述就只记口述
  for (const turn of ordered) ledger.record(ledgerTextOf(turn))
  return ledger
}
