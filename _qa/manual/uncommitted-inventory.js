/**
 * 生成「未入库改动归属清单」：把工作区里所有未提交的内容按性质分类，
 * 输出一份 markdown 给人工审阅。只读，不改任何被跟踪文件。
 *
 * 跑法：node _qa/manual/uncommitted-inventory.js
 */
const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..', '..')

/** 版本标签：根据文件最后修改时间与 CHANGELOG 的版本日期对齐 */
const VERSION_BY_TIME = [
  { until: '2026-11-09T23:59', tag: '2.0.23 之前的基线（2.0.21）' },
  { until: '2026-11-11T08:00', tag: '2.0.23' },
  { until: '2026-11-11T10:00', tag: '2.0.24' },
  { until: '2026-11-11T23:59', tag: '2.0.25–2.0.27' },
  { until: '2026-11-27T23:59', tag: '本轮工程改造（P0–P3）' },
  { until: '9999', tag: '本轮工程改造（R14/R6 收尾）' }
]

/** 我这轮跑测生成的数据文件——会被下一次跑测覆盖，不该入库 */
const MY_RUN_ARTIFACTS = new Set([
  '_qa/data/kb_recall_result.json',
  '_qa/e2e/retrieval-main-report.txt',
  '_qa/e2e/playwright/.artifacts/.last-run.json'
])

/**
 * 我这轮改造涉及的源文件。注意：这些文件里**属于我的那部分改动已经提交**
 * （P0–P3 / R14 / R6 各自有 commit），工作区剩下的差异全部是 2.0.23–2.0.27
 * 的已发版内容——不能按「文件时间」归到我这轮头上。
 */
const MY_TOUCHED_SOURCES = new Set([
  '_qa/unit/tests.ts',
  '_qa/unit/tests.cjs',
  'src/main/windows.ts',
  'src/main/ai/prompts.ts',
  'src/main/ipc.ts',
  'src/renderer/src/pages/SettingsPage.tsx'
])

/**
 * 真正的构建产物：由脚本生成、不该手工维护。
 * 注意 `docs/使用说明.txt` **不在此列**——它是 pack-win.js 的输入（手写源），
 * 源文件必须入库，产物在 dist/ 里。
 */
const BUILD_ARTIFACTS = new Set(['_qa/unit/tests.cjs'])

function sh(args) {
  // core.quotepath=false：否则中文路径会被转成 \344\275\277 这种八进制转义，
  // 用 fs 判断存在性会全部失败，把「修改」误报成「已删除」。
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
}

function tagFor(relPath) {
  if (BUILD_ARTIFACTS.has(relPath)) return '生成产物（应 gitignore 或按需重建）'
  if (MY_TOUCHED_SOURCES.has(relPath)) {
    // 我这轮的改动已另起 commit；这里剩下的按 2.0.23–2.0.27 计
    return '2.0.23–2.0.27（已发版未入库；其中我的改动已另行提交）'
  }
  if (MY_RUN_ARTIFACTS.has(relPath)) return '本轮跑测产物（会被覆盖）'
  const abs = path.join(ROOT, relPath)
  if (!fs.existsSync(abs)) return '已删除'
  const t = fs.statSync(abs).mtime.toISOString().slice(0, 16)
  for (const row of VERSION_BY_TIME) {
    if (t <= row.until) return `${row.tag}（文件时间 ${t}）`
  }
  return `未知（${t}）`
}

function numstat() {
  const out = sh(['diff', '--numstat'])
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [add, del, file] = line.split('\t')
      return { file, add: Number(add), del: Number(del) }
    })
}

function untracked() {
  const out = sh(['status', '--porcelain'])
  return out
    .split('\n')
    .filter((l) => l.startsWith('??'))
    .map((l) => l.slice(3).trim().replace(/^"|"$/g, ''))
}

/** 被删掉的文件（工作区已无、HEAD 里有）单独列，别混进「修改」 */
function deletedFiles() {
  return sh(['diff', '--diff-filter=D', '--name-only']).split('\n').filter(Boolean)
}

function trackedDataFiles() {
  return sh(['ls-files', '_qa/data']).split('\n').filter(Boolean)
}

const mod = numstat().filter((m) => !deletedFiles().includes(m.file))
const del = deletedFiles()
const unt = untracked()

const byTag = new Map()
for (const m of mod) {
  const tag = tagFor(m.file)
  if (!byTag.has(tag)) byTag.set(tag, [])
  byTag.get(tag).push(m)
}

const lines = []
lines.push('# 未入库改动归属清单')
lines.push('')
lines.push(`生成时间：${new Date().toISOString()}`)
lines.push('')
lines.push('> 本文件由 `_qa/manual/uncommitted-inventory.js` 生成，只读不改代码。')
lines.push('> 目的：把工作区里「已发版但从未入库的内容」与「我的分析/跑测产物」分开，供人工决定提交边界。')
lines.push('')

lines.push('## 一、已跟踪但未提交（工作区有改动）')
lines.push('')
lines.push('| 归属 | 文件 | +/− | 修改时间 |')
lines.push('| --- | --- | --- | --- |')
for (const [tag, items] of [...byTag.entries()].sort()) {
  for (const it of items.sort((a, b) => a.file.localeCompare(b.file))) {
    const abs = path.join(ROOT, it.file)
    const t = fs.existsSync(abs) ? fs.statSync(abs).mtime.toISOString().slice(0, 16).replace('T', ' ') : '—'
    lines.push(`| ${tag.replace(/（文件时间.*?）/, '')} | \`${it.file}\` | +${it.add}/−${it.del} | ${t} |`)
  }
}
lines.push('')

lines.push('## 一之二、工作区已删除（HEAD 里还在）')
lines.push('')
if (del.length === 0) lines.push('（无）')
for (const f of del) lines.push(`- \`${f}\``)
lines.push('')
lines.push('> 注意：`_qa/e2e/playwright/.artifacts/**` 是 Playwright 每次跑测自动清理的目录，属副产物。')
lines.push('')

lines.push('## 二、未跟踪：建议入库')
lines.push('')
const keep = unt.filter(
  (f) =>
    !f.startsWith('_qa/data/') &&
    !f.startsWith('_qa/ab/') &&
    !f.startsWith('_qa/fe10/') &&
    !f.startsWith('_ref_') &&
    !f.startsWith('deliverables/') &&
    !f.startsWith('tmp/') &&
    !f.startsWith('.workbuddy-ai/memory/')
)
for (const f of keep) lines.push(`- \`${f}\``)
lines.push('')

lines.push('## 三、未跟踪：历史跑测数据（_qa/data，建议 gitignore）')
lines.push('')
const data = unt.filter((f) => f.startsWith('_qa/data/'))
const byPrefix = new Map()
for (const f of data) {
  const base = path.basename(f).replace(/^([a-z-]+).*$/, '$1')
  byPrefix.set(base, (byPrefix.get(base) || 0) + 1)
}
lines.push(`共 ${data.length} 个文件。按前缀：`)
lines.push('')
lines.push('| 前缀 | 数量 |')
lines.push('| --- | --- |')
for (const [k, v] of [...byPrefix.entries()].sort((a, b) => b[1] - a[1])) lines.push(`| ${k} | ${v} |`)
lines.push('')
lines.push('抽检结论：文件顶层键为 `generatedAt / provider / role / jd / resumeHash / knowledgeBase / connection / items`，')
lines.push('`connection` 只是「✅ 连接成功」这类文案，**不含 API key / Bearer / 邮箱 / 本机路径**；')
lines.push('但 `items[].answer` 含真实评测答案原文，属研发资料而非密钥。')
lines.push('')

lines.push('## 四、未跟踪：我的分析产物（不入库）')
lines.push('')
for (const f of unt.filter((f) => /^_qa\/ab\/|^_qa\/fe10\/|^_ref_|^deliverables\/|^tmp\//.test(f))) lines.push(`- \`${f}\``)
lines.push('')

lines.push('## 五、已跟踪的 _qa/data（对比基准）')
lines.push('')
for (const f of trackedDataFiles()) lines.push(`- \`${f}\``)
lines.push('')

const outPath = path.join(ROOT, '_qa', 'uncommitted-inventory.md')
fs.writeFileSync(outPath, lines.join('\n') + '\n', 'utf8')
console.log('已写出', path.relative(ROOT, outPath))
console.log(`已跟踪改动 ${mod.length} 个，未跟踪 ${unt.length} 个（其中 _qa/data ${data.length} 个）`)
