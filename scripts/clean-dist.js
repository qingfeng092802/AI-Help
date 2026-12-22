#!/usr/bin/env node
/**
 * 清理 dist/ 下的历史安装包（默认 dry-run，传 --apply 才真正删除）。
 * 始终保留：当前 package.json 版本 + 最新 2 个版本 + win-unpacked + 使用说明.txt。
 */
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const pkg = require(path.join(root, 'package.json'))
const distDir = path.join(root, 'dist')
const apply = process.argv.includes('--apply')
const keepLatest = 2

function parseSemver(v) {
  return v.split('.').map((n) => Number(n) || 0)
}
function compareSemverDesc(a, b) {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pb[i] - pa[i]
  }
  return 0
}

if (!fs.existsSync(distDir)) {
  console.log('[clean-dist] dist/ 不存在，无需清理')
  process.exit(0)
}

const entries = fs.readdirSync(distDir)
const versionRe = /^InterviewAssistant-(\d+\.\d+\.\d+)-/
const versions = [...new Set(entries.map((n) => versionRe.exec(n)?.[1]).filter(Boolean))].sort(
  compareSemverDesc
)
const keepVersions = new Set([pkg.version, ...versions.slice(0, keepLatest)])

const candidates = entries
  .filter((name) => {
    const match = versionRe.exec(name)
    if (!match) return false
    return !keepVersions.has(match[1])
  })
  .map((name) => {
    const full = path.join(distDir, name)
    return { name, full, size: fs.statSync(full).size }
  })

const totalMb = (candidates.reduce((sum, item) => sum + item.size, 0) / 1024 / 1024).toFixed(1)
console.log(`[clean-dist] 保留版本：${[...keepVersions].join(', ')}`)
if (candidates.length === 0) {
  console.log('[clean-dist] 没有可清理的历史安装包')
  process.exit(0)
}

console.log(
  `[clean-dist] ${apply ? '删除' : '可删除（dry-run）'} ${candidates.length} 个文件，约 ${totalMb} MB：`
)
for (const item of candidates) {
  console.log(`  - dist/${item.name} (${(item.size / 1024 / 1024).toFixed(1)} MB)`)
  if (apply) fs.unlinkSync(item.full)
}
if (!apply) {
  console.log('[clean-dist] 确认无误后执行：node scripts/clean-dist.js --apply')
}
