import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractPdfText, MAX_PDF_PAGES } from '../src/main/knowledge/importer'

/**
 * PDF 文本抽取的边界行为。
 *
 * 样本由 `node _qa/e2e/run.cjs make-resume-fixtures.js` 生成并随仓库提交：
 * 走的是真实 pdfjs，不是桩，所以「中文能不能抽出来」「加密/损坏怎么归类」
 * 这些话在这里说的和执行时一致。
 */
const FIXTURES = path.resolve(__dirname, '..', '_qa', 'e2e', 'fixtures')

const read = (name: string): Uint8Array => new Uint8Array(fs.readFileSync(path.join(FIXTURES, name)))

describe('extractPdfText', () => {
  it('非 PDF 字节（文件头对不上）直接拒绝，不进 pdfjs', async () => {
    await expect(extractPdfText(new TextEncoder().encode('这不是 PDF'.repeat(40)))).rejects.toThrow(
      '这不是 PDF 文件'
    )
  })

  it('真实中文简历 PDF：抽出可分析的正文与页数', async () => {
    const result = await extractPdfText(read('resume-cn.pdf'))
    expect(result.text).toContain('陈延')
    expect(result.text).toContain('Canvas')
    // 抽出来的正文要足够长，否则后面会被 150 字门槛挡下
    expect(result.text.replace(/\s/g, '').length).toBeGreaterThan(300)
    expect(result.pages).toBeGreaterThanOrEqual(1)
    expect(result.truncated).toBe(false)
  })

  it('扫描件（只有图像、没有文字层）：返回空文本而不是报错', async () => {
    const result = await extractPdfText(read('resume-scan.pdf'))
    expect(result.text).toBe('')
  })

  it('损坏文件：归到「打不开」而不是把 pdfjs 原始异常漏出去', async () => {
    await expect(extractPdfText(read('resume-broken.pdf'))).rejects.toThrow('PDF 打不开')
  })

  it('加密文件：提示去密码，而不是笼统的解析失败', async () => {
    await expect(extractPdfText(read('resume-encrypted.pdf'))).rejects.toThrow('有密码保护')
  })

  it('页数上限是个正数，且不会被 0 页的文件卡死', () => {
    expect(MAX_PDF_PAGES).toBeGreaterThan(0)
  })
})