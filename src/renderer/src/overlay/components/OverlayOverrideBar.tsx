import type { RefObject } from 'react'

export interface OverlayOverrideBarProps {
  inputRef: RefObject<HTMLInputElement>
  value: string
  onChange: (next: string) => void
  onSubmit: () => void
  onClose: () => void
}

/**
 * Alt+E 极速纠偏输入框。
 * 贴在顶栏上方，不挤走正在读的答案；回车提交、Esc/失焦立即收起并还原不可聚焦态。
 */
export function OverlayOverrideBar({
  inputRef,
  value,
  onChange,
  onSubmit,
  onClose
}: OverlayOverrideBarProps): JSX.Element {
  return (
    <div className="overlay-override" data-testid="overlay-override">
      <span className="overlay-override-key">Alt+E</span>
      <input
        ref={inputRef}
        data-testid="overlay-override-input"
        className="overlay-override-input"
        value={value}
        placeholder="我刚实际说了... (如：Codex工具，回车重刷)"
        maxLength={120}
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            onSubmit()
            return
          }
          if (event.key === 'Escape') {
            event.preventDefault()
            onClose()
          }
        }}
        onBlur={onClose}
      />
    </div>
  )
}
