/**
 * 屏幕共享隐身策略。
 *
 * `IA_SCREENSHOT_MODE=1` 是给自动化取证/本地录屏留的豁免：
 * 开了它，即使设置里打开了「共享时隐藏」，窗口也必须能被截到。
 */
export const SCREENSHOT_MODE_ENV = 'IA_SCREENSHOT_MODE'

export function shouldProtectContent(setting: boolean, screenshotMode: string | undefined): boolean {
  return setting && screenshotMode !== '1'
}
