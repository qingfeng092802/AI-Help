/**
 * 零依赖最小 Byte-mode QR Code（Version 1–6，ECC Level L）SVG 生成器。
 * 足以覆盖局域网副屏 URL（如 http://192.168.100.100:65535/#t=<32hex>，≤65 字节）。
 */

interface VersionSpec {
  version: number
  size: number
  dataCodewordsPerBlock: number
  ecCodewordsPerBlock: number
  blocks: number
  alignCenters: number[]
}

const SPECS: VersionSpec[] = [
  { version: 1, size: 21, dataCodewordsPerBlock: 19, ecCodewordsPerBlock: 7, blocks: 1, alignCenters: [] },
  { version: 2, size: 25, dataCodewordsPerBlock: 34, ecCodewordsPerBlock: 10, blocks: 1, alignCenters: [6, 18] },
  { version: 3, size: 29, dataCodewordsPerBlock: 55, ecCodewordsPerBlock: 15, blocks: 1, alignCenters: [6, 22] },
  { version: 4, size: 33, dataCodewordsPerBlock: 80, ecCodewordsPerBlock: 20, blocks: 1, alignCenters: [6, 26] },
  { version: 5, size: 37, dataCodewordsPerBlock: 108, ecCodewordsPerBlock: 26, blocks: 1, alignCenters: [6, 30] },
  { version: 6, size: 41, dataCodewordsPerBlock: 68, ecCodewordsPerBlock: 18, blocks: 2, alignCenters: [6, 34] }
]

const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255]
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0
  return GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1])
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1)
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j]
      next[j + 1] ^= gfMul(poly[j], GF_EXP[i])
    }
    poly = next
  }
  return poly
}

function rsComputeEc(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen)
  const rem = new Uint8Array(ecLen)
  for (const byte of data) {
    const factor = byte ^ rem[0]
    rem.copyWithin(0, 1)
    rem[ecLen - 1] = 0
    if (factor !== 0) {
      for (let i = 0; i < ecLen; i += 1) {
        rem[i] ^= gfMul(gen[i + 1], factor)
      }
    }
  }
  return rem
}

function encodeCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const totalData = spec.dataCodewordsPerBlock * spec.blocks
  const bits: number[] = []
  const pushBits = (val: number, len: number): void => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1)
  }

  pushBits(0b0100, 4) // Byte mode
  pushBits(bytes.length, 8) // V1–V9 length indicator
  for (const b of bytes) pushBits(b, 8)
  const maxBits = totalData * 8
  const terminator = Math.min(4, maxBits - bits.length)
  pushBits(0, terminator)
  while (bits.length % 8 !== 0) bits.push(0)

  const data = new Uint8Array(totalData)
  for (let i = 0; i < bits.length / 8; i += 1) {
    let byte = 0
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | bits[i * 8 + j]
    data[i] = byte
  }
  let padIdx = bits.length / 8
  const pads = [0xec, 0x11]
  while (padIdx < totalData) {
    data[padIdx] = pads[(padIdx - bits.length / 8) % 2]
    padIdx += 1
  }

  const dataBlocks: Uint8Array[] = []
  const ecBlocks: Uint8Array[] = []
  for (let b = 0; b < spec.blocks; b += 1) {
    const start = b * spec.dataCodewordsPerBlock
    const slice = data.subarray(start, start + spec.dataCodewordsPerBlock)
    dataBlocks.push(slice)
    ecBlocks.push(rsComputeEc(slice, spec.ecCodewordsPerBlock))
  }

  const result = new Uint8Array(totalData + spec.blocks * spec.ecCodewordsPerBlock)
  let out = 0
  for (let i = 0; i < spec.dataCodewordsPerBlock; i += 1) {
    for (let b = 0; b < spec.blocks; b += 1) result[out++] = dataBlocks[b][i]
  }
  for (let i = 0; i < spec.ecCodewordsPerBlock; i += 1) {
    for (let b = 0; b < spec.blocks; b += 1) result[out++] = ecBlocks[b][i]
  }
  return result
}

function formatBits(mask: number): number {
  // ECC Level L = 01
  const data = (0b01 << 3) | mask
  let rem = data << 10
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10)
  }
  return ((data << 10) | rem) ^ 0x5412
}

function buildMatrix(codewords: Uint8Array, spec: VersionSpec): { matrix: number[][]; mask: number } {
  const n = spec.size
  const base = Array.from({ length: n }, () => new Array<number>(n).fill(-1))
  const isFunc = Array.from({ length: n }, () => new Array<boolean>(n).fill(false))

  const setFunc = (r: number, c: number, dark: boolean): void => {
    if (r < 0 || r >= n || c < 0 || c >= n) return
    base[r][c] = dark ? 1 : 0
    isFunc[r][c] = true
  }

  const placeFinder = (top: number, left: number): void => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = top + dr
        const c = left + dc
        if (r < 0 || r >= n || c < 0 || c >= n) continue
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6
        const dark =
          inOuter &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4))
        setFunc(r, c, dark)
      }
    }
  }

  placeFinder(0, 0)
  placeFinder(0, n - 7)
  placeFinder(n - 7, 0)

  for (let i = 8; i < n - 8; i += 1) {
    setFunc(6, i, i % 2 === 0)
    setFunc(i, 6, i % 2 === 0)
  }

  for (const ar of spec.alignCenters) {
    for (const ac of spec.alignCenters) {
      if ((ar === 6 && ac === 6) || (ar === 6 && ac === n - 7) || (ar === n - 7 && ac === 6)) continue
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1
          setFunc(ar + dr, ac + dc, dark)
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i += 1) {
    if (!isFunc[8][i]) setFunc(8, i, false)
    if (!isFunc[i][8]) setFunc(i, 8, false)
  }
  for (let i = 0; i < 8; i += 1) {
    setFunc(8, n - 1 - i, false)
  }
  for (let i = 0; i < 7; i += 1) {
    setFunc(n - 1 - i, 8, false)
  }
  setFunc(n - 8, 8, true)

  const totalBits = codewords.length * 8
  let bitIdx = 0
  let upward = true
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let step = 0; step < n; step += 1) {
      const r = upward ? n - 1 - step : step
      for (let k = 0; k < 2; k += 1) {
        const c = right - k
        if (isFunc[r][c]) continue
        let dark = false
        if (bitIdx < totalBits) {
          dark = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1
        }
        base[r][c] = dark ? 1 : 0
        bitIdx += 1
      }
    }
    upward = !upward
  }

  const maskFn = (mask: number, r: number, c: number): boolean => {
    switch (mask) {
      case 0: return (r + c) % 2 === 0
      case 1: return r % 2 === 0
      case 2: return c % 3 === 0
      case 3: return (r + c) % 3 === 0
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0
      default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
    }
  }

  const applyFormat = (m: number[][], mask: number): void => {
    const bits = formatBits(mask)
    for (let i = 0; i <= 5; i += 1) m[8][i] = (bits >>> i) & 1
    m[8][7] = (bits >>> 6) & 1
    m[8][8] = (bits >>> 7) & 1
    m[7][8] = (bits >>> 8) & 1
    for (let i = 9; i < 15; i += 1) m[14 - i][8] = (bits >>> i) & 1
    for (let i = 0; i < 8; i += 1) m[8][n - 1 - i] = (bits >>> i) & 1
    for (let i = 8; i < 15; i += 1) m[n - 15 + i][8] = (bits >>> i) & 1
  }

  const penalty = (m: number[][]): number => {
    let score = 0
    for (let r = 0; r < n; r += 1) {
      let run = 1
      for (let c = 1; c < n; c += 1) {
        if (m[r][c] === m[r][c - 1]) run += 1
        else {
          if (run >= 5) score += run - 2
          run = 1
        }
      }
      if (run >= 5) score += run - 2
    }
    for (let c = 0; c < n; c += 1) {
      let run = 1
      for (let r = 1; r < n; r += 1) {
        if (m[r][c] === m[r - 1][c]) run += 1
        else {
          if (run >= 5) score += run - 2
          run = 1
        }
      }
      if (run >= 5) score += run - 2
    }
    return score
  }

  let bestMatrix = base
  let bestMask = 0
  let bestPenalty = Infinity
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = base.map((row, r) =>
      row.map((val, c) => (isFunc[r][c] ? val : val ^ (maskFn(mask, r, c) ? 1 : 0)))
    )
    applyFormat(candidate, mask)
    const score = penalty(candidate)
    if (score < bestPenalty) {
      bestPenalty = score
      bestMatrix = candidate
      bestMask = mask
    }
  }
  return { matrix: bestMatrix, mask: bestMask }
}

/** 编码字符串为离线内联二维码 SVG；超出 Version 6-L（134 字节）时返回 null。 */
export function encodeQrSvg(text: string, margin = 2): string | null {
  const bytes = new TextEncoder().encode(text)
  const spec = SPECS.find((item) => bytes.length <= item.dataCodewordsPerBlock * item.blocks - 2)
  if (!spec) return null

  const codewords = encodeCodewords(bytes, spec)
  const { matrix } = buildMatrix(codewords, spec)
  const total = spec.size + margin * 2
  let paths = ''
  for (let r = 0; r < spec.size; r += 1) {
    for (let c = 0; c < spec.size; c += 1) {
      if (matrix[r][c] === 1) {
        paths += `M${c + margin},${r + margin}h1v1h-1z`
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="180" height="180" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#ffffff"/><path d="${paths}" fill="#111111"/></svg>`
}
