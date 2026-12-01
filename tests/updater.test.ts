import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createUpdaterController,
  normalizeUpdaterEvent,
  toReleaseNotes,
  UPDATER_DEV_MESSAGE,
  UPDATER_NOT_READY_MESSAGE,
  type UpdaterPort
} from '../src/shared/updaterController'
import {
  canDownload,
  canInstall,
  createInitialUpdaterState,
  reduceUpdaterState,
  type UpdaterState
} from '../src/shared/updaterState'

/**
 * 用假的 autoUpdater 跑完整状态流转。
 *
 * 不 import electron-updater：真模块在 Node 环境里会去 require('electron')，
 * 而单测只需要它的**事件形状**。控制器依赖的是 UpdaterPort 接口，
 * 所以这里直接给一个能 emit 的假实现，连 GitHub 都不用连。
 */
class FakeAutoUpdater implements UpdaterPort {
  private readonly handlers = new Map<string, Array<(...args: unknown[]) => void>>()
  readonly calls: string[] = []
  checkError: Error | null = null
  downloadError: Error | null = null

  on(event: string, listener: (...args: unknown[]) => void): void {
    const list = this.handlers.get(event) ?? []
    list.push(listener)
    this.handlers.set(event, list)
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.handlers.get(event) ?? []) listener(...args)
  }

  async checkForUpdates(): Promise<null> {
    this.calls.push('checkForUpdates')
    if (this.checkError) throw this.checkError
    return null
  }

  async downloadUpdate(): Promise<null> {
    this.calls.push('downloadUpdate')
    if (this.downloadError) throw this.downloadError
    return null
  }

  quitAndInstall(): void {
    this.calls.push('quitAndInstall')
  }

  /** 只发事件，不自己调 checkForUpdates（调用计数要能真实反映控制器的行为） */
  emitFoundUpdate(version = '2.0.19'): void {
    this.emit('checking-for-update')
    this.emit('update-available', {
      version,
      releaseDate: '2026-11-10T10:00:00.000Z',
      releaseNotes: '## 新增\n- 应用内检查更新\n- 修复多问句漏答'
    })
  }
}

function setup(isPackaged = true) {
  const fake = new FakeAutoUpdater()
  const states: UpdaterState[] = []
  const controller = createUpdaterController({
    updater: fake,
    broadcast: (state) => states.push(state),
    getVersion: () => '2.0.18',
    isPackaged,
    log: () => undefined
  })
  return { fake, states, controller, last: () => states[states.length - 1] }
}

describe('完整状态流转（mock autoUpdater 事件）', () => {
  it('检查 → 发现 → 下载 → 进度 → 就绪 → 用户确认重启', async () => {
    const { fake, controller, last } = setup()

    const checking = controller.check()
    expect(last().phase).toBe('checking')
    await checking

    fake.emit('update-available', { version: '2.0.19', releaseNotes: '新增检查更新' })
    expect(last().phase).toBe('available')
    expect(last().availableVersion).toBe('2.0.19')
    expect(last().releaseNotes).toBe('新增检查更新')
    expect(canDownload(last())).toBe(true)

    await expect(controller.download()).resolves.toEqual({ ok: true })
    expect(last().phase).toBe('downloading')

    fake.emit('download-progress', { percent: 37.6, transferred: 1024, total: 4096 })
    expect(last().percent).toBe(38)
    fake.emit('download-progress', { percent: 99 })
    expect(last().percent).toBe(99)

    fake.emit('update-downloaded', { version: '2.0.19' })
    expect(last().phase).toBe('downloaded')
    expect(last().percent).toBe(100)
    expect(last().message).toContain('是否重启应用')
    expect(canInstall(last())).toBe(true)

    expect(controller.install()).toEqual({ ok: true })
    expect(fake.calls).toEqual(['checkForUpdates', 'downloadUpdate', 'quitAndInstall'])
  })

  it('6 类事件一个不少地转发（含 update-not-available / error）', () => {
    const { fake, controller, last, states } = setup()
    fake.emit('checking-for-update')
    fake.emit('update-not-available', { version: '2.0.18' })
    expect(last().phase).toBe('unavailable')
    expect(last().message).toBe('已是最新版本')

    fake.emit('error', new Error('网络超时'))
    expect(last().phase).toBe('error')
    expect(last().message).toBe('网络超时')
    // 每个事件都产生一次广播
    expect(states.length).toBe(3)
    expect(controller.getState().phase).toBe('error')
  })

  it('检查阶段不会顺手下载（autoDownload=false 的行为等价保证）', async () => {
    const { fake, controller } = setup()
    await controller.check()
    fake.emitFoundUpdate()
    expect(fake.calls).toEqual(['checkForUpdates'])
    expect(fake.calls).not.toContain('downloadUpdate')
    expect(fake.calls).not.toContain('quitAndInstall')
  })

  it('更新未下载完成时拒绝重启安装', async () => {
    const { fake, controller, last } = setup()
    await controller.check()
    fake.emit('update-available', { version: '2.0.19' })
    expect(controller.install()).toEqual({ ok: false, reason: UPDATER_NOT_READY_MESSAGE })
    expect(fake.calls).not.toContain('quitAndInstall')
    // 拒绝不能改变状态，用户还能正常点「立即更新」
    expect(canDownload(last())).toBe(true)
  })

  it('没有新版本时点下载会被拒绝', async () => {
    const { fake, controller } = setup()
    await controller.check()
    fake.emit('update-not-available', { version: '2.0.18' })
    await expect(controller.download()).resolves.toMatchObject({ ok: false })
    expect(fake.calls).not.toContain('downloadUpdate')
  })

  it('检查中重复点检查会被挡住，不叠加网络请求', async () => {
    const { fake, controller } = setup()
    const first = controller.check()
    await expect(controller.check()).resolves.toMatchObject({ ok: false })
    await first
    expect(fake.calls.filter((call) => call === 'checkForUpdates')).toHaveLength(1)
  })

  it('检查失败降级为 error 状态，不抛异常', async () => {
    const { fake, controller, last } = setup()
    fake.checkError = new Error('GitHub 不可达')
    await expect(controller.check()).resolves.toEqual({ ok: false, reason: 'GitHub 不可达' })
    expect(last().phase).toBe('error')
  })

  it('下载失败降级为 error，不会误报「已就绪」', async () => {
    const { fake, controller, last } = setup()
    await controller.check()
    fake.emit('update-available', { version: '2.0.19' })
    fake.downloadError = new Error('磁盘空间不足')
    await expect(controller.download()).resolves.toEqual({ ok: false, reason: '磁盘空间不足' })
    expect(last().phase).toBe('error')
    expect(canInstall(last())).toBe(false)
  })
})

describe('开发环境防坑', () => {
  it('app.isPackaged=false 时返回人话、不抛错、不发任何请求', async () => {
    const { fake, controller, last } = setup(false)
    await expect(controller.check()).resolves.toEqual({
      ok: false,
      reason: UPDATER_DEV_MESSAGE
    })
    expect(last().phase).toBe('dev')
    expect(last().message).toBe(UPDATER_DEV_MESSAGE)
    expect(fake.calls).toEqual([])
  })

  it('开发环境里 download / install 也一律拒绝', async () => {
    const { fake, controller } = setup(false)
    await expect(controller.download()).resolves.toMatchObject({ ok: false })
    expect(controller.install().ok).toBe(false)
    expect(fake.calls).toEqual([])
  })
})

describe('事件归一化与状态边界', () => {
  it('GitHub 的 releaseNotes 数组会拼成 Markdown', () => {
    const notes = toReleaseNotes([
      { version: '2.0.19', note: '新增更新' },
      { version: '2.0.18', note: '修复漏答' }
    ])
    expect(notes).toContain('## 2.0.19')
    expect(notes).toContain('修复漏答')
    expect(toReleaseNotes('单行说明')).toBe('单行说明')
    expect(toReleaseNotes(undefined)).toBe('')
  })

  it('进度百分比会被夹在 0..100，脏数据不进 UI', () => {
    let state = createInitialUpdaterState('2.0.18')
    state = reduceUpdaterState(state, { type: 'download-started' })
    expect(reduceUpdaterState(state, { type: 'progress', percent: 999 }).percent).toBe(100)
    expect(reduceUpdaterState(state, { type: 'progress', percent: -20 }).percent).toBe(0)
    expect(reduceUpdaterState(state, { type: 'progress', percent: NaN }).percent).toBe(0)
  })

  it('「稍后提醒」只收起弹窗，后续进度不会把弹窗顶回来', () => {
    let state = createInitialUpdaterState('2.0.18')
    state = reduceUpdaterState(state, { type: 'download-started' })
    state = reduceUpdaterState(state, { type: 'dismiss' })
    expect(state.dismissed).toBe(true)
    state = reduceUpdaterState(state, { type: 'progress', percent: 50 })
    expect(state.dismissed).toBe(true)
    expect(state.phase).toBe('downloading')
    state = reduceUpdaterState(state, { type: 'downloaded' })
    expect(state.dismissed).toBe(false)
  })

  it('未知事件不上报，下载完成后的迟到进度不改坏状态', () => {
    expect(normalizeUpdaterEvent('update-cancelled', [])).toBeNull()
    let state = createInitialUpdaterState('2.0.18')
    state = reduceUpdaterState(state, { type: 'downloaded' })
    expect(reduceUpdaterState(state, { type: 'progress', percent: 12 }).phase).toBe('downloaded')
  })
})

describe('发布配置一致性', () => {
  const root = process.cwd()
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const yml = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8')

  it('版本不能倒退（electron-updater 靠 semver 比较，曾把 2.0.17 降成 2.0.13）', () => {
    const [major, minor, patch] = String(pkg.version).split('.').map(Number)
    // 2.0.18 是引入应用内更新的那一版；之后每次发版都必须 ≥ 它。
    // 不锁死 major：3.0.0 是能力定型后的基线版本，semver 上远高于 2.0.18。
    const atLeast218 = major > 2 || (major === 2 && (minor > 0 || patch >= 18))
    expect(Number.isInteger(major)).toBe(true)
    expect(atLeast218).toBe(true)
  })

  it('package.json 的 build.publish 指向真实 GitHub 仓库', () => {
    const publish = Array.isArray(pkg.build?.publish) ? pkg.build.publish[0] : pkg.build?.publish
    expect(publish).toMatchObject({
      provider: 'github',
      owner: 'qingfeng092802',
      repo: 'AI-Help'
    })
  })

  it('electron-builder.yml 与 package.json 的 publish 逐字段一致', () => {
    const publish = Array.isArray(pkg.build?.publish) ? pkg.build.publish[0] : pkg.build?.publish
    for (const key of ['provider', 'owner', 'repo', 'releaseType']) {
      const pattern = new RegExp(`^\\s*${key}:\\s*(\\S+)\\s*$`, 'm')
      const match = yml.match(pattern)
      expect(match, `electron-builder.yml 缺少 publish.${key}`).not.toBeNull()
      expect(match?.[1]).toBe(String(publish[key]))
    }
  })

  it('electron-updater / electron-log 必须在 dependencies（否则打不进 asar）', () => {
    expect(pkg.dependencies['electron-updater']).toBeTruthy()
    expect(pkg.dependencies['electron-log']).toBeTruthy()
    expect(pkg.devDependencies['electron-updater']).toBeUndefined()
  })
})
