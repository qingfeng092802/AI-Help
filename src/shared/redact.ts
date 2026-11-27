/**
 * 敏感信息脱敏（R7）。
 *
 * 为什么需要：用户报障时会直接把 `diag.log`、控制台输出、SQLite/JSON 片段贴出来，
 * 也可能整份导出。迁移前这些路径**一个字符都不脱敏**——API Key、鉴权头、邮箱、
 * 带用户名的绝对路径都会原样进入日志。日志本来是为了排障，结果成了凭据泄露渠道。
 *
 * 设计口径：
 *  1. **纯函数**，放 `shared/`：不依赖 electron / fs，可被单测直接覆盖；
 *  2. **保留上下文**：只打码值，保留 `Authorization:`、`apiKey:`、盘符、目录结构，
 *     让日志仍然能看出「是哪一类凭据、从哪台机器的哪个路径来的」；
 *  3. **幂等**：对已脱敏文本再跑一遍，输出不变（日志会被多层重复处理）。
 *
 * 这里**不追求覆盖一切**。规则只针对「本项目真会出现在日志里」的形态：
 * 三家 provider 的 key、鉴权头、URL query、邮箱、家目录。宁可少打一类，
 * 也不要因为正则过宽把正常排障信息吃掉。
 */

/** 打码后的占位符；不含空格，便于二次匹配时保持稳定 */
const MASK = '[REDACTED]'

/**
 * 对一段文本做脱敏。非字符串请调用方先自行 `String()`。
 */
export function redactSensitive(input: string): string {
  if (!input) return input
  let out = input

  // 1. Authorization / Proxy-Authorization 头：保留头名，值整体打码
  out = out.replace(
    /(\b(?:proxy-)?authorization)\s*[:=]\s*(?:(?:bearer|basic|token|digest)\s+)?[^\s,;"']+/gi,
    `$1: ${MASK}`
  )

  // 2. 孤立的 Bearer token（例如粘在错误信息中间、没有头名）
  out = out.replace(/\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, `Bearer ${MASK}`)

  // 3. URL query 里的凭据：Gemini 的 ?key=、各类 ?token= / ?api_key=
  out = out.replace(
    /([?&](?:api[-_]?key|key|access[-_]?token|token|secret|password)=)[^&\s]+/gi,
    `$1${MASK}`
  )

  // 4. key=value / key: value 形式（配置文件片段、连接串、日志里的回显）
  out = out.replace(
    /\b(api[-_]?key|access[-_]?token|refresh[-_]?token|token|secret|password|passwd|pwd)\b\s*[:=]\s*["']?[^\s"',;)}\]]{4,}["']?/gi,
    `$1: ${MASK}`
  )

  // 5. OpenAI 风格 sk- 密钥（DeepSeek / OpenAI 兼容接口都会用）
  out = out.replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, `sk-${MASK}`)

  // 6. JWT（三段式；用户可能把 token 粘进聊天记录再贴出来）
  out = out.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g,
    MASK
  )

  // 7. 邮箱：保留「这是个邮箱」的形状，避免整段文本失真
  out = out.replace(/\b[\w.%+-]+@[\w-]+\.[\w.-]{2,}\b/g, '[email]')

  // 8. macOS 家目录：/Users/alice/... → /Users/[user]/...
  out = out.replace(/\/Users\/[^/\s"']+/g, '/Users/[user]')

  // 9. Windows 家目录：C:\Users\alice\... → C:\Users\[user]\...（保留盘符）
  out = out.replace(/\b([A-Za-z]):\\Users\\[^\\\s"']+/g, '$1:\\Users\\[user]')

  return out
}

/**
 * 日志参数脱敏：字符串直接处理，Error 转成「脱敏后的 stack 字符串」，
 * 其余类型原样返回（对象里的字段不深挖——本项目日志不打印结构化对象）。
 */
export function redactLogArgs(args: unknown[]): unknown[] {
  return args.map((arg) => {
    if (typeof arg === 'string') return redactSensitive(arg)
    if (arg instanceof Error) return redactSensitive(arg.stack || arg.message)
    return arg
  })
}