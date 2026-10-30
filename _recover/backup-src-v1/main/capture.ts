import { desktopCapturer, nativeImage, screen } from 'electron'

/**
 * 截图 —— 替代原版的 ScreenCaptureKit。
 * Windows 上走 Electron 的 `desktopCapturer`。
 */

export interface CapturedImage {
  /** data:image/png;base64,... */
  dataUrl: string
  width: number
  height: number
}

export interface CaptureRegion {
  x: number
  y: number
  width: number
  height: number
}

/**
 * 抓取主显示器画面。
 * thumbnailSize 需要乘上缩放系数，否则在 125% / 150% DPI 的屏幕上会拿到模糊的图。
 */
async function grabPrimaryDisplay(): Promise<{
  image: Electron.NativeImage
  scaleFactor: number
}> {
  const display = screen.getPrimaryDisplay()
  const { width, height } = display.size
  const scaleFactor = display.scaleFactor || 1

  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: Math.round(width * scaleFactor),
      height: Math.round(height * scaleFactor)
    }
  })

  if (sources.length === 0) throw new Error('未找到可截取的显示器')

  // 优先匹配当前主显示器
  const source =
    sources.find((item) => item.display_id === String(display.id)) ?? sources[0]

  const image = source.thumbnail
  if (image.isEmpty()) throw new Error('截取到的画面为空')
  return { image, scaleFactor }
}

function toCapturedImage(image: Electron.NativeImage): CapturedImage {
  const size = image.getSize()
  return { dataUrl: image.toDataURL(), width: size.width, height: size.height }
}

/** 全屏截图 */
export async function captureFullScreen(): Promise<CapturedImage> {
  const { image } = await grabPrimaryDisplay()
  return toCapturedImage(image)
}

/** 按逻辑坐标区域截图（坐标以 CSS 像素为单位，内部自动换算物理像素） */
export async function captureRegion(region: CaptureRegion): Promise<CapturedImage> {
  const { image, scaleFactor } = await grabPrimaryDisplay()
  const size = image.getSize()

  const rect = {
    x: Math.max(0, Math.round(region.x * scaleFactor)),
    y: Math.max(0, Math.round(region.y * scaleFactor)),
    width: Math.round(region.width * scaleFactor),
    height: Math.round(region.height * scaleFactor)
  }

  rect.width = Math.min(rect.width, size.width - rect.x)
  rect.height = Math.min(rect.height, size.height - rect.y)

  if (rect.width <= 0 || rect.height <= 0) {
    throw new Error('截图区域无效')
  }

  return toCapturedImage(image.crop(rect))
}

/**
 * 把截图缩放后再送给模型。
 * 全屏截图动辄 2-4MB base64，直接发既慢又贵；等比缩到长边 1568px 足够看清代码。
 */
export function downscaleForModel(captured: CapturedImage, maxEdge = 1568): CapturedImage {
  const image = nativeImage.createFromDataURL(captured.dataUrl)
  const size = image.getSize()
  const longest = Math.max(size.width, size.height)
  if (longest <= maxEdge) return captured

  const ratio = maxEdge / longest
  const resized = image.resize({
    width: Math.round(size.width * ratio),
    height: Math.round(size.height * ratio),
    quality: 'good'
  })
  return toCapturedImage(resized)
}

/** 拆出 base64 与 mime，供各服务商的图片入参使用 */
export function splitDataUrl(dataUrl: string): { base64: string; mimeType: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,(.*)$/)
  if (!match) throw new Error('图片数据格式错误')
  return { mimeType: match[1], base64: match[2] }
}

