/**
 * 外链安全策略。
 *
 * 模型返回的 Markdown 文本里可能夹带任意链接。`shell.openExternal` 会把 URL
 * 交给系统按注册的协议处理器执行 —— 不设限制时，`file:`、自定义协议乃至
 * 其它可注册协议都会被真的打开，属于典型的不安全跳转（OWASP：不安全的 URL 跳转）。
 *
 * 因此只放行 `http` / `https`，其余一律拒绝。
 *
 * 单独放在 shared 下是为了能被 Node 单测直接覆盖（无 Electron / DOM 依赖）。
 */
export function isAllowedExternalUrl(rawUrl: string): boolean {
  const value = (rawUrl ?? '').trim()
  if (!value) return false
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    // 相对路径、无法解析的字符串一律拒绝
    return false
  }
}

