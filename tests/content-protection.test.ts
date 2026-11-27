/**
 * R13：内容保护落地层的健壮性。
 *
 * 背景是真实事故形态：`setContentProtection` 返回 void，调用方无从校验；
 * 老代码在主窗口上先调、提示板后调，**主窗口一抛异常，提示板就永远没被保护**，
 * 而且异常继续上抛会把「窗口创建」和 IPC 处理器一起带崩。
 *
 * 这里用假窗口把三条契约钉死：
 *  1. 一个窗口失败，另一个照样应用；
 *  2. 失败绝不上抛（窗口创建不能因为系统不支持而失败）；
 *  3. 关闭保护时必须显式传 false，而不是「不调用」——否则窗口重建会沿用旧状态。
 */
import { describe, expect, it } from 'vitest'
import {
  applyContentProtectionTo,
  describeProtectionOutcome,
  type ContentProtectionTarget
} from '../src/shared/contentProtection'

function fakeWindow(name: string, behavior: 'ok' | 'throw' | 'destroyed' = 'ok') {
  const calls: boolean[] = []
  const window = {
    setContentProtection(enable: boolean) {
      if (behavior === 'throw') throw new Error(`${name} 不支持内容保护`)
      calls.push(enable)
    },
    isDestroyed: () => behavior === 'destroyed'
  }
  return { window, calls }
}

describe('内容保护落地层', () => {
  it('两个窗口都成功：全部 applied，无失败、无需告警', () => {
    const main = fakeWindow('mainWindow')
    const overlay = fakeWindow('overlayWindow')
    const outcome = applyContentProtectionTo(
      [
        { name: 'mainWindow', window: main.window },
        { name: 'overlayWindow', window: overlay.window }
      ],
      true
    )
    expect(outcome.applied).toEqual(['mainWindow', 'overlayWindow'])
    expect(outcome.failed).toEqual([])
    expect(outcome.skipped).toEqual([])
    expect(main.calls).toEqual([true])
    expect(overlay.calls).toEqual([true])
    expect(describeProtectionOutcome(outcome)).toBeNull()
  })

  it('主窗口抛错时，提示板仍被应用（老实现的中断点）', () => {
    const main = fakeWindow('mainWindow', 'throw')
    const overlay = fakeWindow('overlayWindow')
    const outcome = applyContentProtectionTo(
      [
        { name: 'mainWindow', window: main.window },
        { name: 'overlayWindow', window: overlay.window }
      ],
      true
    )
    expect(outcome.applied).toEqual(['overlayWindow'])
    expect(outcome.failed).toEqual([{ name: 'mainWindow', reason: 'mainWindow 不支持内容保护' }])
    expect(overlay.calls).toEqual([true])
  })

  it('失败绝不上抛给调用方（不能连累窗口创建 / IPC）', () => {
    const main = fakeWindow('mainWindow', 'throw')
    expect(() =>
      applyContentProtectionTo([{ name: 'mainWindow', window: main.window }], true)
    ).not.toThrow()
  })

  it('关闭时也逐窗口显式传 false，而不是跳过调用', () => {
    const main = fakeWindow('mainWindow')
    const outcome = applyContentProtectionTo([{ name: 'mainWindow', window: main.window }], false)
    expect(outcome.enabled).toBe(false)
    expect(main.calls).toEqual([false])
  })

  it('窗口不存在或已销毁 → 记 skipped，不算失败也不告警', () => {
    const destroyed = fakeWindow('overlayWindow', 'destroyed')
    const outcome = applyContentProtectionTo(
      [
        { name: 'mainWindow', window: null },
        { name: 'overlayWindow', window: destroyed.window }
      ],
      true
    )
    expect(outcome.skipped).toEqual(['mainWindow', 'overlayWindow'])
    expect(outcome.applied).toEqual([])
    expect(outcome.failed).toEqual([])
    expect(destroyed.calls).toEqual([])
    expect(describeProtectionOutcome(outcome)).toBeNull()
  })

  it('告警文案带窗口名与原因，便于在日志里定位是哪一扇窗', () => {
    const outcome = applyContentProtectionTo(
      [{ name: 'overlayWindow', window: fakeWindow('overlayWindow', 'throw').window }],
      true
    )
    const text = describeProtectionOutcome(outcome)
    expect(text).toContain('overlayWindow')
    expect(text).toContain('不支持内容保护')
    expect(text).toContain('1 个窗口')
  })
})