import { Component, type ErrorInfo, type ReactNode } from 'react'

interface ErrorBoundaryProps {
  children: ReactNode
  /** 页面切换时自动复位错误态 */
  resetKey?: string
}

interface ErrorBoundaryState {
  hasError: boolean
  message: string
}

/**
 * 主页面错误边界：防止单个页面渲染异常导致整个主窗口白屏。
 * 严格使用暗色优先 RGB 语义 Token，无 emoji 图标。
 */
export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || '页面渲染发生未知错误'
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    try {
      window.api?.diag?.log(
        `[ErrorBoundary] ${error?.message || String(error)} ${info?.componentStack?.slice(0, 300) || ''}`
      )
    } catch {
      /* ignore */
    }
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, message: '' })
    }
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, message: '' })
  }

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children

    return (
      <div
        role="alert"
        data-testid="page-error-boundary"
        className="flex h-full min-h-[320px] items-center justify-center p-6"
      >
        <div className="w-full max-w-md rounded-xl border border-app-border/[0.14] bg-app-surface p-6">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-status-danger/15 text-status-danger">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-app-text">当前页面遇到异常</h2>
              <p className="mt-1 break-words text-xs leading-relaxed text-app-muted">
                {this.state.message}
              </p>
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={this.handleReset}
                  className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-app-bg transition-opacity hover:opacity-90"
                >
                  重置当前页
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }
}
