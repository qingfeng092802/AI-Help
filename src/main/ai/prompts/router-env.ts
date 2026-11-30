/**
 * 版本判定（从 `prompts.ts` 抽出来单放，只为可测）。
 *
 * 这里**不 import 任何轨道**：单测要能在不装载三份提示词的前提下断言选版规则，
 * 而 `prompts.ts` 一旦被 import 就会连带把 A/B/C 三个模块全拉进来。
 */

export type PromptVersion = 'A' | 'B' | 'C'

/** 环境变量 → 版本。缺省 A；大小写与空白都容忍；未知值回落 A（不抛错，防止线上被一个错拼打挂）。 */
export function resolvePromptVersion(raw: string | undefined = process.env.IA_PROMPT_VERSION): PromptVersion {
  const value = String(raw ?? '')
    .trim()
    .toUpperCase()
  if (value === 'B') return 'B'
  if (value === 'C') return 'C'
  return 'A'
}

/** 本进程生效的版本，供日志与单测断言。 */
export const PROMPT_VERSION: PromptVersion = resolvePromptVersion()