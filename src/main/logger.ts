/**
 * 主进程日志：**控制台 + 落盘双写**。
 *
 * 为什么需要：迁移前主进程有 47 处 `console.*`，只有 `updater.ts` 接了
 * electron-log。用户报障时，启动/存储/热键/导出这些失败只留在终端里——
 * 打包后的用户根本没有终端可看，等于没记。
 *
 * 两条硬约束：
 *  1. **不改变现有输出**：`console.*` 照旧写 stdout/stderr，脚本与单测
 *     原有的抓取方式（grep `[KV-Cache]`、`[timing]` 等）一条都不受影响；
 *  2. **非 Electron 环境必须可用**：`_qa/unit` 与基准脚本会直接 import
 *     `store/database`、`store/secrets` 这些模块，此时 `process.versions.electron`
 *     为空，electron-log 必须降级成纯 console，否则整个单测跑不起来。
 *
 * 所以 electron-log 是**懒加载**的，且只在 Electron 运行时才加载。
 */
import { redactLogArgs } from '../shared/redact'

type Level = 'log' | 'info' | 'warn' | 'error' | 'debug'

type FileSink = {
  info: (...args: unknown[]) => void
  warn: (...args: unknown[]) => void
  error: (...args: unknown[]) => void
  debug: (...args: unknown[]) => void
}

let sink: FileSink | null | undefined

function fileSink(): FileSink | null {
  if (sink !== undefined) return sink
  sink = null
  if (!process.versions.electron) return sink
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const electronLog = require('electron-log') as typeof import('electron-log')
    /**
     * 用 `create()` 起一个独立实例，而不是全局默认实例。
     * 默认实例的 `transports.console.level` 会被 `updater.ts:41` 设成 info，
     * 两边抢同一份配置会互相覆盖；独立实例只负责落盘。
     */
    const scoped = electronLog.create({ logId: 'main' })
    scoped.transports.console.level = false
    scoped.transports.file.level = 'info'
    scoped.transports.file.maxSize = 5 * 1024 * 1024
    sink = scoped as unknown as FileSink
  } catch {
    sink = null
  }
  return sink
}

function emit(level: Level, args: unknown[]): void {
  /**
   * 出口统一脱敏（R7）。
   *
   * 放在这里而不是各个调用点：47 处打点里只要漏一处，凭据就会进日志。
   * 只处理字符串与 Error，其他类型原样透传。
   */
  const safe = redactLogArgs(args)
  switch (level) {
    case 'log':
      console.log(...safe)
      break
    case 'info':
      console.info(...safe)
      break
    case 'warn':
      console.warn(...safe)
      break
    case 'error':
      console.error(...safe)
      break
    case 'debug':
      console.debug(...safe)
      break
  }

  const file = fileSink()
  if (!file) return
  // console.log 在文件里按 info 记：它承载的是状态播报，不是调试噪声
  if (level === 'log') file.info(...safe)
  else file[level](...safe)
}

export const logger = {
  log: (...args: unknown[]): void => emit('log', args),
  info: (...args: unknown[]): void => emit('info', args),
  warn: (...args: unknown[]): void => emit('warn', args),
  error: (...args: unknown[]): void => emit('error', args),
  debug: (...args: unknown[]): void => emit('debug', args)
}