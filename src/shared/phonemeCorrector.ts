/**
 * 英文术语的形态/音近纠错（影子模式用）。
 *
 * 只处理英文术语与少量中文音译词，**不碰中文句子结构**。
 * 影子模式只拿它产出「疑似错词」记录，绝不修改送给模型的原文。
 */
export interface CorrectionRule {
  term: string
  errors: string[]
  /** 为空表示不需要上下文锚点；非空时命中其一才纠 */
  anchors: string[]
}

export interface CorrectionChange {
  from: string
  to: string
}

export const TERM_RULES: CorrectionRule[] = [
  { term: 'TideShift', errors: ['take shift', 'tide shift'], anchors: [] },
  { term: 'SOS2', errors: ['soas', 'sos 2'], anchors: [] },
  {
    term: 'RAG',
    errors: ['react', 'rat'],
    anchors: ['检索', '向量', '知识库', '召回', '切片', '大模型', '幻觉']
  },
  { term: 'LangChain', errors: ['lane chain', 'lang chain'], anchors: [] },
  { term: 'LangGraph', errors: ['lane graph', 'lang graph'], anchors: [] },
  { term: 'HPC', errors: ['h p c'], anchors: [] },
  { term: 'Python', errors: ['拍森', '派森'], anchors: [] },
  { term: 'TypeScript', errors: ['type script'], anchors: [] },
  { term: 'Simulink', errors: ['simu link'], anchors: [] },
  { term: 'SLURM', errors: ['slum'], anchors: [] },
  { term: 'Redis', errors: ['瑞迪斯'], anchors: [] }
]

function escapeReg(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function makePattern(error: string): RegExp | null {
  if (!/[A-Za-z]/.test(error)) return null
  return new RegExp(`(?<![A-Za-z])${escapeReg(error).replace(/\s+/g, '\\s*')}(?![A-Za-z])`, 'i')
}

/** 返回全部可纠之处；调用方决定要不要应用 */
export function findCorrections(text: string): CorrectionChange[] {
  let remaining = String(text ?? '')
  const changes: CorrectionChange[] = []
  for (const rule of TERM_RULES) {
    if (remaining.toLowerCase().includes(rule.term.toLowerCase())) continue
    if (rule.anchors.length && !rule.anchors.some((word) => remaining.includes(word))) continue
    for (const error of rule.errors) {
      const pattern = makePattern(error)
      const hit = pattern
        ? pattern.exec(remaining)
        : remaining.includes(error)
          ? ({ index: remaining.indexOf(error), 0: error } as unknown as RegExpExecArray)
          : null
      if (!hit) continue
      const start = hit.index
      const length = pattern ? hit[0].length : error.length
      changes.push({ from: hit[0], to: rule.term })
      remaining = remaining.slice(0, start) + rule.term + remaining.slice(start + length)
      break
    }
  }
  return changes
}

/** 影子模式：只回传「疑似错词」，不改原文 */
export function detectShadowCorrection(text: string): CorrectionChange | null {
  return findCorrections(text)[0] ?? null
}

/** 离线评估用：应用全部纠正 */
export function correctText(text: string): { text: string; changes: CorrectionChange[] } {
  let output = String(text ?? '')
  const changes: CorrectionChange[] = []
  for (const rule of TERM_RULES) {
    if (output.toLowerCase().includes(rule.term.toLowerCase())) continue
    if (rule.anchors.length && !rule.anchors.some((word) => output.includes(word))) continue
    for (const error of rule.errors) {
      const pattern = makePattern(error)
      const hit = pattern
        ? pattern.exec(output)
        : output.includes(error)
          ? ({ index: output.indexOf(error), 0: error } as unknown as RegExpExecArray)
          : null
      if (!hit) continue
      const start = hit.index
      const length = pattern ? hit[0].length : error.length
      output = output.slice(0, start) + rule.term + output.slice(start + length)
      changes.push({ from: hit[0], to: rule.term })
      break
    }
  }
  return { text: output, changes }
}
