import { logger } from '../logger'
import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import {
  toPresetSummary,
  type PresetKind,
  type PresetKnowledgeBase,
  type PresetSummary
} from '../../shared/presets'
import { loadPresetsFromDir } from './presetFiles'

let cached: PresetKnowledgeBase[] = []
let loaded = false

/**
 * 开发态读项目根；打包后由 electron-builder 的 extraResources 放到 resources/presets。
 *
 * 开发态不能只靠 `app.getAppPath()`：Playwright 用 `electron out/main/index.js`
 * 启动时，appPath 可能是 `out/main` 而不是项目根。按顺序探测，找不到再用第一个候选，
 * 让 loadPresetsFromDir 统一报「目录不存在」。
 */
export function presetDir(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'presets')
  const candidates = [
    path.join(app.getAppPath(), 'resources', 'presets'),
    path.join(app.getAppPath(), '..', '..', 'resources', 'presets'),
    path.join(process.cwd(), 'resources', 'presets')
  ]
  return candidates.find((dir) => fs.existsSync(dir)) ?? candidates[0]
}

export function warmPresets(): void {
  const dir = presetDir()
  const result = loadPresetsFromDir(dir)
  cached = result.presets
  loaded = true
  for (const diagnostic of result.diagnostics) logger.warn(`[presets] ${diagnostic}`)
  const detail = cached
    .map((preset) => `${preset.kind}:${preset.entries.length}${preset.ready ? '' : '(待填)'}`)
    .join(', ')
  logger.log(`[presets] dir=${dir} count=${cached.length}${detail ? ` ${detail}` : ''}`)
}

export function listPresets(): PresetKnowledgeBase[] {
  if (!loaded) warmPresets()
  return cached
}

export function findPresetByKind(kind: PresetKind): PresetKnowledgeBase | undefined {
  return listPresets().find((preset) => preset.kind === kind)
}

export function presetSummaries(): PresetSummary[] {
  return listPresets().map(toPresetSummary)
}
