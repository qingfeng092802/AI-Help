/**
 * 答案生成的采样温度（temperature）。
 *
 * 温度是唯一一个「不改提示词、只改采样」的可调项，所以它的口径必须只有一个事实源：
 * 默认值、上下界、钳制逻辑都放这里，设置页、设置存储与 IPC 调用链共用。
 *
 * 取值区间取 0–2：这是 OpenAI / DeepSeek / 通义 / 智谱等主流 OpenAI 兼容接口的公共区间，
 * 超出去各家行为不一致（有的报错、有的静默截断）。0 = 更确定，2 = 更发散。
 */

/** 默认温度。0.7 是「表达有变化但不飘」的经验值，v2.0.40 起作为出厂默认。 */
export const DEFAULT_ANSWER_TEMPERATURE = 0.7

export const MIN_ANSWER_TEMPERATURE = 0
export const MAX_ANSWER_TEMPERATURE = 2

/**
 * 把任意输入（设置文件里的旧值、环境变量字符串、界面滑杆数字）钳到合法区间。
 * 无法解析成有限数时返回 undefined —— 调用方据此「不传 temperature」，交给服务端默认。
 */
export function clampAnswerTemperature(value: unknown): number | undefined {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value.trim())
        : Number.NaN
  if (!Number.isFinite(n)) return undefined
  return Math.min(MAX_ANSWER_TEMPERATURE, Math.max(MIN_ANSWER_TEMPERATURE, n))
}
