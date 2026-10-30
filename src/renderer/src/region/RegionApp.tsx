import { useCallback, useEffect, useState } from 'react'

interface Point {
  x: number
  y: number
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** 全屏透明覆盖层：拖拽框选截图区域 */
export default function RegionApp(): JSX.Element {
  const [start, setStart] = useState<Point | null>(null)
  const [current, setCurrent] = useState<Point | null>(null)

  const rect: Rect | null =
    start && current
      ? {
          x: Math.min(start.x, current.x),
          y: Math.min(start.y, current.y),
          width: Math.abs(current.x - start.x),
          height: Math.abs(current.y - start.y)
        }
      : null

  const cancel = useCallback((): void => {
    window.api.capture.submitRegion(null)
  }, [])

  const submit = useCallback((): void => {
    if (!rect || rect.width < 8 || rect.height < 8) {
      window.api.capture.submitRegion(null)
      return
    }
    window.api.capture.submitRegion(rect)
  }, [rect])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') cancel()
      if (event.key === 'Enter') submit()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [cancel, submit])

  return (
    <div
      className="h-screen w-screen cursor-crosshair bg-black/35"
      onMouseDown={(event) => {
        const point = { x: event.clientX, y: event.clientY }
        setStart(point)
        setCurrent(point)
      }}
      onMouseMove={(event) => {
        if (!start) return
        setCurrent({ x: event.clientX, y: event.clientY })
      }}
      onMouseUp={submit}
    >
      {/* 选区 */}
      {rect && rect.width > 1 && rect.height > 1 && (
        <div
          className="absolute border-2 border-accent bg-transparent"
          style={{
            left: rect.x,
            top: rect.y,
            width: rect.width,
            height: rect.height,
            boxShadow: '0 0 0 9999px rgba(0,0,0,0.35)'
          }}
        >
          <div className="absolute -top-7 left-0 whitespace-nowrap rounded-md bg-accent px-2 py-1 text-[11px] font-medium text-white">
            {Math.round(rect.width)} × {Math.round(rect.height)}
          </div>
        </div>
      )}

      {/* 提示 */}
      {!start && (
        <div className="pointer-events-none absolute left-1/2 top-10 -translate-x-1/2 rounded-2xl bg-black/75 px-4 py-2.5 text-sm text-white backdrop-blur">
          拖拽选择截图区域 · 松开鼠标确认 · 按 Esc 取消
        </div>
      )}
    </div>
  )
}

