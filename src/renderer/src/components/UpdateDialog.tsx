import { useEffect, useState } from 'react'
import type { ActionResult } from '@shared/updaterController'
import Markdown from './Markdown'
import { dismissUpdaterDialog, updaterActions, useUpdaterState } from '../lib/updaterStore'

/**
 * 全局更新弹窗 —— 挂在 App 根部，所以托盘右键触发检查时，
 * 即使用户不在设置页也能看到「发现新版本 / 下载进度 / 重启确认」。
 *
 * 三条安全约束：
 *  1. 只有用户点「立即更新」才会 download，点「立即重启」才会 quitAndInstall；
 *  2. 「稍后提醒」只收起弹窗，不取消正在进行的下载，也不会触发重启；
 *  3. 开发环境是中性提示，不是红字报错。
 */
export default function UpdateDialog(): JSX.Element | null {
  const state = useUpdaterState()
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')

  useEffect(() => {
    setActionError('')
  }, [state.phase])

  if (state.dismissed) return null
  if (state.phase === 'idle' || state.phase === 'checking') return null

  const run = async (action: () => Promise<ActionResult>): Promise<void> => {
    if (busy) return
    setBusy(true)
    setActionError('')
    try {
      const result = await action()
      if (!result.ok && result.reason) setActionError(result.reason)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '操作失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const isError = state.phase === 'error'
  const title =
    state.phase === 'available'
      ? `发现新版本 v${state.availableVersion || '—'}`
      : state.phase === 'downloading'
        ? '正在下载更新'
        : state.phase === 'downloaded'
          ? '更新已就绪'
          : state.phase === 'error'
            ? '检查更新失败'
            : state.phase === 'dev'
              ? '开发环境'
              : '检查更新'

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 px-6 backdrop-blur-sm"
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="updater-dialog-title"
        data-testid="updater-dialog"
        className={`w-full max-w-[480px] rounded-xl border bg-app-surface p-6 shadow-2xl ${
          isError ? 'border-status-danger/40' : 'border-app-border/12'
        }`}
      >
        <h2 id="updater-dialog-title" className="text-base font-semibold text-app-text">
          {title}
        </h2>

        {/* 发现新版本：版本对照 + Release Notes */}
        {state.phase === 'available' && (
          <div className="mt-4">
            <p className="text-xs text-app-muted">
              当前版本 v{state.currentVersion || '—'} → 新版本 v{state.availableVersion || '—'}
            </p>
            <div className="mt-3 max-h-[240px] overflow-y-auto rounded-xl border border-app-border/10 bg-app-surface-2/60 p-3 text-sm text-app-text">
              {state.releaseNotes ? (
                <Markdown>{state.releaseNotes}</Markdown>
              ) : (
                <p className="text-app-muted">该版本未提供更新说明。</p>
              )}
            </div>
            <p className="mt-3 text-xs leading-relaxed text-app-muted">
              下载由你确认后才会开始，安装前不会重启应用；正在进行的面试不受影响。
            </p>
          </div>
        )}

        {/* 下载进度 */}
        {state.phase === 'downloading' && (
          <div className="mt-5">
            <div className="mb-2 flex items-center justify-between text-xs text-app-muted">
              <span>正在下载 v{state.availableVersion || '—'}</span>
              <span className="font-medium tabular-nums text-app-text">{state.percent}%</span>
            </div>
            <div
              className="h-2 w-full overflow-hidden rounded-full bg-app-border/10"
              role="progressbar"
              aria-valuenow={state.percent}
              aria-valuemin={0}
              aria-valuemax={100}
              data-testid="updater-progress"
            >
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-200"
                style={{ width: `${state.percent}%` }}
              />
            </div>
            <p className="mt-3 text-xs text-app-muted">下载期间不会自动重启，可点「稍后提醒」收起本窗口。</p>
          </div>
        )}

        {state.phase === 'downloaded' && (
          <p className="mt-4 text-sm leading-relaxed text-app-text">
            更新已就绪，是否重启应用？重启前请先保存当前内容；不会自动重启。
          </p>
        )}

        {state.phase === 'unavailable' && (
          <p className="mt-4 text-sm text-app-text">
            已是最新版本（v{state.availableVersion || state.currentVersion || '—'}）。
          </p>
        )}

        {state.phase === 'dev' && (
          <p className="mt-4 text-sm text-app-muted">{state.message}</p>
        )}

        {isError && <p className="mt-4 text-sm leading-relaxed text-status-danger">{state.message}</p>}

        {actionError && (
          <p className="mt-3 text-xs text-app-muted" data-testid="updater-action-error">
            {actionError}
          </p>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            className="btn-secondary px-4 text-xs"
            data-testid="updater-later"
            onClick={dismissUpdaterDialog}
          >
            {state.phase === 'available' || state.phase === 'downloading' || state.phase === 'downloaded'
              ? '稍后提醒'
              : '知道了'}
          </button>

          {state.phase === 'available' && (
            <button
              type="button"
              className="btn-primary px-4 text-xs"
              data-testid="updater-download"
              disabled={busy}
              onClick={() => void run(updaterActions.download)}
            >
              {busy ? '准备中…' : '立即更新'}
            </button>
          )}

          {state.phase === 'downloaded' && (
            <button
              type="button"
              className="btn-primary px-4 text-xs"
              data-testid="updater-install"
              disabled={busy}
              onClick={() => void run(updaterActions.install)}
            >
              {busy ? '正在重启…' : '立即重启'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
