#!/usr/bin/env node
/**
 * 零依赖 WCAG AA 对比度检查器（替代外部 contrast.mjs）。
 * 解析 src/renderer/src/styles.css 中的 .theme-dark / .theme-light RGB 变量，
 * 校验正文、次要文本与 4 组 --status-* 语义色在 bg / surface / surface-2 上的对比度。
 */
import fs from 'node:fs'
import path from 'node:path'

const CSS_PATH = path.resolve(process.argv[2] || 'src/renderer/src/styles.css')
const css = fs.readFileSync(CSS_PATH, 'utf8')

function extractVars(selectorPattern) {
  const re = new RegExp(`${selectorPattern}\\s*\\{([\\s\\S]*?)\\}`, 'm')
  const match = css.match(re)
  if (!match) return {}
  const vars = {}
  const lineRe = /(--[a-z0-9-]+)\s*:\s*(\d+)\s+(\d+)\s+(\d+)\s*;/gi
  for (const m of match[1].matchAll(lineRe)) {
    vars[m[1]] = [Number(m[2]), Number(m[3]), Number(m[4])]
  }
  return vars
}

function luminance([r, g, b]) {
  const toLinear = (c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
}

function contrast(c1, c2) {
  const l1 = luminance(c1)
  const l2 = luminance(c2)
  const hi = Math.max(l1, l2)
  const lo = Math.min(l1, l2)
  return (hi + 0.05) / (lo + 0.05)
}

const themes = [
  { name: 'theme-dark', vars: extractVars(':root,\\s*\\.theme-dark') },
  { name: 'theme-light', vars: extractVars('\\.theme-light') }
]

const bgKeys = ['--app-bg', '--app-surface', '--app-surface-2']
const fgKeys = [
  { key: '--app-text', min: 4.5 },
  { key: '--app-muted', min: 4.5 },
  { key: '--app-accent', min: 3.0 },
  { key: '--status-success', min: 4.5 },
  { key: '--status-warning', min: 4.5 },
  { key: '--status-danger', min: 4.5 },
  { key: '--status-info', min: 4.5 }
]

let failed = 0
let checked = 0

for (const theme of themes) {
  console.log(`\n[${theme.name}]`)
  for (const fg of fgKeys) {
    if (!theme.vars[fg.key]) {
      console.error(`  MISS  ${fg.key}`)
      failed += 1
      continue
    }
    for (const bgKey of bgKeys) {
      if (!theme.vars[bgKey]) continue
      const ratio = contrast(theme.vars[fg.key], theme.vars[bgKey])
      checked += 1
      const ok = ratio >= fg.min
      if (!ok) failed += 1
      console.log(
        `  ${ok ? 'PASS' : 'FAIL'}  ${fg.key} on ${bgKey}: ${ratio.toFixed(2)}:1 (min ${fg.min}:1)`
      )
    }
  }
}

console.log(`\nSummary: ${checked} checked, ${failed} failed`)
if (failed > 0) process.exit(1)
