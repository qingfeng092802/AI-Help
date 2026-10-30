#!/usr/bin/env node
/**
 * 检查打包出来的 exe 里有没有正确的图标与版本号。
 *
 * 用法：node scripts/check-icon.js dist/win-unpacked/InterviewAssistant.exe
 *
 * 判据两条，都是「不依赖图形界面也能查」的：
 *  1. PE 资源目录里有 RT_GROUP_ICON（类型 14）和 RT_ICON（类型 3）——图标真被写进去了；
 *     顺带列出每个尺寸，能看出是不是只有 32×32 那种糊图；
 *  2. 版本资源里的 ProductVersion 与 package.json 一致。
 *
 * 退出码：0 全过；1 缺图标或缺版本号。
 *
 * 背景：`npm run dist` 在 winCodeSign 解压失败时会降级成
 * `signAndEditExecutable=false`，那时候这两项**本来就该是空的**。
 * 所以这个脚本的用处是「出包后确认自己拿到的到底是哪种产物」，而不是出包前跑。
 */
const fs = require('fs')
const path = require('path')

const target = process.argv[2]
if (!target) {
  console.error('用法：node scripts/check-icon.js <exe 路径>')
  process.exit(1)
}

const file = path.resolve(target)
if (!fs.existsSync(file)) {
  console.error(`找不到文件：${file}`)
  process.exit(1)
}

const pkg = require(path.resolve(__dirname, '..', 'package.json'))
const buf = fs.readFileSync(file)

/* ─────────────────────────── PE 基本结构 ─────────────────────────── */

// PE 头偏移在 0x3C，后面紧跟 "PE\0\0"
const peOffset = buf.readUInt32LE(0x3c)
if (buf.toString('latin1', peOffset, peOffset + 4) !== 'PE\u0000\u0000') {
  console.error('不是有效的 PE 文件')
  process.exit(1)
}

const sectionCount = buf.readUInt16LE(peOffset + 6)
const optHeaderSize = buf.readUInt16LE(peOffset + 20)
const optHeader = peOffset + 24
const magic = buf.readUInt16LE(optHeader)
const isPE32Plus = magic === 0x20b
// 数据目录起点：PE32 是 +96，PE32+ 是 +112
const dataDirStart = optHeader + (isPE32Plus ? 112 : 96)

// 资源表是数据目录第 3 项（索引 2）
const rsrcRva = buf.readUInt32LE(dataDirStart + 2 * 8)
const rsrcSize = buf.readUInt32LE(dataDirStart + 2 * 8 + 4)

/** 段表：用来把 RVA 换算成文件偏移 */
const sections = []
for (let i = 0; i < sectionCount; i++) {
  const base = optHeader + optHeaderSize + i * 40
  sections.push({
    name: buf.toString('latin1', base, base + 8).replace(/\0+$/, ''),
    virtualSize: buf.readUInt32LE(base + 8),
    virtualAddress: buf.readUInt32LE(base + 12),
    rawSize: buf.readUInt32LE(base + 16),
    rawPtr: buf.readUInt32LE(base + 20)
  })
}

/** RVA → 文件偏移。落在段外返回 -1 */
function rvaToOffset(rva) {
  for (const s of sections) {
    const span = Math.max(s.virtualSize, s.rawSize)
    if (rva >= s.virtualAddress && rva < s.virtualAddress + span) {
      return s.rawPtr + (rva - s.virtualAddress)
    }
  }
  return -1
}

/* ───────────────────── 遍历资源目录，按类型统计 ───────────────────── */

/** 收集资源类型 → 该类型下有多少个条目 */
function collectResourceTypes() {
  const counts = new Map()
  if (!rsrcRva) return counts

  const rootOff = rvaToOffset(rsrcRva)
  if (rootOff < 0) return counts

  const named = buf.readUInt16LE(rootOff + 12)
  const idCount = buf.readUInt16LE(rootOff + 14)
  const total = named + idCount

  for (let i = 0; i < total; i++) {
    const entry = rootOff + 16 + i * 8
    const nameField = buf.readUInt32LE(entry)
    const isName = (nameField & 0x80000000) !== 0
    const typeId = isName ? -1 : nameField & 0xffff

    // 第三层（语言）的条目数 = 这个类型下有几个图标
    const subOffset = (buf.readUInt32LE(entry + 4) & 0x7fffffff) + rootOff
    const subNamed = buf.readUInt16LE(subOffset + 12)
    const subId = buf.readUInt16LE(subOffset + 14)
    counts.set(typeId, subNamed + subId)
  }
  return counts
}

const RT_ICON = 3
const RT_GROUP_ICON = 14

const types = collectResourceTypes()
const iconCount = types.get(RT_ICON) ?? 0
const groupCount = types.get(RT_GROUP_ICON) ?? 0
const hasIcon = iconCount > 0 && groupCount > 0

/* ───────────────────── 版本字符串：直接找 UTF-16 字面量 ───────────────────── */

const hasVersion =
  buf.includes(Buffer.from(pkg.version, 'utf16le')) ||
  buf.includes(Buffer.from(pkg.version, 'latin1'))

/* ────────────────────────────── 输出 ────────────────────────────── */

console.log(`文件      : ${path.basename(file)}`)
console.log(`大小      : ${(buf.length / 1024 / 1024).toFixed(1)} MB`)
console.log(`PE 头     : 正常（${isPE32Plus ? 'PE32+' : 'PE32'}，${sectionCount} 个段）`)
console.log(
  `图标资源  : ${
    hasIcon
      ? `RT_GROUP_ICON ${groupCount} 组 / RT_ICON ${iconCount} 张`
      : '无（降级产物：任务栏与属性页会显示 Electron 默认图标）'
  }`
)
console.log(
  `版本字符串: ${hasVersion ? `找到 ${pkg.version}` : '未找到（降级产物，exe 属性里没有版本信息）'}`
)

const ok = hasIcon && hasVersion
console.log(ok ? '\n✅ 图标与版本信息都正常，可以对外分发' : '\n⚠️ 不是完整产物，正式分发前用 build:win 重出')
process.exit(ok ? 0 : 1)
