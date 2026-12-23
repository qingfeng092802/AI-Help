import { useAppStore } from '../lib/store'

export default function Toast(): JSX.Element | null {
  const toast = useAppStore((state) => state.toast)
  const clearToast = useAppStore((state) => state.clearToast)

  if (!toast) return null

  const tone =
    toast.kind === 'error'
      ? 'border-status-danger/40 bg-status-danger/12 text-status-danger'
      : toast.kind === 'success'
        ? 'border-status-success/40 bg-status-success/12 text-status-success'
        : 'border-app-border/15 bg-app-surface-2 text-app-text'

  return (
    <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2">
      <div
        data-testid="toast"
        className={`pointer-events-auto flex max-w-[600px] animate-fade-in items-center gap-3 rounded-lg border px-4 py-2.5 text-[13px] font-medium shadow-lg backdrop-blur ${tone}`}
      >
        <button type="button" className="text-left" onClick={clearToast}>
          {toast.message}
        </button>
        {toast.action && (
          <button
            type="button"
            className="shrink-0 rounded border border-current/30 px-2 py-0.5 text-xs hover:bg-white/10"
            onClick={() => {
              toast.action?.onClick()
              clearToast()
            }}
          >
            {toast.action.label}
          </button>
        )}
      </div>
    </div>
  )
}

