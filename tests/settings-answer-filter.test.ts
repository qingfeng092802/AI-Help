import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_ANSWER_FILTER_LEVEL } from '../src/shared/answerIntent'

// `defaultSettings()` 会读 `app.getPath('documents')` 拼默认数据目录，
// 而 `_qa/unit` 与单测都跑在纯 node 下（没有 electron）。这里只把它替换成
// 一个固定路径，被测的是「字段默认值」而不是路径本身。
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/ia-test' },
  safeStorage: { isEncryptionAvailable: () => false }
}))

const { defaultSettings } = await import('../src/main/store/settings')

/**
 * 自答内容过滤档位的持久化契约。
 *
 * 为什么要单独测：这是老用户升级后最容易被「深合并默认值」悄悄改写的字段之一。
 * 如果旧 settings.json 里没有这个键，加载后必须是默认档（不能是 undefined，
 * 否则 IPC 传进 asr 会变成 `level !== 'off'` 恒真、但 normalizeLevel 又把它变成
 * standard —— 看起来能跑，实际上用户的显式选择被吞了）。
 */

describe('answerFilterLevel 设置项', () => {
  it('默认是标准档（不是 off，也不是 strict）', () => {
    const settings = defaultSettings()
    expect(settings.answerFilterLevel).toBe(DEFAULT_ANSWER_FILTER_LEVEL)
    expect(settings.answerFilterLevel).toBe('standard')
  })

  it('默认开启内容过滤，但电平门控仍保持关闭（两者互不影响）', () => {
    const settings = defaultSettings()
    expect(settings.answerFilterLevel).not.toBe('off')
    expect(settings.speakerGating).toBe(false)
  })
})
