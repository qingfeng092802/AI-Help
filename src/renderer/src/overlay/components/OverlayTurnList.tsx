import { memo, useEffect, useState } from 'react'
import type { MutableRefObject, RefObject } from 'react'
import OverlayAnswer from '../../components/OverlayAnswer'

export interface OverlayTurnItem {
  id: string
  question: string
  answer: string
}

interface TurnCardProps {
  item: OverlayTurnItem
  index: number
  isCurrent: boolean
  isLive: boolean
  streaming: boolean
  fillerLine: string
  followupHint: string
  titleFont: number
  fontSize: number
  answerOnlyMode: boolean
  liveRef?: RefObject<HTMLDivElement>
  onLinkBlocked: (url: string) => void
}

/**
 * 单条问答卡片，使用 React.memo 隔离历史轮次。
 * 流式吐字与 200ms 音频电平更新时，历史卡片 props 不变，彻底跳过 Markdown 解析与 DOM 重绘。
 */
const TurnCard = memo(function TurnCard({
  item,
  index,
  isCurrent,
  isLive,
  streaming,
  fillerLine,
  followupHint,
  titleFont,
  fontSize,
  answerOnlyMode,
  liveRef,
  onLinkBlocked
}: TurnCardProps): JSX.Element {
  return (
    <div
      ref={isLive ? liveRef : undefined}
      data-testid={isCurrent ? 'overlay-live' : 'overlay-turn'}
      data-index={index}
      data-streaming={isLive ? streaming : undefined}
      className={`mb-5 min-w-0 border-l-2 pl-3 ${
        isCurrent ? 'border-accent' : 'border-app-border/12'
      }`}
    >
      <div
        className={`mb-1 flex items-center justify-between gap-2 font-medium tabular-nums ${
          isCurrent ? 'text-app-muted' : 'text-app-muted/55'
        }`}
        style={{ fontSize: `${Math.max(11, titleFont - 3)}px` }}
      >
        <span>
          第 {index + 1} 轮{isLive && streaming ? '，正在输出' : ''}
        </span>
        {isCurrent && item.answer && (() => {
          const chars = item.answer.replace(/\s+/g, '').length
          const secs = Math.max(1, Math.round(chars / 5))
          return (
            <span
              data-testid="overlay-pace-metric"
              className="shrink-0 font-mono text-[10px] tracking-[0.01em] text-app-muted/85"
            >
              {chars} 字 · 约 {secs}s
            </span>
          )
        })()}
      </div>
      <div
        className={`mb-2 font-medium leading-snug ${
          isCurrent ? 'text-app-text' : 'text-app-muted'
        }`}
        style={{ fontSize: `${titleFont}px`, letterSpacing: '-0.01em' }}
      >
        {item.question}
      </div>
      {isLive && streaming && (
        <div
          className="overlay-filler"
          data-testid="overlay-filler"
          data-hidden={item.answer ? 'true' : 'false'}
          style={{ fontSize: `${Math.max(12, fontSize - 4)}px` }}
        >
          {fillerLine || '正在生成回答…'}
        </div>
      )}
      {item.answer ? (
        <div
          className={`${isLive && streaming ? 'caret' : ''} ${isCurrent ? '' : 'opacity-60'}`}
          style={{ fontSize: `${fontSize}px` }}
        >
          <OverlayAnswer
            text={item.answer}
            fontSize={fontSize}
            answerOnly={answerOnlyMode}
            onLinkBlocked={onLinkBlocked}
          />
        </div>
      ) : null}
      {isLive && followupHint && (
        <div
          data-testid="overlay-followup-hint"
          className="mt-2 border-t border-app-border/40 pt-1.5 text-[11px] text-app-muted/80"
        >
          {followupHint}
        </div>
      )}
    </div>
  )
})

export interface OverlayTurnListProps {
  scrollRef: RefObject<HTMLDivElement>
  liveRef: RefObject<HTMLDivElement>
  followTailRef: MutableRefObject<boolean>
  items: OverlayTurnItem[]
  hasLiveQuestion: boolean
  streaming: boolean
  fillerLine: string
  followupHint: string
  partialText?: string
  abortFiller: string
  toastText: string
  hasSession: boolean
  sessionTitle: string
  blockedHint: boolean
  titleFont: number
  fontSize: number
  answerOnlyMode: boolean
  onLinkBlocked: (url: string) => void
}

/**
 * 提示板滚动内容区：Toast、未开会话提示、单一数据源问答流、实时转写预览、安全收尾与空态。
 */
export const OverlayTurnList = memo(function OverlayTurnList({
  scrollRef,
  liveRef,
  followTailRef,
  items,
  hasLiveQuestion,
  streaming,
  fillerLine,
  followupHint,
  partialText,
  abortFiller,
  toastText,
  hasSession,
  sessionTitle,
  blockedHint,
  titleFont,
  fontSize,
  answerOnlyMode,
  onLinkBlocked
}: OverlayTurnListProps): JSX.Element {
  const [awayFromBottom, setAwayFromBottom] = useState(false)

  useEffect(() => {
    if (!streaming) setAwayFromBottom(false)
  }, [streaming])

  const scrollToBottom = (): void => {
    const el = scrollRef.current
    if (!el) return
    followTailRef.current = true
    setAwayFromBottom(false)
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }

  return (
    <div className="relative flex min-h-0 w-full flex-1 flex-col">
      <div
        ref={scrollRef}
        data-testid="overlay-turns"
        className="min-h-0 w-full flex-1 overflow-y-auto px-4 pb-4 pt-1"
        onWheel={(event) => {
          const goingDown = event.deltaY > 0
          followTailRef.current = goingDown
          if (!goingDown) {
            const el = event.currentTarget
            if (el.scrollHeight - el.scrollTop - el.clientHeight > 40) {
              setAwayFromBottom(true)
            }
          }
        }}
        onScroll={(event) => {
          const el = event.currentTarget
          const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24
          if (atBottom) {
            followTailRef.current = true
            setAwayFromBottom(false)
          } else if (!followTailRef.current) {
            setAwayFromBottom(true)
          }
        }}
      >
      {toastText && (
        <div className="mb-2 rounded-xl border border-status-warning/30 bg-status-warning/10 px-3 py-2 text-xs text-status-warning">
          {toastText}
        </div>
      )}

      {!hasSession && (
        <div
          data-testid="overlay-no-session"
          className={`mb-2 rounded-xl border px-3 py-2.5 text-xs ${
            blockedHint
              ? 'border-status-warning/30 bg-status-warning/10 text-status-warning'
              : 'border-app-border/12 bg-app-border/[0.04] text-app-muted'
          }`}
        >
          <div className="mb-2 leading-relaxed">去主窗口开一场面试后，这里才有内容。</div>
          <button
            type="button"
            onClick={() => void window.api.app.showMainWindow()}
            className="rounded-md border border-app-border/20 px-2.5 py-1 text-[11px] font-medium text-app-text hover:bg-app-border/10"
          >
            打开主窗口
          </button>
        </div>
      )}

      {items.map((item, index) => {
        const isCurrent = index === items.length - 1
        const isLive = isCurrent && hasLiveQuestion
        return (
          <TurnCard
            key={item.id}
            item={item}
            index={index}
            isCurrent={isCurrent}
            isLive={isLive}
            streaming={isLive ? streaming : false}
            fillerLine={isLive ? fillerLine : ''}
            followupHint={isLive ? followupHint : ''}
            titleFont={titleFont}
            fontSize={fontSize}
            answerOnlyMode={answerOnlyMode}
            liveRef={isLive ? liveRef : undefined}
            onLinkBlocked={onLinkBlocked}
          />
        )
      })}

      {partialText && !hasLiveQuestion && (
        <div className="mb-2 text-[13px] italic text-app-muted/70">{partialText}</div>
      )}

      {abortFiller && !hasLiveQuestion && !streaming && (
        <div
          data-testid="overlay-abort-filler"
          className="mb-3 border-l-2 border-accent pl-3 py-1"
        >
          <div className="mb-1 text-xs font-medium text-app-muted">
            安全收尾，可直接照念
          </div>
          <div className="leading-relaxed text-app-text" style={{ fontSize: `${fontSize}px` }}>
            {abortFiller}
          </div>
        </div>
      )}

      {!hasLiveQuestion && items.length === 0 && !streaming && !abortFiller && (
        <div
          data-testid="overlay-empty"
          data-has-session={hasSession}
          className="flex h-full flex-col items-center justify-center gap-2 py-8 text-center"
        >
          <div className="text-xs text-app-muted" data-testid="overlay-empty-title">
            {sessionTitle ? `当前面试：${sessionTitle}` : '等待开始'}
          </div>
          <div className="text-[11px] text-app-muted/60">
            {hasSession
              ? '点击上方「麦克风」或「系统音频」开始实时识别'
              : '先在主窗口点击「开始面试」，再回来点「麦克风」或「系统音频」'}
          </div>
        </div>
      )}
      </div>

      {awayFromBottom && (
        <button
          type="button"
          data-testid="overlay-scroll-bottom"
          onClick={scrollToBottom}
          className="glass-chrome absolute bottom-3 left-1/2 -translate-x-1/2 animate-fade-in rounded-full border px-3 py-1.5 text-[11px] font-medium text-app-text shadow-lg"
        >
          {streaming ? '新回答生成中 · 回到底部 ↓' : '回到底部 ↓'}
        </button>
      )}
    </div>
  )
})
