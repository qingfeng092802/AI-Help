import Markdown from './Markdown'
import { segmentHighlight, splitFirstSentence } from '@shared/highlightAnswer'
import { hasCodeFence } from '@shared/telegramText'
import {
  stripAnswerOnlyExplanation,
  stripAnswerOnlyLabel,
  stripAnswerOnlySection
} from '@shared/answerOnly'

/**
 * 提示板回答渲染：**提词器级连续段落**。
 *
 * 2026-11-11 重做（v2.0.26）。之前的「电报体」把答案按 ≤25 字切成一条条独立
 * `<div>`，真实面试里读起来是「每句一行、行距拥挤、视线一直跳」——切卡是为了
 * 扫读，代价是丢掉段落连贯性，而候选人其实是在**念**，不是在看列表。
 *
 * 现在的形态：
 *   1. 首句（到第一个句号/问号）单独放大加粗，1 秒内抓到结论；
 *   2. 其余内容放在**同一个 `<p>`** 里，`white-space: pre-wrap` 让浏览器按宽度
 *      自然折行 —— 不切卡、不插 `<br>`、不人为打断；
 *   3. 数字与英文专有名词仍用胶囊，但对比度和内边距都加大（见 styles.css）。
 *
 * 含代码块仍然交回 Markdown：整段代码塞进 `<p>` 里没法看。
 */

/** 结论句最多这么长；超了说明它不是一句话结论，整段按正文渲染 */
const LEAD_MAX_CHARS = 40
/** 正文字号的硬底线：设置里最小 14，这里再兜一层防呆 */
const MIN_BODY_FONT = 12
/** 首句比正文大这么多（18 → 24，接近 text-2xl） */
const LEAD_FONT_BOOST = 6

function renderSegments(text: string, maxPills = 8): JSX.Element[] {
  return segmentHighlight(text, maxPills).map((segment, index) =>
    segment.kind === 'plain' ? (
      <span key={index}>{segment.text}</span>
    ) : (
      <span key={index} className={segment.kind === 'metric' ? 'metric-pill' : 'term-pill'}>
        {segment.text}
      </span>
    )
  )
}

export default function OverlayAnswer({
  text,
  fontSize,
  onLinkBlocked,
  answerOnly = false
}: {
  text: string
  fontSize: number
  onLinkBlocked: (url: string) => void
  /** 仅答案模式：剥掉星号斜体解释段 */
  answerOnly?: boolean
}): JSX.Element | null {
  // 三步净化（截图题的「答案：A / 解析：…」与口播题的斜体解释段都要收掉）：
  //   1) 斜体解释段；2) 行首「解析：/Explanation:」整段；3) 「答案：B. 快速排序」→「B」
  // 全剥完为空说明模型整段都在解释（没按要求给答案），退回原文而不是让答案消失。
  const shown = answerOnly
    ? stripAnswerOnlyLabel(stripAnswerOnlySection(stripAnswerOnlyExplanation(text))) || text
    : text
  if (!shown.trim()) return null
  if (hasCodeFence(shown)) return <Markdown onLinkBlocked={onLinkBlocked}>{shown}</Markdown>

  const bodyFont = Math.max(fontSize, MIN_BODY_FONT)
  const { lead } = splitFirstSentence(shown)
  const useLead = Boolean(lead) && lead.length <= LEAD_MAX_CHARS
  const leadText = useLead ? lead.trim() : ''
  const leadIndex = useLead ? shown.indexOf(lead) : -1
  const restText =
    useLead && leadIndex >= 0 ? shown.slice(leadIndex + lead.length).trim() : shown.trim()

  return (
    <>
      {leadText && (
        <p
          className="overlay-lead"
          data-testid="overlay-answer-lead"
          style={{ fontSize: `${bodyFont + LEAD_FONT_BOOST}px` }}
        >
          {renderSegments(leadText, 6)}
        </p>
      )}
      {restText && (
        <p
          className="overlay-body"
          data-testid="overlay-answer-body"
          style={{ fontSize: `${bodyFont}px` }}
        >
          {renderSegments(restText)}
        </p>
      )}
    </>
  )
}
