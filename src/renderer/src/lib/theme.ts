import type { AppSettings } from '@shared/types'

/** 把主题变量写到 <html> 上。主窗口与提示板共用一份，避免两边判断分叉。 */
export function applyThemeToDom(theme: AppSettings['theme']): void {
  const root = document.documentElement
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  const dark = theme === 'dark' || (theme === 'system' && prefersDark)
  root.classList.toggle('theme-dark', dark)
  root.classList.toggle('theme-light', !dark)
}

/** 设置为「跟随系统」时，系统深浅色变化要同步刷新。返回取消订阅函数。 */
export function watchSystemTheme(getTheme: () => AppSettings['theme'] | undefined): () => void {
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const onChange = (): void => {
    const theme = getTheme()
    if (theme) applyThemeToDom(theme)
  }
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}
