#!/usr/bin/env node
/**
 * 零依赖 data-testid 与提示板防 tooltip 泄露守卫（替代外部 sloplint）。
 *
 * 用法：
 *   node scripts/check-testids.mjs --snapshot   # 写入 docs/testids-baseline.json
 *   node scripts/check-testids.mjs --verify     # 校验基线中全部静态 testid 未丢失，且 overlay 无原生 title=
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve('src/renderer/src')
const BASELINE = path.resolve('docs/testids-baseline.json')

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(tsx|ts)$/.test(entry.name)) out.push(full)
  }
  return out
}

function collectTestIds(dir) {
  const ids = new Set()
  const attrRe = /data-testid=["']([^"'${}]+)["']/g
  for (const file of walk(dir)) {
    const text = fs.readFileSync(file, 'utf8')
    for (const m of text.matchAll(attrRe)) ids.add(m[1])
  }
  return [...ids].sort()
}

function checkOverlayNoNativeTitle() {
  const overlayDir = path.join(ROOT, 'overlay')
  const violations = []
  const titleAttrRe = /\btitle\s*=/g
  for (const file of walk(overlayDir)) {
    const text = fs.readFileSync(file, 'utf8')
    const lines = text.split(/\r?\n/)
    lines.forEach((line, idx) => {
      if (line.trim().startsWith('//') || line.trim().startsWith('*')) return
      if (titleAttrRe.test(line)) {
        violations.push(`${path.relative(process.cwd(), file)}:${idx + 1}: ${line.trim()}`)
      }
      titleAttrRe.lastIndex = 0
    })
  }
  return violations
}

const mode = process.argv[2] || '--verify'
const current = collectTestIds(ROOT)

if (mode === '--snapshot') {
  fs.mkdirSync(path.dirname(BASELINE), { recursive: true })
  fs.writeFileSync(BASELINE, JSON.stringify({ testIds: current }, null, 2) + '\n', 'utf8')
  console.log(`Snapshot saved: ${current.length} static data-testid -> ${BASELINE}`)
  process.exit(0)
}

if (!fs.existsSync(BASELINE)) {
  console.error(`Baseline missing: ${BASELINE}. Run with --snapshot first.`)
  process.exit(1)
}

const expected = JSON.parse(fs.readFileSync(BASELINE, 'utf8')).testIds || []
const currentSet = new Set(current)
const missing = expected.filter((id) => !currentSet.has(id))
const titleViolations = checkOverlayNoNativeTitle()

console.log(`data-testid baseline=${expected.length}, current=${current.length}, missing=${missing.length}`)
if (missing.length > 0) {
  console.error('Missing data-testid:\n' + missing.map((id) => `  - ${id}`).join('\n'))
}
if (titleViolations.length > 0) {
  console.error('Overlay native title= forbidden (screen-share leak risk):\n' + titleViolations.join('\n'))
}
if (missing.length > 0 || titleViolations.length > 0) process.exit(1)
console.log('PASS: all baseline data-testid kept and overlay has zero native title=')
