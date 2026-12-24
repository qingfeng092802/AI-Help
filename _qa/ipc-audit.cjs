/* eslint-disable */
/**
 * IPC 通道一致性静态审计
 *
 * 检查类别：
 *  1. 死监听：渲染进程订阅了某个通道，但主进程从未发送
 *  2. 广播无人接收：主进程发送了某个通道，但没有任何窗口订阅
 *  3. invoke 无 handle：preload 暴露了 invoke 通道，但主进程没注册处理器
 *  4. send 无 on：preload 发了消息，但主进程没有对应的 on
 *  5. handle 未在 preload 暴露：主进程注册了，但渲染进程够不到
 *  6. 写「业务数据」的 handle 未广播 data:changed
 *  7. 写「设置」的 handle 未广播 settings:changed
 *
 * 关于第 6/7 类：项目已把「写库必须广播」机制化为高阶包装器
 * （`mutating` / `mutatingAsync`），因此不能只认显式的 `broadcastToAll('...')`，
 * 否则会产生误报。判定规则是「二者其一即可」：
 *   - handler 体内显式调用 broadcastToAll('<channel>')；或
 *   - handler 体内调用了**已知会广播该通道**的包装器 / 包装后的具名 helper。
 *
 * 为了不让这条规则沦为「信任声明」，脚本会先**自校验机制本身**：
 *   · 解析 `mutating` / `mutatingAsync` 的定义体，确认里面真的调用了 broadcastToAll；
 *   · 把「通道别名 → 通道数组」「具名 helper → 广播通道」都从源码里解析出来，
 *     并把别名通道计入「主进程会发送的通道集合」（否则第 1 类会误报死监听）；
 *   · 若机制解析不出来，第 6/7 类检查直接判负，而不是当作通过。
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'src')

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

const files = walk(SRC)
const read = (f) => fs.readFileSync(f, 'utf-8')

const collect = (filePredicate, regex) => {
  const found = new Map()
  for (const f of files) {
    if (!filePredicate(f)) continue
    const content = read(f)
    let m
    const re = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : regex.flags + 'g')
    while ((m = re.exec(content)) !== null) {
      const ch = m[1]
      if (!found.has(ch)) found.set(ch, [])
      found.get(ch).push(path.relative(ROOT, f))
    }
  }
  return found
}

const isMain = (f) => f.includes(`${path.sep}main${path.sep}`) || f.includes('/main/')
const isPreload = (f) => f.includes(`${path.sep}preload${path.sep}`) || f.includes('/preload/')
const isRenderer = (f) => f.includes(`${path.sep}renderer${path.sep}`) || f.includes('/renderer/')

// 主进程：handle / handleTyped / on
const mainHandles = collect(isMain, /(?:ipcMain\.handle|handleTyped)\(\s*'([^']+)'/)
const mainOns = collect(isMain, /ipcMain\.on\(\s*'([^']+)'/)

// 主进程：webContents.send / broadcastToAll（字面量形式）
const mainSends = collect(isMain, /webContents\.send\(\s*'([^']+)'/)
const mainBroadcasts = collect(isMain, /broadcastToAll\(\s*'([^']+)'/)

// preload：invoke / send
const preloadInvokes = collect(isPreload, /invoke\(\s*'([^']+)'/)
const preloadSends = collect(isPreload, /ipcRenderer\.send\(\s*'([^']+)'/)

// 渲染进程：window.api.on / subscribe / off
const rendererOns = collect(isRenderer, /\.api\.(?:on|subscribe)\(\s*'([^']+)'/)
const rendererOffs = collect(isRenderer, /\.api\.off\(\s*'([^']+)'/)

const allMainReceive = new Set([...mainHandles.keys(), ...mainOns.keys()])
const allPreloadInvoke = new Set(preloadInvokes.keys())
const allRendererSub = new Set(rendererOns.keys())

/* ------------------------------------------------------------------ *
 * 机制解析：必须在「主进程会发送哪些通道」定型之前完成
 * ------------------------------------------------------------------ */

const mainSource = files.filter(isMain).map(read).join('\n')

/** 从 header 开始做花括号配对，取出函数体（含最外层花括号） */
function extractBlock(src, header) {
  const idx = src.indexOf(header)
  if (idx === -1) return null
  const start = src.indexOf('{', idx + header.length)
  if (start === -1) return null
  let depth = 0
  for (let i = start; i < src.length; i += 1) {
    const ch = src[i]
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return src.slice(start, i + 1)
    }
  }
  return null
}

/** 通道别名：仅识别值均为 IPC 通道名（含 ':'）的数组，如 const DATA_CHANGED = ['data:changed'] as const
 *  排除 MEDIA_KEYS = ['MediaPlayPause', 'MediaNextTrack', 'MediaPreviousTrack'] 这类全局快捷键列表 */
const aliases = new Map()
{
  const re = /const\s+([A-Za-z_$][\w$]*)\s*=\s*\[([^\]]*)\]\s*as\s+const/g
  let m
  while ((m = re.exec(mainSource)) !== null) {
    const chans = [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1])
    if (chans.length && chans.every((c) => c.includes(':'))) aliases.set(m[1], chans)
  }
}

/** 把 `DATA_CHANGED` 或 `['data:changed','settings:changed']` 解析成通道数组 */
function resolveChannels(argText) {
  const text = String(argText).trim()
  if (aliases.has(text)) return aliases.get(text)
  return [...text.matchAll(/'([^']+)'/g)].map((x) => x[1])
}

/** 具名 helper：const Xxx = mutating(<channels>, ...) / mutatingAsync(<channels>, ...) */
const helperChannels = new Map()
{
  const re = /const\s+([A-Za-z_$][\w$]*)\s*=\s*mutating(?:Async)?\s*\(\s*([^,]+),/g
  let m
  while ((m = re.exec(mainSource)) !== null) {
    helperChannels.set(m[1], resolveChannels(m[2]))
  }
}

/**
 * 包装器内部的广播是 `broadcastToAll(channel)`（循环变量），字面量正则抓不到，
 * 因此把别名与具名 helper 声明的通道一并计入「主进程会发送」的集合。
 * 否则 `settings:changed` 这类只经由包装器广播的通道会被误判成「死监听」。
 */
const wrapperChannels = new Set()
for (const chans of aliases.values()) for (const c of chans) wrapperChannels.add(c)
for (const chans of helperChannels.values()) for (const c of chans) wrapperChannels.add(c)

const allMainSend = new Set([
  ...mainSends.keys(),
  ...mainBroadcasts.keys(),
  ...wrapperChannels
])

const fmt = (s) => (s.size ? [...s].sort().join(', ') : '(无)')

console.log('==================== IPC 通道清单 ====================')
console.log('主进程 handle :', fmt(new Set(mainHandles.keys())))
console.log('主进程 on     :', fmt(new Set(mainOns.keys())))
console.log('主进程 send   :', fmt(allMainSend))
console.log('preload invoke:', fmt(allPreloadInvoke))
console.log('preload send  :', fmt(new Set(preloadSends.keys())))
console.log('渲染订阅      :', fmt(allRendererSub))

/* ------------------------------------------------------------------ *
 * 机制自校验
 * ------------------------------------------------------------------ */

const mutatingBody = extractBlock(mainSource, 'function mutating<')
const mutatingAsyncBody = extractBlock(mainSource, 'function mutatingAsync<')
const mechanismDefined = Boolean(mutatingBody) && Boolean(mutatingAsyncBody)
const mechanismBroadcasts =
  Boolean(mutatingBody) &&
  Boolean(mutatingAsyncBody) &&
  /broadcastToAll\(/.test(mutatingBody) &&
  /broadcastToAll\(/.test(mutatingAsyncBody)

/** 别名必须真的被某个包装器调用用上，否则是「声明了却不广播」 */
const usedAliasNames = new Set()
{
  const re = /mutating(?:Async)?\s*\(\s*([A-Za-z_$][\w$]*)\s*,/g
  let m
  while ((m = re.exec(mainSource)) !== null) usedAliasNames.add(m[1])
}
const unusedAliases = [...aliases.keys()].filter((name) => !usedAliasNames.has(name))

console.log('\n==================== 机制自校验（写库必须广播） ====================')
console.log('包装器已定义 (mutating / mutatingAsync):', mechanismDefined ? '是' : '否')
console.log('包装器内部确实调用 broadcastToAll :', mechanismBroadcasts ? '是' : '否')
console.log(
  '已解析的通道别名:',
  [...aliases.entries()].map(([k, v]) => `${k}=[${v.join(',')}]`).join('  ') || '(无)'
)
console.log(
  '已解析的具名 helper:',
  [...helperChannels.entries()].map(([k, v]) => `${k}->[${v.join(',')}]`).join('  ') || '(无)'
)
console.log('未被任何包装器使用的别名:', unusedAliases.join(', ') || '(无)')
console.log('判定规则: handler 内显式 broadcastToAll，或调用上述包装器，均视为已广播。')

/* ------------------------------------------------------------------ *
 * handler 定位与广播判定
 * ------------------------------------------------------------------ */

/**
 * 取某个 handler 的**完整调用文本**（从 `ipcMain.handle(` 的左括号到配对右括号）。
 *
 * 之所以要整个调用而不是只取函数体花括号：`mutating(DATA_CHANGED, async () => {...})`
 * 里包装器调用发生在函数体花括号**之前**，只取花括号会把机制信息丢掉。
 * 带一个极简词法状态机跳过字符串与注释，避免其中的括号干扰配对。
 */
function findHandlerCall(src, channel) {
  const needle = `'${channel}'`
  let from = 0
  for (;;) {
    const at = src.indexOf(needle, from)
    if (at === -1) return null
    const handleAt = src.lastIndexOf('ipcMain.handle(', at)
    const typedAt = src.lastIndexOf('handleTyped(', at)
    const onAt = src.lastIndexOf('ipcMain.on(', at)
    const callAt = Math.max(handleAt, typedAt, onAt)
    if (callAt !== -1 && at - callAt < 80) {
      const open = src.indexOf('(', callAt)
      if (open === -1) return null

      let depth = 0
      let inSingle = false
      let inDouble = false
      let inTemplate = false
      let inLineComment = false
      let inBlockComment = false

      for (let i = open; i < src.length; i += 1) {
        const ch = src[i]
        const next = src[i + 1]

        if (inLineComment) {
          if (ch === '\n') inLineComment = false
          continue
        }
        if (inBlockComment) {
          if (ch === '*' && next === '/') {
            inBlockComment = false
            i += 1
          }
          continue
        }
        if (inSingle) {
          if (ch === '\\') i += 1
          else if (ch === "'") inSingle = false
          continue
        }
        if (inDouble) {
          if (ch === '\\') i += 1
          else if (ch === '"') inDouble = false
          continue
        }
        if (inTemplate) {
          if (ch === '\\') i += 1
          else if (ch === '`') inTemplate = false
          continue
        }

        if (ch === '/' && next === '/') {
          inLineComment = true
          i += 1
          continue
        }
        if (ch === '/' && next === '*') {
          inBlockComment = true
          i += 1
          continue
        }
        if (ch === "'") {
          inSingle = true
          continue
        }
        if (ch === '"') {
          inDouble = true
          continue
        }
        if (ch === '`') {
          inTemplate = true
          continue
        }

        if (ch === '(') depth += 1
        else if (ch === ')') {
          depth -= 1
          if (depth === 0) return src.slice(open, i + 1)
        }
      }
      return null
    }
    from = at + 1
  }
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** handler 是否会把 channel 的变化播出去（显式调用 或 走包装器） */
function broadcastKind(channel, body) {
  if (new RegExp(`broadcastToAll\\(\\s*'${escapeRe(channel)}'\\s*\\)`).test(body)) return 'explicit'

  // 具名 helper：helper 的定义里包含该通道
  for (const [name, chans] of helperChannels) {
    if (chans.includes(channel) && new RegExp(`\\b${escapeRe(name)}\\s*\\(`).test(body)) {
      return `helper:${name}`
    }
  }

  // 内联包装：mutating(DATA_CHANGED, ...) / mutatingAsync(['data:changed'], ...)
  const reInline = /mutating(?:Async)?\s*\(\s*([\s\S]{0,60}?),/g
  let m
  while ((m = reInline.exec(body)) !== null) {
    if (resolveChannels(m[1]).includes(channel)) return 'inline-wrapper'
  }
  return null
}

let problems = 0
const report = (title, items) => {
  if (!items.length) return
  problems += items.length
  console.log(`\n[!] ${title}`)
  for (const it of items) console.log('    - ' + it)
}

console.log('\n==================== 不一致检查 ====================')

// 1. 死监听：渲染进程订阅但主进程从不发送
report('死监听（渲染订阅了，但主进程从不发送）', [...allRendererSub].filter((ch) => !allMainSend.has(ch)))

// 2. 白发送：主进程广播但没人订阅
report('广播无人接收（主进程发送了，但渲染从不订阅）', [...allMainSend].filter((ch) => !allRendererSub.has(ch)))

// 3. invoke 无 handle
report(
  'invoke 无对应 handle（调用会抛 "No handler registered"）',
  [...allPreloadInvoke].filter((ch) => !mainHandles.has(ch))
)

// 4. send 无 on
report('send 无对应 on（主进程收不到）', [...new Set(preloadSends.keys())].filter((ch) => !mainOns.has(ch)))

// 5. handle 未暴露给 preload
report('handle 未在 preload 暴露（渲染不可达）', [...mainHandles.keys()].filter((ch) => !allPreloadInvoke.has(ch)))

// 6/7. 写数据的 handler 是否广播
const MUTATING =
  /^(kb:(create|update|delete|addEntry|updateEntry|deleteEntry|importFiles|importPaths|importUrl)|session:(create|update|delete|end|addTurn|updateTurn|deleteTurn)|ai:(ask|askScreenshot))$/
const SETTINGS_MUTATING = /^settings:(patch|setApiKey|setAsrCredential|chooseDataDir|clearAllData)$/

const handlerSources = files.filter(isMain).map((f) => ({ file: path.relative(ROOT, f), src: read(f) }))

const noBroadcast = []
const settingsNoBroadcast = []
const mechanismUnverified = []

if (!mechanismDefined || !mechanismBroadcasts) {
  mechanismUnverified.push(
    `无法确认「写库必须广播」机制有效（defined=${mechanismDefined} broadcasts=${mechanismBroadcasts}），` +
      '第 6/7 类检查结果不可信'
  )
}
if (unusedAliases.length) {
  mechanismUnverified.push(`以下通道别名未被任何包装器使用（声明了却不会真的广播）: ${unusedAliases.join(', ')}`)
}

for (const { src } of handlerSources) {
  for (const channel of [...mainHandles.keys()]) {
    const isDataMutating = MUTATING.test(channel)
    const isSettingsMutating = SETTINGS_MUTATING.test(channel)
    if (!isDataMutating && !isSettingsMutating) continue

    const body = findHandlerCall(src, channel)
    if (!body) continue

    if (isDataMutating && !broadcastKind('data:changed', body)) noBroadcast.push(channel)
    if (isSettingsMutating && !broadcastKind('settings:changed', body)) settingsNoBroadcast.push(channel)
  }
}

report('机制自校验失败（第 6/7 类结果不可信）', mechanismUnverified)
report('写「业务数据」的 handle 未广播 data:changed（跨窗口状态不同步）', [...new Set(noBroadcast)])
report('写「设置」的 handle 未广播 settings:changed', [...new Set(settingsNoBroadcast)])

// 8. 同名 handler 重复注册：第二次注册会抛错并中断后面所有 handler 的注册
const seenCh = new Set()
const dupCh = []
try {
  for (const { src } of handlerSources) {
    for (const m of src.matchAll(/(?:ipcMain\.handle|handleTyped)\(\s*'([^']+)'/g)) {
      if (seenCh.has(m[1]) && !dupCh.includes(m[1])) dupCh.push(m[1])
      seenCh.add(m[1])
    }
  }
} catch (error) {
  console.log('（重复注册检查跳过：' + error.message + '）')
}
console.log('')
console.log('==================== 8. 同名 handler 重复注册 ====================')
if (dupCh.length) {
  problems += dupCh.length
  console.log('重复注册：' + dupCh.join(', '))
} else {
  console.log('未发现重复注册（共 ' + seenCh.size + ' 个通道）')
}
console.log('')
console.log('==================== 汇总 ====================')
console.log(problems === 0 ? '全部检查通过：未发现 IPC 不一致' : `共发现 ${problems} 项 IPC 不一致`)
console.log('（第 1~5 类为通道配对检查，第 6/7 类为「写库必须广播」检查）')
process.exitCode = problems === 0 ? 0 : 1

