import type { ScreenshotAskMode } from '@shared/screenshotQueue'

export interface QueueThumbItem {
  id: string
  dataUrl: string
}

interface ScreenshotQueueBarProps {
  items: QueueThumbItem[]
  mode: ScreenshotAskMode
  busy?: boolean
  onModeChange: (mode: ScreenshotAskMode) => void
  onRemove: (id: string) => void
  onClear: () => void
  onSendQueue: () => void
  onAskClipboardCode: () => void
}

const MODE_OPTIONS: Array<{ value: ScreenshotAskMode; label: string }> = [
  { value: 'solve', label: '算法解题' },
  { value: 'debug', label: 'Debug 双图' },
  { value: 'architecture', label: '架构设计' }
]

/**
 * B2-1 & B2-2：提示板多图暂存缩略图胶囊 + 三档模式切换 + 剪贴板代码直传。
 */
export default function ScreenshotQueueBar({
  items,
  mode,
  busy = false,
  onModeChange,
  onRemove,
  onClear,
  onSendQueue,
  onAskClipboardCode
}: ScreenshotQueueBarProps): JSX.Element {
  return (
    <div
      data-testid="screenshot-queue-bar"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-app-border/[0.14] bg-app-surface/90 px-2.5 py-1.5"
    >
      <div className="flex items-center gap-1.5">
        <div className="flex items-center rounded-lg border border-app-border/[0.12] bg-app-surface-2 p-0.5">
          {MODE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => onModeChange(opt.value)}
              className={`rounded-md px-2 py-0.5 text-[11px] transition-colors ${
                mode === opt.value
                  ? 'bg-accent font-medium text-app-bg'
                  : 'text-app-muted hover:text-app-text'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={onAskClipboardCode}
          className="rounded-lg border border-app-border/[0.14] px-2 py-0.5 text-[11px] text-app-text hover:bg-app-surface-2 disabled:opacity-50"
        >
          剪贴板代码 Dry-run
        </button>
      </div>

      {items.length > 0 && (
        <div className="flex items-center gap-1.5">
          {items.map((item, idx) => (
            <div
              key={item.id}
              className="group relative h-7 w-10 overflow-hidden rounded border border-app-border/[0.16] bg-black"
            >
              <img
                src={item.dataUrl}
                alt={`队列截图 ${idx + 1}`}
                className="h-full w-full object-cover"
              />
              <button
                type="button"
                aria-label={`移除截图 ${idx + 1}`}
                onClick={() => onRemove(item.id)}
                className="absolute inset-0 flex items-center justify-center bg-black/70 text-[10px] text-white opacity-0 transition-opacity group-hover:opacity-100"
              >
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={busy}
            onClick={onClear}
            className="text-[11px] text-app-muted hover:text-app-text"
          >
            清空
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onSendQueue}
            className="rounded-lg bg-accent px-2.5 py-0.5 text-[11px] font-medium text-app-bg hover:opacity-90 disabled:opacity-50"
          >
            合并提交（{items.length}）
          </button>
        </div>
      )}
    </div>
  )
}
