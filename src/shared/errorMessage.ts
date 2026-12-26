/**
 * 把底层 IPC / fetch / 模型接口英文异常转换为可读、可操作的中文文案。
 * 供主进程与渲染层共用，避免 `Error invoking remote method ...: TypeError: fetch failed` 直接透出到界面。
 */
export function formatAiErrorMessage(
  error: unknown,
  fallback = '请求失败，请检查模型配置或网络后重试'
): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const cleaned = raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^(?:TypeError|FetchError|Error):\s*/i, '')
    .trim()

  if (!cleaned) return fallback

  if (/fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ERR_CONNECTION_REFUSED|ERR_NAME_NOT_RESOLVED/i.test(cleaned)) {
    return '无法连接到模型服务，请检查接口地址、端口或本地服务是否已启动后重试'
  }
  if (/ETIMEDOUT|timeout|timed out|AbortError|operation was aborted/i.test(cleaned)) {
    return '请求模型服务超时，请检查网络连接或稍后重试'
  }
  if (/ECONNRESET|socket hang up|ERR_CONNECTION_RESET|network error/i.test(cleaned)) {
    return '与模型服务的连接中断，请检查网络或代理设置后重试'
  }
  if (/\b401\b|unauthorized|invalid.*api.?key|incorrect api key/i.test(cleaned)) {
    return 'API Key 无效或未配置，请到设置页检查密钥'
  }
  if (/\b429\b|rate limit|too many requests/i.test(cleaned)) {
    return '请求过于频繁或触发限流，请稍后重试'
  }
  if (/\b404\b|model.*not found|does not exist/i.test(cleaned)) {
    return '接口地址或模型名称不存在，请到设置页核对'
  }

  // 若本身已是中文错误文案（如主进程已格式化），直接保留
  if (/[\u4e00-\u9fa5]/.test(cleaned)) return cleaned

  return `${fallback}（${cleaned}）`
}
