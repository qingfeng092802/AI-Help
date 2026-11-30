/**
 * 三轨路由器的恒等测试（**不分版本、任何 IA_PROMPT_VERSION 下都跑**）。
 *
 * 这一条守的是「路由本身没接错」：选版规则、当前版本与 env 一致、
 * 三个轨道各自导出的形状完整、三条轨真的不是同一个东西。
 * 至于每条轨的内容红线，各归各的版本单测管。
 */
import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'

import { PROMPT_VERSION, QUESTION_TYPE_BLOCKS, ROLE_AND_FORMAT, buildSystemPrompt } from '../src/main/ai/prompts'
import { resolvePromptVersion } from '../src/main/ai/prompts/router-env'
import * as trackA from '../src/main/ai/prompts/v232'
import * as trackB from '../src/main/ai/prompts/vDSH'
import * as trackC from '../src/main/ai/prompts/vGemini'
import { ENV_VERSION } from './helpers/prompt-version'

function sha(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

describe('Prompt 版本路由', () => {
  it('选版规则：A/B/C 大写小写都认，其它一律回落 A', () => {
    expect(resolvePromptVersion('A')).toBe('A')
    expect(resolvePromptVersion('b')).toBe('B')
    expect(resolvePromptVersion(' c ')).toBe('C')
    expect(resolvePromptVersion('')).toBe('A')
    expect(resolvePromptVersion('v232')).toBe('A')
  })

  it('不传参数时读进程环境变量（缺省仍是 A）', () => {
    expect(resolvePromptVersion()).toBe(
      ENV_VERSION === 'B' ? 'B' : ENV_VERSION === 'C' ? 'C' : 'A'
    )
  })

  it('当前生效版本与 IA_PROMPT_VERSION 一致', () => {
    expect(PROMPT_VERSION).toBe(ENV_VERSION === 'B' ? 'B' : ENV_VERSION === 'C' ? 'C' : 'A')
  })

  it('三条轨道形状一致：都能拼系统提示词，都覆盖 15 种题型', () => {
    for (const track of [trackA, trackB, trackC]) {
      expect(typeof track.buildSystemPrompt).toBe('function')
      expect(typeof track.buildQuestionPrompt).toBe('function')
      expect(typeof track.buildAskBackDirective).toBe('function')
      expect(typeof track.ROLE_AND_FORMAT).toBe('string')
      expect(track.ROLE_AND_FORMAT.length).toBeGreaterThan(500)
      expect(Object.keys(track.QUESTION_TYPE_BLOCKS).length).toBe(15)
    }
  })

  it('路由器导出的就是当前轨道的同一份对象（不是复制品）', () => {
    const active = PROMPT_VERSION === 'A' ? trackA : PROMPT_VERSION === 'B' ? trackB : trackC
    expect(ROLE_AND_FORMAT).toBe(active.ROLE_AND_FORMAT)
    expect(QUESTION_TYPE_BLOCKS).toBe(active.QUESTION_TYPE_BLOCKS)
    expect(buildSystemPrompt).toBe(active.buildSystemPrompt)
  })

  it('C 轨确实是独立的一份，不是 A/B 的别名', () => {
    expect(sha(trackC.ROLE_AND_FORMAT)).not.toBe(sha(trackA.ROLE_AND_FORMAT))
    expect(sha(trackC.ROLE_AND_FORMAT)).not.toBe(sha(trackB.ROLE_AND_FORMAT))
    expect(trackC.ROLE_AND_FORMAT).toContain('正在参加真实面试的候选人')
  })
})