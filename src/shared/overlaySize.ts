/**
 * 提示板尺寸常量与钳位。
 *
 * 放在 shared 而不是 main/windows.ts，是为了让钳位规则能被 Vitest 直接测：
 * windows.ts 一 import electron 就进不了 node 测试环境，而「拖大了会不会留下
 * 一块空白板」恰恰是最该有回归断言的地方。
 *
 * 纯函数、无 Electron / DOM 依赖。
 */

/** 展开状态下的提示板尺寸，与原版 600x240 pt 保持一致 */
export const OVERLAY_EXPANDED = { width: 620, height: 260 }

/**
 * 收起后的「小圆环」尺寸。
 *
 * 只留一个透明圆环，中间什么都没有 —— 透明像素在 Windows 上本来就是点击穿透的，
 * 所以这个窗口除了圆环本身，其余位置不会挡住底下的会议/网页。
 */
export const OVERLAY_COLLAPSED = { width: 44, height: 44 }

/** 下限保证内容不挤成一团 */
export const OVERLAY_MIN = { width: 360, height: 160 }

/**
 * 展开态的尺寸上限。
 *
 * 提示板是「悬浮小窗」，不是半个屏幕。以前 resizeOverlayTo 的上限直接取
 * workArea.width / workArea.height，用户拖手柄时能拉到 1126x579（默认 620x260
 * 的 3.2 倍面积）；内容只有两行电报体短卡，剩下就是一大片半透明空白，
 * 而且会和主窗口大面积重叠，看起来像「布局坏了」。
 *
 * 上限按固定值和当前工作区比例双重收口：固定值管住「念得完」的版式，
 * 比例管住小分辨率 / 高分屏下窗口比屏幕还大的情况。
 */
export const OVERLAY_MAX = { width: 900, height: 480 }

/** 工作区比例系数：再大的屏也不让提示板超过这么多 */
const WORK_AREA_WIDTH_RATIO = 0.72
const WORK_AREA_HEIGHT_RATIO = 0.62

/**
 * 把请求的尺寸夹到 [OVERLAY_MIN, min(OVERLAY_MAX, 工作区比例)]。
 *
 * 两个入口都要用：拖动时 resizeOverlayTo、启动时 rememberOverlaySize。
 * 以前只有前者 clamp，后者只校验下限——于是持久化里的超大值会在下次启动时
 * 原样恢复，把一次误拖变成永久故障。
 *
 * @param area 当前工作区尺寸；不传时只按固定上限收口（app 未 ready 的兜底）
 */
export function clampOverlaySize(
  width: number,
  height: number,
  area?: { width: number; height: number }
): { width: number; height: number } {
  let maxW = OVERLAY_MAX.width
  let maxH = OVERLAY_MAX.height
  if (area && area.width > 0 && area.height > 0) {
    maxW = Math.min(maxW, Math.round(area.width * WORK_AREA_WIDTH_RATIO))
    maxH = Math.min(maxH, Math.round(area.height * WORK_AREA_HEIGHT_RATIO))
  }
  maxW = Math.max(OVERLAY_MIN.width, maxW)
  maxH = Math.max(OVERLAY_MIN.height, maxH)

  const w = Number.isFinite(width) ? Math.round(width) : OVERLAY_MIN.width
  const h = Number.isFinite(height) ? Math.round(height) : OVERLAY_MIN.height
  return {
    width: Math.min(Math.max(w, OVERLAY_MIN.width), maxW),
    height: Math.min(Math.max(h, OVERLAY_MIN.height), maxH)
  }
}
