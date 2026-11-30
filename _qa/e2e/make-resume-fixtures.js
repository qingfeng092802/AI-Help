/* eslint-disable */
/**
 * 生成简历 PDF 测试样本（一次性，产物放 _qa/e2e/fixtures/）。
 *
 * 为什么用 Electron 自己生成而不是装个 PDF 库：
 *   1. `webContents.printToPDF` 是 Electron 自带能力，不新增依赖；
 *   2. 中文排版走系统字体，抽出来的文字层和真实用户给 HR 系统的 PDF 同源，
 *      用合成 ASCII PDF 测不出「中文换行被拆成单个汉字」这类真问题。
 *
 * 产物：
 *   resume-cn.pdf       正常中文简历（≥150 字，可被分析）
 *   resume-scan.pdf     只有 canvas 图形、没有文字节点 —— 模拟扫描件/图片版简历
 *   resume-broken.pdf   有 PDF 文件头但结构损坏
 *   resume-encrypted.pdf 带 /Encrypt 字典，用于走到加密分支
 *
 *   node _qa/e2e/make-resume-fixtures.js
 */
const fs = require('fs')
const path = require('path')
const { app, BrowserWindow } = require('electron')

const FIXTURE_DIR = path.join(__dirname, 'fixtures')

const RESUME_BODY = `
<h1>陈延 · 前端开发工程师</h1>
<p>3 年经验 ｜ 上海 ｜ 1998 年</p>

<h2>教育背景</h2>
<p>2019–2023 &nbsp; 某大学 &nbsp; 软件工程 &nbsp; 本科</p>

<h2>技能</h2>
<p>TypeScript、React 18、Vue3、Vite、Webpack、Node.js（Express）、Canvas；了解 WebGL 基础。</p>

<h2>工作经历</h2>
<p><b>2023.07–2025.02 &nbsp; 星野科技 &nbsp; 前端开发（电商中台）</b></p>
<ul>
  <li>负责商家后台的订单列表与批量操作模块，日活商家 1.2 万。</li>
  <li>把订单列表首屏从 3.4s 压到 1.2s：虚拟滚动 + 接口分页缓存 + 图片懒加载。</li>
  <li>参与权限系统重构，把 12 个页面的手写权限判断收敛成一个 usePermission hook。</li>
</ul>
<p><b>2025.03–至今 &nbsp; 澜图数据 &nbsp; 前端开发（监控平台）</b></p>
<ul>
  <li>主导图表组件库重写，从 ECharts 封装改为自研 Canvas 渲染，包体积 480KB 降到 96KB。</li>
  <li>搭建前端埋点与错误上报，线上 JS 错误率从 0.8% 降到 0.2%。</li>
  <li>用 Vite 替换 Webpack，本地冷启动 38s 降到 4s。</li>
</ul>

<h2>项目</h2>
<ul>
  <li>开源一个轻量表格虚拟滚动组件（约 300 star），支持不定高行与列冻结。</li>
  <li>写过一篇《Canvas 图表性能优化》内部技术分享。</li>
</ul>
`

const RESUME_HTML = `<!DOCTYPE html><html><head><meta charset="utf-8">
<style>
  body { font-family: "Microsoft YaHei", "PingFang SC", sans-serif; font-size: 12px; line-height: 1.7; margin: 32px; color: #111; }
  h1 { font-size: 19px; margin: 0 0 4px; }
  h2 { font-size: 13px; margin: 16px 0 6px; border-bottom: 1px solid #ccc; padding-bottom: 3px; }
  ul { margin: 4px 0 8px; padding-left: 18px; }
  li { margin: 2px 0; }
</style></head><body>${RESUME_BODY}</body></html>`

/**
 * 扫描件样本：手拼一个「只有一张 1×1 图像、没有任何文字」的最小 PDF。
 *
 * 为什么不靠 printToPDF 生成：第二次 `loadFile` 在同一进程里会 ERR_FAILED(-2)（第一次正常），
 * 换成 canvas / SVG 都一样；而「无文字层」这件事只需要一个合法但内容不是文字的页，
 * 手拼 60 行反而更可靠，也不受渲染管线影响。
 */
function scannedPdf() {
  const image = Buffer.from([0x80])
  const content = Buffer.from('q 595 0 0 842 0 0 cm /Im0 Do Q\n', 'latin1')

  const objects = [
    { dict: '<< /Type /Catalog /Pages 2 0 R >>' },
    { dict: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    {
      dict:
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ' +
        '/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>'
    },
    {
      dict:
        '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 ' +
        `/ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${image.length} >>`,
      stream: image
    },
    { dict: `<< /Length ${content.length} >>`, stream: content }
  ]

  let out = '%PDF-1.4\n'
  const offsets = []
  objects.forEach((object, index) => {
    offsets.push(out.length)
    const id = index + 1
    if (object.stream) {
      out += `${id} 0 obj\n${object.dict}\nstream\n`
      out += object.stream.toString('latin1')
      out += '\nendstream\nendobj\n'
    } else {
      out += `${id} 0 obj\n${object.dict}\nendobj\n`
    }
  })

  const xrefStart = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) {
    out += `${String(offset).padStart(10, '0')} 00000 n \n`
  }
  out +=
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n` +
    `startxref\n${xrefStart}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

async function pdfFromHtml(html, name) {
  /**
   * 用临时文件而不是 data: URL —— data: 里塞 canvas + script 时 Chromium 会报
   * ERR_FAILED(-2)（内容过长 + URL 编码后的脚本被当成非法转义），换个页面就复现不了。
   */
  const tmpHtml = path.join(FIXTURE_DIR, `.tmp-${name}.html`)
  fs.writeFileSync(tmpHtml, html, 'utf-8')
  const win = new BrowserWindow({ show: false, width: 900, height: 1200 })
  await win.loadFile(tmpHtml)
  // 让 canvas 脚本跑完再打印，否则可能得到一张空白页
  await new Promise((resolve) => setTimeout(resolve, 400))
  const buffer = await win.webContents.printToPDF({
    printBackground: true,
    pageSize: 'A4',
    margins: { marginType: 'default' }
  })
  win.destroy()
  fs.unlinkSync(tmpHtml)
  return buffer
}

/** 手工拼一个带 /Encrypt 的最小 PDF：pdfjs 见到加密字典会走 PasswordException 分支 */
function encryptedPdf() {
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >>\nendobj\n',
    '4 0 obj\n<< /Length 20 >>\nstream\nBT ET\nendstream\nendobj\n',
    '5 0 obj\n<< /Filter /Standard /V 1 /R 2 /O <00> /U <00> /P -1 >>\nendobj\n'
  ]
  const body = objects.join('')
  const header = '%PDF-1.4\n'
  const xrefOffset = header.length + body.length
  const xref =
    'xref\n0 6\n0000000000 65535 f \n' +
    objects
      .map(() => '0000000000 00000 n \n')
      .join('')
  const trailer =
    `trailer\n<< /Size 6 /Root 1 0 R /Encrypt 5 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(header + body + xref + trailer, 'latin1')
}

app.whenReady().then(async () => {
  fs.mkdirSync(FIXTURE_DIR, { recursive: true })

  const steps = [
    ['resume-cn.pdf', () => pdfFromHtml(RESUME_HTML, 'resume')],
    ['resume-scan.pdf', () => Promise.resolve(scannedPdf())]
  ]
  for (const [file, build] of steps) {
    try {
      const buffer = await build()
      fs.writeFileSync(path.join(FIXTURE_DIR, file), buffer)
      console.log(`${file.padEnd(21)}${buffer.length} 字节`)
    } catch (error) {
      console.log(`${file.padEnd(21)}生成失败：${error && error.message ? error.message : error}`)
    }
  }

  const broken = Buffer.from(
    '%PDF-1.7\n' + '这不是一个完整的 PDF\n'.repeat(40) + 'trailer\n<< /Size 3 >>\n%%EOF\n',
    'utf8'
  )
  fs.writeFileSync(path.join(FIXTURE_DIR, 'resume-broken.pdf'), broken)
  console.log(`resume-broken.pdf    ${broken.length} 字节`)

  const encrypted = encryptedPdf()
  fs.writeFileSync(path.join(FIXTURE_DIR, 'resume-encrypted.pdf'), encrypted)
  console.log(`resume-encrypted.pdf ${encrypted.length} 字节`)

  app.exit(0)
})