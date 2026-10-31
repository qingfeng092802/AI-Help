import fs from 'fs'
import path from 'path'
import { parsePresetMarkdown, type PresetKnowledgeBase } from '../../shared/presets'

/** 单个内置资料文件的上限；超过就跳过，避免一次误放的大文件拖慢启动 */
export const PRESET_FILE_MAX_BYTES = 64 * 1024

export interface PresetLoadResult {
  presets: PresetKnowledgeBase[]
  diagnostics: string[]
}

/**
 * 扫描目录并解析内置资料。
 *
 * 不抛异常：目录缺失、文件损坏都只记诊断，应用照常启动。
 * 同一 kind 只保留第一份（文件名排序决定），避免两份文件抢同一个注入位。
 */
export function loadPresetsFromDir(dir: string): PresetLoadResult {
  const diagnostics: string[] = []
  let fileNames: string[] = []

  try {
    fileNames = fs
      .readdirSync(dir)
      .filter((name) => name.toLowerCase().endsWith('.md'))
      .sort()
  } catch (error) {
    diagnostics.push(
      `无法读取目录 ${dir}: ${error instanceof Error ? error.message : String(error)}`
    )
    return { presets: [], diagnostics }
  }

  const presets: PresetKnowledgeBase[] = []
  const seenKinds = new Set<string>()

  for (const fileName of fileNames) {
    const filePath = path.join(dir, fileName)
    try {
      const stat = fs.statSync(filePath)
      if (!stat.isFile()) continue
      if (stat.size > PRESET_FILE_MAX_BYTES) {
        diagnostics.push(`${fileName} 超过 ${PRESET_FILE_MAX_BYTES} 字节，已跳过`)
        continue
      }
      const raw = fs.readFileSync(filePath, 'utf-8')
      const preset = parsePresetMarkdown(raw, fileName)
      if (!preset) {
        diagnostics.push(`${fileName} 无法识别 kind，已跳过`)
        continue
      }
      if (seenKinds.has(preset.kind)) {
        diagnostics.push(`${fileName} 的类型 ${preset.kind} 已有资料，已跳过`)
        continue
      }
      seenKinds.add(preset.kind)
      presets.push(preset)
    } catch (error) {
      diagnostics.push(
        `${fileName} 读取失败: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }

  return { presets, diagnostics }
}
