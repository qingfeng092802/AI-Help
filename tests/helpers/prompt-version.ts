/**
 * 单测侧的版本开关。
 *
 * 三轨并行的提示词让「同一份断言」不再对所有版本成立：
 * v232 的静态前缀是英文长前缀（17114 字），vGemini 的中文精简前缀只有一千多字，
 * 两者既不可能共享同一份 SHA-256，也不可能共享同一套英文小节标题。
 *
 * 所以按版本分流断言：
 *   · A 版断言（前缀哈希、五段顺序、英文小节标题、阿拉伯数字骨架）→ skipIf(!IS_A)
 *   · C 版断言 → tests/prompt-v2033-gemini.test.ts 里自成一套，skipIf(!IS_C)
 *   · 跨版本不变量（前缀跨题型稳定、动态段不污染前缀）→ 三轨都跑
 *
 * 版本判定与运行时 router 用同一套规则（`resolvePromptVersion`），
 * 免得测试与产品对「缺省是哪个版本」各执一词。
 */
export const ENV_VERSION = (process.env.IA_PROMPT_VERSION ?? '').trim().toUpperCase()

export const IS_A = ENV_VERSION !== 'B' && ENV_VERSION !== 'C'
export const IS_B = ENV_VERSION === 'B'
export const IS_C = ENV_VERSION === 'C'

/** 当前版本名，断言失败时打印出来，省得猜是哪条轨挂了。 */
export const VERSION_LABEL = IS_B ? 'B' : IS_C ? 'C' : 'A'