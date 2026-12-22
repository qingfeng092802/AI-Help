import { useAppStore } from '../lib/store'

export default function Toast(): JSX.Element | null {
  const toast = useAppStore((state) => state.toast)
  const clearToast = useAppStore((state) => state.clearToast)

  if (!toast) return null

  const tone =
    toast.kind === 'error'
      ? 'border-red-500/40 bg-red-500/12 text-red-300'
      : toast.kind === 'success'
        ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-300'
        : 'border-app-border/15 bg-app-surface-2 text-app-text'

  return (
    <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2">
      <button
        type="button"
        onClick={clearToast}
        data-testid="toast"
        className={`pointer-events-auto max-w-[520px] animate-fade-in rounded-lg border px-4 py-2.5 text-[13px] font-medium shadow-lg backdrop-blur ${tone}`}
      >
        {toast.message}
      </button>
    </div>
  )
}

