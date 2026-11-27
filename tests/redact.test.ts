/**
 * 日志脱敏（R7）——锁住每一条规则的**形状**，而不是只测「有没有打码」。
 *
 * 这些文本都来自真实排障场景：用户贴出来的错误信息、API 响应回显、
 * 导出目录路径。规则一旦退化成「全删」或「不匹配」，排障价值就没了，
 * 所以每条都断言「保留的上下文」与「被打掉的值」两部分。
 */
import { describe, expect, it } from 'vitest'
import { redactLogArgs, redactSensitive } from '../src/shared/redact'

describe('redactSensitive：凭据', () => {
  it('Authorization 头保留头名，值整体打码', () => {
    const input = 'Authorization: Bearer sk-abcdefghijklmnop'
    expect(redactSensitive(input)).toBe('Authorization: [REDACTED]')
  })

  it('Proxy-Authorization 同样处理', () => {
    expect(redactSensitive('proxy-authorization=Basic dXNlcjpwYXNz')).toBe(
      'proxy-authorization: [REDACTED]'
    )
  })

  it('没有头名的裸 Bearer token 也会被打码', () => {
    expect(redactSensitive('请求失败 bearer abcdef123456 请重试')).toBe(
      '请求失败 Bearer [REDACTED] 请重试'
    )
  })

  it('Gemini 的 ?key= 留在 URL 里，值打码', () => {
    const input =
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0:streamGenerateContent?alt=sse&key=AIzaSyD-1234567890'
    expect(redactSensitive(input)).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0:streamGenerateContent?alt=sse&key=[REDACTED]'
    )
  })

  it('key=value / key: value 形式统一成「键: [REDACTED]」', () => {
    expect(redactSensitive('apiKey: "sk-live-1234567890"')).toBe('apiKey: [REDACTED]')
    expect(redactSensitive('password=hunter2')).toBe('password: [REDACTED]')
    expect(redactSensitive('access_token=ya29.a0AfH6SMB')).toBe('access_token: [REDACTED]')
  })

  it('sk- 开头的密钥即使没有键名也打码', () => {
    expect(redactSensitive('返回 401：sk-proj-abcdefghijklmn 无效')).toBe(
      '返回 401：sk-[REDACTED] 无效'
    )
  })

  it('JWT 整段替换', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'
    expect(redactSensitive(`token ${jwt} 过期`)).toBe('token [REDACTED] 过期')
  })

  it('key 名出现在句子里但后面没有值时不误伤', () => {
    const input = '请检查 API Key 是否填写正确'
    expect(redactSensitive(input)).toBe(input)
  })
})

describe('redactSensitive：身份信息', () => {
  it('邮箱保留「是邮箱」的形状', () => {
    expect(redactSensitive('联系 alice.zhang+test@example.co.uk 处理')).toBe(
      '联系 [email] 处理'
    )
  })

  it('macOS 家目录保留目录结构，只替换用户名', () => {
    expect(redactSensitive('/Users/alice/Library/Application Support/app/diag.log')).toBe(
      '/Users/[user]/Library/Application Support/app/diag.log'
    )
  })

  it('Windows 家目录保留盘符与后续结构', () => {
    expect(redactSensitive('C:\\Users\\bob\\AppData\\Roaming\\app\\diag.log')).toBe(
      'C:\\Users\\[user]\\AppData\\Roaming\\app\\diag.log'
    )
  })
})

describe('redactSensitive：不误伤排障信息', () => {
  it('KV cache / 计时行原样保留', () => {
    const lines = [
      '[KV-Cache] PrefixHit: 4224 | Dynamic: 2015 | Total: 6239 (67.7%) | Type: deepseek',
      '[timing] prep=5 prompt=22090 first=478 total=3564',
      '[kb_cache] entries=30 chars=45000 approxKB=44'
    ]
    for (const line of lines) expect(redactSensitive(line)).toBe(line)
  })

  it('幂等：对已脱敏文本再跑一遍不变', () => {
    const once = redactSensitive(
      'Authorization: Bearer sk-abcdefghijklmn /Users/alice C:\\Users\\bob a@b.com'
    )
    expect(redactSensitive(once)).toBe(once)
  })

  it('空字符串原样返回', () => {
    expect(redactSensitive('')).toBe('')
  })
})

describe('redactLogArgs', () => {
  it('字符串脱敏、Error 取脱敏后的 stack、其他类型原样', () => {
    const err = new Error('apiKey: sk-abcdefghijklmn 无效')
    const args = redactLogArgs(['token=abcdef123', 42, err])
    expect(args[0]).toBe('token: [REDACTED]')
    expect(args[1]).toBe(42)
    expect(String(args[2])).toContain('apiKey: [REDACTED]')
    expect(String(args[2])).not.toContain('sk-abcdefghijklmn')
  })
})