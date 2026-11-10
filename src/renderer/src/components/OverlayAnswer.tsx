import Markdown from './Markdown'
import { segmentHighlight, splitFirstSentence } from '@shared/highlightAnswer'
import { hasCodeFence, splitTelegramCards, TELEGRAM_CARD_MAX_CHARS } from '@shared/telegramText'

/**
 * 提示板回答渲染：电报体大字报。
 *
 * 形态（2026-11-11 定稿）：
 *   · 第一张卡 = 首句结论，字号 +2、加粗 —— 3 秒内先看到「结论是什么」；
 *   · 其余按 ≤ 25 字切成一叠短卡，行高 1.5，条与条之间留白 —— 眼睛有落点，
 *     边答边瞄时能按卡片顺序念下去；
 *   · 数字指标与英文专有名词仍然用胶囊底色，但每张卡独立上色，
 *     不会出现一整段只有开头几个词被高亮的情况。
 *
 * 两个例外仍然交回 Markdown：
 *   1. 含代码块（```）—— 切开就没法看了；
 *   2. 切不出任何卡片（纯符号）—— 渲染空白比原样显示更糟。
 */

/**
 * 结论卡的字数上限。
 *
 * 为什么比正文卡片（25 字）宽：结论句里常带指标
 * （「Redis 命中率提到 98%，下单链路压到 400 毫秒。」= 30 字），
 * 硬压到 25 字会把「400 毫秒」切到下一张卡，结论也就不成其为结论了。
 * 但也不能无限长，超过 40 字就退回第一张 ≤25 字的正文卡。
 */
const LEAD_MAX_CHARS = 40

function renderSegments(text: string, maxPills = 6): JSX.Element[] {  return segmentHighlight(text, maxPills).map((segment, index) =>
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
  onLinkBlocked
}: {
  text: string
  fontSize: number
  onLinkBlocked: (url: string) => void
}): JSX.Element | null {
  if (!text.trim()) return null
  if (hasCodeFence(text)) return <Markdown onLinkBlocked={onLinkBlocked}>{text}</Markdown>

  const cards = splitTelegramCards(text, TELEGRAM_CARD_MAX_CHARS)
  if (!cards.length) return <Markdown onLinkBlocked={onLinkBlocked}>{text}</Markdown>

  /**
   * 结论卡优先用「真正的第一句」——它是模型自己写的结论，语义上就该放大。
   */
  const { lead } = splitFirstSentence(text)
  const useLead = Boolean(lead) && lead.length <= LEAD_MAX_CHARS
  const firstCard = useLead ? lead : cards[0]
  const tailCards = useLead
    ? splitTelegramCards(text.slice(text.indexOf(lead) + lead.length), TELEGRAM_CARD_MAX_CHARS)
    : cards.slice(1)

  return (
    <>
      <p
        className="overlay-lead"
        data-testid="overlay-answer-lead"
        style={{ fontSize: `${fontSize + 2}px` }}
      >
        {renderSegments(firstCard, 4)}
      </p>
      {tailCards.length > 0 && (
        <div className="overlay-cards" data-testid="overlay-cards">
          {tailCards.map((card, index) => (
            <div
              key={index}
              className="overlay-card"
              data-testid="overlay-card"
              style={{ fontSize: `${fontSize}px` }}
            >
              {renderSegments(card)}
            </div>
          ))}
        </div>
      )}
    </>
  )
}
