/**
 * 把「服务商 / 地址 / 模型 / Key」直接写进真实的 userData（%APPDATA%\interview-assistant-win）。
 *
 * 为什么要走这个脚本而不是手改 JSON：
 *   `secrets.json` 里的值是 `enc:<base64>` 的 DPAPI 密文（Electron `safeStorage`），
 *   只有本机本用户能解开。手写明文进去应用读不出来，DPAPI 也只能由 Electron 进程加密。
 *   这里用应用自己的 `safeStorage` 加一遍，格式与 `src/main/store/secrets.ts` 的 `encrypt()` 一致。
 *
 * 其它凭证条目原样写回，绝不重算密文（那会踩到 secrets.ts 头注释里列的第三条静默销毁路径）。
 *
 * 用法（key 走环境变量，不落盘）：
 *   IA_SET_BASE=<url> IA_SET_MODEL=<model> IA_SET_KEY=<key> \
 *     node_modules\electron\dist\electron.exe _qa/e2e/set-provider.js
 *
 * 不传 IA_SET_KEY 时只改 settings.json 的地址与模型，凭证保持原样。
 */
const { app, safeStorage } = require('electron')
const fs = require('fs')
const path = require('path')

const PROVIDER = process.env.IA_SET_PROVIDER || 'deepseek'
const BASE = process.env.IA_SET_BASE || ''
const MODEL = process.env.IA_SET_MODEL || ''
const KEY = process.env.IA_SET_KEY || ''

const userData = path.join(process.env.APPDATA, 'interview-assistant-win')
app.setPath('userData', userData)

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'))
  } catch {
    return fallback
  }
}

function writeJson(file, data) {
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8')
  fs.renameSync(tmp, file)
}

function mask(value) {
  return value && value.length > 8 ? `${value.slice(0, 5)}…${value.slice(-4)}` : '(empty)'
}

app.whenReady().then(() => {
  const out = { provider: PROVIDER }

  // ── settings.json：地址与模型
  const settingsPath = path.join(userData, 'settings.json')
  const settings = readJson(settingsPath, null)
  if (!settings) {
    console.log('[SET] FAIL 读不到 settings.json：' + settingsPath)
    app.exit(1)
    return
  }
  // 字段名是 apiURLs（`src/shared/types.ts:239`），不是 apiBaseUrls —— 写错名会被静默忽略，
  // 请求照旧打到服务商默认地址（实测表现为「DeepSeek 官方 401 说 key 无效」）。
  if (BASE) {
    settings.apiURLs = settings.apiURLs && typeof settings.apiURLs === 'object' ? settings.apiURLs : {}
    settings.apiURLs[PROVIDER] = BASE
    out.base = BASE
  }
  // 清掉早期误写的字段，避免混淆
  if ('apiBaseUrls' in settings) delete settings.apiBaseUrls
  if (MODEL) {
    settings.apiModels = settings.apiModels && typeof settings.apiModels === 'object' ? settings.apiModels : {}
    settings.apiModels[PROVIDER] = MODEL
    out.model = MODEL
  }
  settings.apiProvider = PROVIDER
  writeJson(settingsPath, settings)
  console.log('[SET] settings.json 已更新：provider=' + PROVIDER + ' base=' + (BASE || '(unchanged)') + ' model=' + (MODEL || '(unchanged)'))

  // ── secrets.json：只重算被改的那一条，其余密文原样带回
  if (KEY) {
    if (!safeStorage.isEncryptionAvailable()) {
      console.log('[SET] FAIL 系统加密不可用，Key 未写入（磁盘原密文保留）')
      app.exit(1)
      return
    }
    const secretsPath = path.join(userData, 'secrets.json')
    const secrets = readJson(secretsPath, {})
    const entry = `api-key-${PROVIDER}`
    secrets[entry] = `enc:${safeStorage.encryptString(KEY).toString('base64')}`
    writeJson(secretsPath, secrets)
    out.key = mask(KEY)
    console.log('[SET] secrets.json 已更新：' + entry + ' = ' + mask(KEY))
  }

  // ── 回读自检：确认刚写的东西真的能读回来（不是写进去了但格式不对）
  const backSettings = readJson(settingsPath, {})
  const backSecrets = readJson(path.join(userData, 'secrets.json'), {})
  const entry = `api-key-${PROVIDER}`
  let decrypted = ''
  try {
    const raw = backSecrets[entry] || ''
    if (raw.startsWith('enc:')) decrypted = safeStorage.decryptString(Buffer.from(raw.slice(4), 'base64'))
  } catch (error) {
    console.log('[SET] FAIL 回读解密失败：' + error.message)
    app.exit(1)
    return
  }
  console.log(
    '[SET] 回读：provider=' + backSettings.apiProvider +
      ' base=' + ((backSettings.apiURLs || {})[PROVIDER] || '(none)') +
      ' model=' + ((backSettings.apiModels || {})[PROVIDER] || '(none)') +
      ' key=' + mask(decrypted) +
      ' keyMatches=' + (KEY ? String(decrypted === KEY) : 'n/a')
  )
  app.exit(0)
})