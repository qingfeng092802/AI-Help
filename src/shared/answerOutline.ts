/**
 * 复盘清单的「提示要点」提取。
 *
 * 原来的实现是 `answer.split('。')[0]`（见 `shared/export.ts` 的 firstSentence），
 * 导出的清单里每一题的要点都是「我是陈延，26届本科，能源与动力工程专业……」
 * 这类开场白——它只是答案的第一句，不是提纲，复盘时完全没用。
 *
 * 现在改成三段式提纲：
 *   结论：这道题我到底主张什么
 *   动作：我做了什么关键的技术动作
 *   结果：有什么可验证的数字
 *
 * 三段各自从答案里**挑句子**再压缩，而不是整句照搬：
 * 挑句子保证「要点是答案里真有的」，压缩保证「一眼能看完」。
 *
 * 2026-11-10 修复（真实导出记录里的三类残句）：
 *   · 第 8 题「结论：，模型再强也会飘…」——逗号开头；
 *   · 第 10 题「结论：它核心就一句…」——代词开头，不知道在讲 Zustand；
 *   · 第 20 题「结论：针对第二点，我改成…」——承接上文的半截句。
 *
 * 根因不是切句：`splitSentences` 按句末标点切，没切错。
 * 一是 `compress()` 先剔前导标点、后剥「说白了」这类起手词，剥完没再清一次；
 * 二是 `CONCLUSION_MARK` 里的「核心」「关键」会把代词句/承接句吸成结论候选。
 */

export interface AnswerOutline {
  /** 核心结论：这道题的主张 */
  conclusion: string
  /** 关键技术动作 */
  action: string
  /** 量化结果（没有数字时为空） */
  result: string
}

/** 单段最大字数：复盘清单是一行一条，超过就失去「提纲」的意义 */
const SEGMENT_MAX = 26

/** 开场白：自我介绍式的第一句，信息量低，不能当结论 */
const OPENER = /^(我是|我叫|您好|面试官|嗯|呃|这个|那个|其实我想说)/

/** 结论信号词 */
const CONCLUSION_MARK = /(核心|本质|关键|主要是|区别|原因是|我的理解|一句话|说白了|总的来说|根本)/

/** 动作信号词：动词 + 技术动作 */
const ACTION_MARK =
  /(用|通过|改成|实现|搭|做|拆|收敛|加|换成|引入|采用|设计|自研|封装|抽|接|压|拦|校验|重写)/

/** 量化信号：数字 + 量纲（与 evidenceLedger 同口径） */
const METRIC = /(\d[\d,]*(?:\.\d+)?)\s*(条|个|项|轮|次|帧|秒|毫秒|分钟|张|家|种|层|段|倍|万|%|％|pp)/

/**
 * 指代不明 / 承接上文的残句开头。
 *
 * 这些句子单独拎出来没有主语，紧张时扫一眼根本抓不住主干。
 * 「物理呢？」「React 呢？」属于提问文本，不走这里，不受影响。
 */
const OPAQUE_OPENER =
  /^(它|这|那|其|此|前者|后者|针对第|针对上述|针对上面|上面|刚才|前面|这里|那里)[，,、：:]?/

/** 纯转承句：有连接词但没有主张，也不适合当结论 */
const WEAK_OPENER = /^(说白了|所以|总之|总的来说|然后|不过|另外|而且|其实)/

const LEADING_PUNCT = /^[，,。、；;：:\s]+/
const TRAILING_PUNCT = /[。！？!?；;，,、：:]+$/

function splitSentences(text: string): string[] {
  return String(text ?? '')
    .split(/(?<=[。！？!?；;\n])/)
    .map((item) => item.trim())
    .filter((item) => item.length >= 6)
}

/**
 * 清洗一条提纲：去空白、剔前导/尾随标点。
 *
 * 静态提纲（人工写的 cuePoints）只走这一层：不截断、不剥起手词，
 * 「直接原样输出」才不会把人写好的短句压成残句。
 */
function sanitizeCue(raw: string): string {
  return String(raw ?? '')
    .replace(/[\s]+/g, '')
    .replace(LEADING_PUNCT, '')
    .replace(TRAILING_PUNCT, '')
    .trim()
}

/**
 * 压成一句短语。
 *
 * 优先取第一个分句（口语答案里「结论」通常就在第一个逗号前），
 * 太短则退回整句截断——不要为了短把信息削成两个字的标签。
 *
 * 清理顺序是 2026-11-10 修的：剥起手词**之后**必须再剔一次前导标点。
 * 「说白了，模型再强也会飘」剥掉「说白了」剩下的是「，模型…」，
 * 旧实现就把它原样输出了。
 */
function compress(sentence: string, max = SEGMENT_MAX): string {
  let value = String(sentence ?? '')
    .replace(/[\s]+/g, '')
    .replace(LEADING_PUNCT, '')
    .replace(TRAILING_PUNCT, '')
    /**
     * 去掉口语起手词，但**不能**把「我的理解是……」削成「的理解是……」：
     * 裸「我」后面紧跟「的」时是定语的一部分，不是多余的起手。
     */
    .replace(/^(其实|说白了|所以|然后|另外|不过|而且|这个|那个|我们|我(?![的]))/, '')
    .replace(LEADING_PUNCT, '')
    .replace(TRAILING_PUNCT, '')
    .trim()

  // 兜底：即便上游句子本身是残句，也不允许把指代不明的片段写进复盘清单
  if (!value || OPAQUE_OPENER.test(value) || LEADING_PUNCT.test(value)) return ''
  if (value.length <= max) return value
  const firstClause = value.split(/[，,]/)[0]
  value = firstClause.length >= 8 ? firstClause : value
  if (value.length > max) value = `${value.slice(0, max - 1)}…`
  return value
}

/** 候选句是否具备「能独立看懂」的主干 */
function isStandalone(sentence: string): boolean {
  return !OPAQUE_OPENER.test(sentence) && !WEAK_OPENER.test(sentence)
}

/**
 * 从一条回答里提取三段式提纲。
 *
 * @param answer 回答正文
 * @param keyPoints 知识库条目自带的核心提纲（有就原样用，不再猜、不再截断）
 */
export function buildAnswerOutline(answer: string, keyPoints?: string[] | null): AnswerOutline {
  const cues = (keyPoints ?? []).map(sanitizeCue).filter(Boolean)
  if (cues.length >= 2) {
    return { conclusion: cues[0], action: cues[1] ?? '', result: cues[2] ?? '' }
  }

  const sentences = splitSentences(answer)
  if (!sentences.length) return { conclusion: '', action: '', result: '' }

  const used = new Set<number>()
  const eligible = (sentence: string, index: number): boolean =>
    !used.has(index) && isStandalone(sentence)

  const resultIndex = sentences.findIndex(
    (sentence, index) => eligible(sentence, index) && METRIC.test(sentence)
  )
  if (resultIndex >= 0) used.add(resultIndex)

  /**
   * 结论优先找带主张信号的句子；找不到就用**第一句非开场白、且主干完整**的。
   *
   * 跳过开场白是关键：自我介绍式的「我是陈延，26届本科……」既不是结论，
   * 也正是最初要修掉的那个 bug。跳过 OPAQUE_OPENER 是 2026-11-10 加的：
   * 「它核心就一句」「针对第二点」都含结论信号词，但都不能单独当提纲。
   */
  let conclusionIndex = sentences.findIndex(
    (sentence, index) => eligible(sentence, index) && CONCLUSION_MARK.test(sentence)
  )
  if (conclusionIndex < 0) {
    conclusionIndex = sentences.findIndex(
      (sentence, index) => eligible(sentence, index) && !OPENER.test(sentence)
    )
  }
  // 全是开场白/残句时宁可留空，也不要把「我是某某」或「针对第二点」当结论
  if (conclusionIndex < 0) {
    conclusionIndex = sentences.findIndex((sentence, index) => !used.has(index) && !OPENER.test(sentence))
  }
  if (conclusionIndex < 0) return { conclusion: '', action: '', result: '' }
  used.add(conclusionIndex)

  const actionIndex = sentences.findIndex(
    (sentence, index) => eligible(sentence, index) && ACTION_MARK.test(sentence)
  )

  return {
    conclusion: compress(sentences[conclusionIndex] ?? ''),
    action: actionIndex >= 0 ? compress(sentences[actionIndex]) : '',
    result: resultIndex >= 0 ? compress(sentences[resultIndex]) : ''
  }
}

/**
 * 渲染成复盘清单里的一行。
 *
 * 用「结论：… | 动作：… | 结果：…」而不是三个裸短语：
 * 复盘时看到的是「结论 / 动作 / 结果」三个锚点，能立刻回忆起答题结构；
 * 裸短语拼在一起反而像一句被切碎的话。
 */
export function formatAnswerOutline(answer: string, keyPoints?: string[] | null): string {
  const outline = buildAnswerOutline(answer, keyPoints)
  const parts: string[] = []
  if (outline.conclusion) parts.push(`结论：${outline.conclusion}`)
  if (outline.action) parts.push(`动作：${outline.action}`)
  if (outline.result) parts.push(`结果：${outline.result}`)
  if (!parts.length) return '（无回答）'
  return parts.join(' | ')
}
