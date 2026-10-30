import Markdown from './Markdown'
import { segmentHighlight, splitFirstSentence } from '@shared/highlightAnswer'

/**
 * 提示板回答渲染：首句结论放大，数字指标与英文专有名词用胶囊底色。
 * 其余内容仍交给 Markdown —— 不做整段重解析，流式时高亮是逐字稳定的。
 */
export default function OverlayAnswer({
  text,
  fontSize,
  onLinkBlocked
}: {
  text: string
  fontSize: number
  onLinkBlocked: (url: string) => void
}): JSX.Element {
  const { lead, rest } = splitFirstSentence(text)
  if (!lead) return <Markdown onLinkBlocked={onLinkBlocked}>{text}</Markdown>

  return (
    <>
      <p
        className="overlay-lead"
        data-testid="overlay-answer-lead"
        style={{ fontSize: `${fontSize + 2}px` }}
      >
        {segmentHighlight(lead).map((segment, index) =>
          segment.kind === 'plain' ? (
            <span key={index}>{segment.text}</span>
          ) : (
            <span
              key={index}
              className={segment.kind === 'metric' ? 'metric-pill' : 'term-pill'}
            >
              {segment.text}
            </span>
          )
        )}
      </p>
      {rest && <Markdown onLinkBlocked={onLinkBlocked}>{rest}</Markdown>}
    </>
  )
}
