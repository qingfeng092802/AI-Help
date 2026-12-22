export const MAX_SCREENSHOT_QUEUE = 4
export const MAX_SCREENSHOT_TOTAL_BYTES = 10 * 1024 * 1024

export interface NormalizedScreenshotPayload {
  images: string[]
  totalBytes: number
}

/**
 * 归一化并校验截图问答载荷（向后兼容旧单图 imageDataUrl 与新多图 images[]）。
 */
export function normalizeScreenshotPayload(input: {
  imageDataUrl?: string
  images?: string[]
}): NormalizedScreenshotPayload {
  const rawList = Array.isArray(input.images) && input.images.length > 0
    ? input.images
    : input.imageDataUrl
      ? [input.imageDataUrl]
      : []

  const images = rawList
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())

  if (images.length === 0) {
    throw new Error('没有收到截图内容，请重新截图')
  }
  if (images.length > MAX_SCREENSHOT_QUEUE) {
    throw new Error(`单次最多提交 ${MAX_SCREENSHOT_QUEUE} 张截图，请清空后重试`)
  }

  let totalBytes = 0
  for (const dataUrl of images) {
    if (!dataUrl.startsWith('data:image/')) {
      throw new Error('截图格式无效（必须是 image data URL）')
    }
    const comma = dataUrl.indexOf(',')
    const base64Len = comma >= 0 ? dataUrl.length - comma - 1 : dataUrl.length
    totalBytes += Math.floor((base64Len * 3) / 4)
  }

  if (totalBytes > MAX_SCREENSHOT_TOTAL_BYTES) {
    const mb = (totalBytes / 1024 / 1024).toFixed(1)
    throw new Error(
      `截图总体积过大（约 ${mb}MB），上限 ${MAX_SCREENSHOT_TOTAL_BYTES / 1024 / 1024}MB`
    )
  }

  return { images, totalBytes }
}
