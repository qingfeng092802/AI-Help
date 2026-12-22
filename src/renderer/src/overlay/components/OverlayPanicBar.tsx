import { memo } from 'react'
import { PANIC_SLOTS } from '@shared/rescueCards'

export interface OverlayPanicBarProps {
  onTriggerPanic: (slot: number) => void
}

/**
 * 底部五个常驻嘴瓢急救胶囊（Alt+1..5）。
 * 使用 React.memo 隔离流式 token 与音频电平更新，避免无谓重绘。
 */
export const OverlayPanicBar = memo(function OverlayPanicBar({
  onTriggerPanic
}: OverlayPanicBarProps): JSX.Element {
  return (
    <div className="overlay-panic" data-testid="overlay-panic">
      {PANIC_SLOTS.map((spec) => (
        <button
          key={spec.slot}
          type="button"
          data-testid={`overlay-panic-${spec.slot}`}
          aria-label={spec.hint}
          onClick={() => onTriggerPanic(spec.slot)}
        >
          <span className="overlay-panic-key">Alt+{spec.slot}</span>
          <span className="truncate">{spec.label}</span>
        </button>
      ))}
    </div>
  )
})
