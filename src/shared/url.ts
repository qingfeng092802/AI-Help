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

/* ============================ 抓取目标校验（SSRF） ============================ */

/**
 * 判断主机名是不是「本机 / 内网 / 保留地址」。
 *
 * 用于网页导入与公司调研的抓取目标校验。注意 `shell.openExternal` 那类
 * 「交给系统打开」的场景不适用本函数 —— 那里的风险是协议处理器，不是内网探测。
 */
export function isBlockedFetchHost(hostname: string): boolean {
  const host = (hostname ?? '').toLowerCase().replace(/^\[/, '').replace(/\]$/, '')
  if (!host) return true

  // 域名形式的回环/内网别名
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home.arpa')) return true

  // IPv4 字面量
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (v4) {
    const a = Number(v4[1])
    const b = Number(v4[2])
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 169 && b === 254) return true // 链路本地（含云厂商元数据 169.254.169.254）
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true // CGNAT
    if (a >= 224) return true // 组播 + 保留
    return false
  }

  // IPv6
  if (host === '::1' || host === '::') return true
  if (/^f[cd][0-9a-f]{2}:/.test(host)) return true // fc00::/7 唯一本地地址
  if (/^fe[89ab][0-9a-f]:/.test(host)) return true // fe80::/10 链路本地
  if (host.startsWith('::ffff:')) return isBlockedFetchHost(host.slice('::ffff:'.length))

  return false
}

/**
 * 是否是「本机回环」地址。
 *
 * 用途和 `isBlockedFetchHost` 相反：自定义模型端点（Ollama 默认
 * `http://localhost:11434`）**必须**能用 http，但只限本机。
 * 其余地址一律要求 https —— 否则一次「改端点」就能把用户的 API Key
 * 以明文发给任意 http 地址。
 */
export function isLoopbackHost(hostname: string): boolean {
  const host = (hostname ?? '').toLowerCase().replace(/^\[/, '').replace(/\]$/, '')
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host === '::1') return true
  if (host.startsWith('::ffff:')) return host.slice('::ffff:'.length) === '127.0.0.1'
  const v4 = host.match(/^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  return !!v4
}

/**
 * 校验一个「要由主进程去 fetch 的地址」。
 *
 * 拦截：非 http/https、带账号密码、非 80/443 端口、本机与内网地址。
 *
 * 为什么要限端口：内网服务大量跑在 8080 / 9200 / 11434 这类端口上，
 * 只挡 IP 段而放开端口，等于把「探测内网」的门留着。
 * 代价是确实有正常站点跑在非标准端口 —— 对「导入网页 / 公司调研」这个用途来说可接受。
 */
export function assertPublicHttpUrl(rawUrl: string): URL {
  let parsed: URL
  try {
    parsed = new URL((rawUrl ?? '').trim())
  } catch {
    throw new Error('链接格式无效')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('只支持 http / https 链接')
  }
  if (parsed.username || parsed.password) {
    throw new Error('链接里不能带账号密码')
  }
  const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80
  if (port !== 80 && port !== 443) {
    throw new Error(`不允许抓取非 80/443 端口：${port}`)
  }
  if (isBlockedFetchHost(parsed.hostname)) {
    throw new Error('不允许抓取本机或内网地址')
  }
  return parsed
}

