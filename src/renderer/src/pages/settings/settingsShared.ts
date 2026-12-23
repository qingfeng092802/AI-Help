import type React from 'react'

export const HEX_COLOR_RE = /^#([0-9A-F]{3}|[0-9A-F]{6})$/i

/** 归一化用户输入的 HEX；非法输入返回 null（调用方保持原值，不落库） */
export function normalizeHexInput(raw: string): string | null {
  const trimmed = raw.trim().toUpperCase()
  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`
  return HEX_COLOR_RE.test(withHash) ? withHash : null
}

/** 把键盘事件转成 Electron 的 accelerator 字符串 */
export function toAccelerator(event: React.KeyboardEvent): string | null {
  const parts: string[] = []
  if (event.ctrlKey) parts.push('CommandOrControl')
  if (event.altKey) parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')
  if (event.metaKey && !event.ctrlKey) parts.push('Super')

  const key = event.key
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(key)) return null

  let mainKey = key
  if (key === ' ') mainKey = 'Space'
  else if (key.length === 1) mainKey = key.toUpperCase()
  else if (key.startsWith('Arrow')) mainKey = key.replace('Arrow', '')
  else if (key === 'Escape') return null

  if (parts.length === 0) return null
  parts.push(mainKey)
  return parts.join('+')
}

export type SettingsCategoryId = 'models' | 'voice' | 'overlay' | 'shortcuts' | 'data'

export interface SettingsCategoryMeta {
  id: SettingsCategoryId
  label: string
  keywords: string
}

export const SETTINGS_CATEGORIES: SettingsCategoryMeta[] = [
  {
    id: 'models',
    label: '模型与降级',
    keywords: 'api 模型 服务商 key 温度 连接 备用 降级 故障转移 首字 超时 联网 搜索 deepseek claude openai gemini ollama'
  },
  {
    id: 'voice',
    label: '语音与热词',
    keywords: '语音 识别 asr 豆包 volcano whisper 热词 术语 误听 纠正 双通道 旁听 麦克风 token 预算'
  },
  {
    id: 'overlay',
    label: '外观与提示板',
    keywords: '外观 语言 主题 深色 浅色 提示板 字号 标题 正文 不透明度 显示强度 淡出 宽度 高度 尺寸 配色 底色 文字色 仅答案 静音'
  },
  {
    id: 'shortcuts',
    label: '截图与热键',
    keywords: '截图 模式 手动 预设 区域 快捷键 热键 语音源 麦克风 系统音频 静音'
  },
  {
    id: 'data',
    label: '数据与更新',
    keywords: '数据 目录 备份 恢复 清空 高级 实验 检索 bm25 gzip 火山 关于 版本 检查更新 重启'
  }
]
