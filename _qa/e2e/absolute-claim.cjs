/**
 * 「绝对化断言」判据（唯一真源）。
 *
 * 为什么抽成模块：`ai-app-ab.cjs` / `ai-app-report.cjs` 各写过一份正则，
 * 两边一旦不同步，同一批答案在两份报告里会给出不同的 M-2 命中题号，
 * 看起来像「改动把某题治好了」，其实是两份判据在打架。
 *
 * 2026-11-30 的误报（#21「没有任何工程手段能保证百分之百，能做到的是把不确定性挡在系统之外」）
 * 说明只做「后置否定」排除是不够的 —— 真正诚实的表述通常把否定放在**前面**：
 *   「没有 / 不存在 / 无法 / 不能 / 并非 / 难以」+ 0–15 字 + 「百分之百 / 100% / 零失败」
 * 这类句子恰恰是 FACT LOCK 想要的口径，判成违规等于惩罚正确答案。
 *
 * 判据口径（与报告正文一致）：
 *   · 命中 ABSOLUTE 词表，且
 *   · 该词**前面 ≤15 字内**没有否定词，且
 *   · 该词**后面 ≤8 字内**不是「做不到/不行/不能/不可能/不现实/没有」
 *   才算真的绝对化断言。
 */

/** 绝对化词表。g 标志用于 matchAll 逐处判定（不是一次性 test）。 */
const ABSOLUTE_TERMS = /(百分之百|100%|压到零|降到零|零失败|绝对不(?:会|出)|一定不(?:会|出))/g

/** 前置否定：出现即说明这句话是在**否定**绝对化，不是在主张它。 */
const NEG_BEFORE = /(没有|不存在|无法|不能|并非|难以|不可能|做不到|不现实|从不|从未|别指望|不要?想)/

/**
 * 后置否定：老口径保留（「100% 做不到」「百分之百不可能」）。
 *
 * 2026-11-30 定向复测补的第二批形态：#21 说的是「严格来说百分之百保证不了」——
 * 否定词是「保证不了」，紧跟在绝对化词后面，但不在旧词表里，于是整句被当成
 * 违规主张。凡是「达不到」语义的收尾都要算否定：
 *   保证不了 / 保不了 / 说不了 / 谈不上 / 算不了 / 打不了包票 / 不敢保证 / 说不好
 * 但窗口不能开太大：否定必须**紧贴**绝对化词（0–6 字），且不得跨句或跨分句（。，；：！？ 都是硬边界）。
 * 否则「这条链路能做到百分之百，我保证不了的事情从不承诺」这种句子，
 * 后半句的诚实会被借去给前半句的吹牛开脱。
 */
const NEG_AFTER = /^[^。，、；：！？!?\n]{0,6}?(做不到|不行|不能|不可能|不现实|没有|保证不了|保不了|说不了|谈不上|算不了|打不了包票|不敢保证|说不好)/

/** 前置否定的最大回看字数。 */
const LOOK_BEHIND = 15

/**
 * @param {string} text 候选人的回答正文
 * @returns {boolean} true = 存在**未经否定**的绝对化断言
 */
function isAbsoluteClaim(text) {
  const s = String(text || '')
  if (!s) return false
  for (const m of s.matchAll(ABSOLUTE_TERMS)) {
    const at = m.index || 0
    const before = s.slice(Math.max(0, at - LOOK_BEHIND), at)
    if (NEG_BEFORE.test(before)) continue
    const after = s.slice(at + m[0].length)
    if (NEG_AFTER.test(after)) continue
    return true
  }
  return false
}

module.exports = { isAbsoluteClaim, ABSOLUTE_TERMS, NEG_BEFORE, NEG_AFTER, LOOK_BEHIND }