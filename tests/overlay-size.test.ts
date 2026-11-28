import { describe, expect, it } from 'vitest'
import {
  clampOverlaySize,
  OVERLAY_EXPANDED,
  OVERLAY_MAX,
  OVERLAY_MIN
} from '../src/shared/overlaySize'

/**
 * 提示板尺寸钳位（v2.0.24 修订）。
 *
 * 真实故障：用户拖了一下缩放手柄，窗口变成 1126x579（默认 620x260 的 3.2 倍面积），
 * 内容只有两行电报体短卡，剩下是一大片半透明空白，还和主窗口大面积重叠。
 * 更糟的是这个值被原样写进了 settings.json，重启后照旧——一次误拖变成永久故障。
 *
 * 这组断言钉的就是「拖大 / 恢复 / 小屏」三个边界。
 */

describe('clampOverlaySize · 上限', () => {
  it('把 1126x579 这类误拖尺寸收回到固定上限', () => {
    const got = clampOverlaySize(1126, 579)
    expect(got).toEqual({ width: OVERLAY_MAX.width, height: OVERLAY_MAX.height })
    // 回归重点：不能原样放行，否则重启后还是一块空白板
    expect(got.width).toBeLessThan(1126)
    expect(got.height).toBeLessThan(579)
  })

  it('工作区比固定上限小时，按工作区比例继续收口', () => {
    // 1000x600 → 宽 min(900, 720)=720，高 min(480, 372)=372
    expect(clampOverlaySize(1126, 579, { width: 1000, height: 600 })).toEqual({
      width: 720,
      height: 372
    })
  })

  it('小屏也不让上限低于下限，避免算出负数区间', () => {
    const got = clampOverlaySize(1126, 579, { width: 500, height: 400 })
    expect(got.width).toBe(OVERLAY_MIN.width)
    expect(got.height).toBeGreaterThanOrEqual(OVERLAY_MIN.height)
  })

  it('默认尺寸本身不会被上限误伤', () => {
    expect(clampOverlaySize(OVERLAY_EXPANDED.width, OVERLAY_EXPANDED.height)).toEqual(
      OVERLAY_EXPANDED
    )
  })
})

describe('clampOverlaySize · 下限与脏值', () => {
  it('小于下限时抬到下限', () => {
    expect(clampOverlaySize(100, 50)).toEqual(OVERLAY_MIN)
  })

  it('NaN / Infinity / 负数都退回下限，不会把窗口设成 0', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -20]) {
      const got = clampOverlaySize(bad, bad)
      expect(got.width).toBe(OVERLAY_MIN.width)
      expect(got.height).toBe(OVERLAY_MIN.height)
    }
  })

  it('小数按四舍五入落整，避免 setBounds 收到 620.5', () => {
    expect(clampOverlaySize(620.4, 260.6)).toEqual({ width: 620, height: 261 })
  })
})

describe('默认尺寸与上限的关系', () => {
  it('默认值必须落在 [MIN, MAX] 区间内，否则启动就自相矛盾', () => {
    expect(OVERLAY_EXPANDED.width).toBeGreaterThanOrEqual(OVERLAY_MIN.width)
    expect(OVERLAY_EXPANDED.height).toBeGreaterThanOrEqual(OVERLAY_MIN.height)
    expect(OVERLAY_EXPANDED.width).toBeLessThanOrEqual(OVERLAY_MAX.width)
    expect(OVERLAY_EXPANDED.height).toBeLessThanOrEqual(OVERLAY_MAX.height)
  })

  it('上限不至于把「念得完」的版式卡死：至少能放到默认的 1.4 倍', () => {
    expect(OVERLAY_MAX.width / OVERLAY_EXPANDED.width).toBeGreaterThanOrEqual(1.4)
    expect(OVERLAY_MAX.height / OVERLAY_EXPANDED.height).toBeGreaterThanOrEqual(1.4)
  })
})
