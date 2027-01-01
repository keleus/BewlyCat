import { normalizeMomentLikeAnimationUrl } from './momentLikeAnimationUrl'
import type { SvgaFrame, SvgaRgbaColor, SvgaShape, SvgaSprite } from './svgaParser'
import {
  parseSvgaBuffer,
  readStreamWithLimit,
  SVGA_MAX_COMPRESSED_BYTES,
  SVGA_MAX_IMAGE_DIM,
  SVGA_MAX_TOTAL_DECODED_PIXELS,
} from './svgaParser'

const SVGA_FETCH_TIMEOUT_MS = 5000
const MAX_CACHE_ENTRIES = 8

type DecodedImage = ImageBitmap | HTMLImageElement

export interface LoadedSvgaAsset {
  url: string
  viewBoxWidth: number
  viewBoxHeight: number
  fps: number
  frames: number
  sprites: SvgaSprite[]
  images: Map<string, DecodedImage>
  /** 仅由内部缓存管理引用计数，释放不再使用的位图资源 */
  release: () => void
}

interface CacheEntry {
  url: string
  viewBoxWidth: number
  viewBoxHeight: number
  fps: number
  frames: number
  sprites: SvgaSprite[]
  images: Map<string, DecodedImage>
  refCount: number
  evicted: boolean
}

interface InFlightLoad {
  promise: Promise<CacheEntry>
  controller: AbortController
  waiters: number
}

const assetCache = new Map<string, CacheEntry>()
const inFlightLoads = new Map<string, InFlightLoad>()

function closeDecodedImage(image: DecodedImage) {
  if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) {
    try {
      image.close()
    } catch {
      // ignore
    }
  }
}

function getDecodedImageSize(image: DecodedImage) {
  if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) {
    return { width: image.width, height: image.height }
  }
  const el = image as HTMLImageElement
  return { width: el.naturalWidth || el.width, height: el.naturalHeight || el.height }
}

async function decodeImageBytes(bytes: Uint8Array): Promise<DecodedImage> {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const blob = new Blob([copy])
  if (typeof createImageBitmap === 'function') return createImageBitmap(blob)

  return new Promise<HTMLImageElement>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob)
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => {
      URL.revokeObjectURL(objectUrl)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error('Failed to decode SVGA image'))
    }
    image.src = objectUrl
  })
}

/**
 * 将位图解码纳入超时/取消信号：超时或取消立即 reject，迟到完成的位图立刻 close，避免挂起与泄漏。
 */
function decodeImageBytesWithSignal(bytes: Uint8Array, signal: AbortSignal): Promise<DecodedImage> {
  if (signal.aborted) return Promise.reject(new Error('SVGA decode aborted'))

  return new Promise<DecodedImage>((resolve, reject) => {
    let settled = false
    const onAbort = () => {
      if (settled) return
      settled = true
      reject(new Error('SVGA decode aborted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })

    decodeImageBytes(bytes).then(
      (decoded) => {
        signal.removeEventListener('abort', onAbort)
        if (settled || signal.aborted) {
          closeDecodedImage(decoded)
          return
        }
        settled = true
        resolve(decoded)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        if (settled) return
        settled = true
        reject(error)
      },
    )
  })
}

function disposeDecodedImages(images: Map<string, DecodedImage>) {
  for (const image of images.values()) closeDecodedImage(image)
  images.clear()
}

/**
 * 按单图尺寸与累计解码像素预算分批解码；任何失败、超限或超时都会立即结算并关闭全部已解码位图。
 */
async function decodeImagesWithBudget(
  rawImages: Map<string, Uint8Array>,
  signal: AbortSignal,
): Promise<Map<string, DecodedImage>> {
  const decodedImages = new Map<string, DecodedImage>()
  const entries = Array.from(rawImages.entries())
  let totalPixels = 0
  let cursor = 0
  let failure: unknown = null

  const worker = async () => {
    while (cursor < entries.length && !failure && !signal.aborted) {
      const [key, bytes] = entries[cursor++]
      let decoded: DecodedImage | null = null
      try {
        decoded = await decodeImageBytesWithSignal(bytes, signal)
        if (failure || signal.aborted) {
          closeDecodedImage(decoded)
          return
        }
        const { width, height } = getDecodedImageSize(decoded)
        if (
          !(width > 0) ||
          !(height > 0) ||
          width > SVGA_MAX_IMAGE_DIM ||
          height > SVGA_MAX_IMAGE_DIM
        ) {
          closeDecodedImage(decoded)
          failure = new Error('SVGA image dimension limit exceeded')
          return
        }
        totalPixels += width * height
        if (totalPixels > SVGA_MAX_TOTAL_DECODED_PIXELS) {
          closeDecodedImage(decoded)
          failure = new Error('SVGA decoded pixel budget exceeded')
          return
        }
        decodedImages.set(key, decoded)
      } catch (error) {
        if (decoded) closeDecodedImage(decoded)
        if (!failure) failure = error
        return
      }
    }
  }

  const concurrency = Math.min(4, Math.max(1, entries.length))
  await Promise.all(Array.from({ length: concurrency }, () => worker()))

  if (failure || signal.aborted) {
    disposeDecodedImages(decodedImages)
    throw failure ?? new Error('SVGA decode aborted')
  }

  return decodedImages
}

function maybeDisposeEntry(entry: CacheEntry) {
  if (entry.evicted && entry.refCount <= 0) disposeDecodedImages(entry.images)
}

function touchCacheEntry(url: string, entry: CacheEntry) {
  assetCache.delete(url)
  assetCache.set(url, entry)
  while (assetCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = assetCache.keys().next().value
    if (!oldestKey) break
    const oldest = assetCache.get(oldestKey)
    assetCache.delete(oldestKey)
    if (oldest) {
      oldest.evicted = true
      maybeDisposeEntry(oldest)
    }
  }
}

function wrapAssetHandle(entry: CacheEntry): LoadedSvgaAsset {
  entry.refCount += 1
  let released = false
  return {
    url: entry.url,
    viewBoxWidth: entry.viewBoxWidth,
    viewBoxHeight: entry.viewBoxHeight,
    fps: entry.fps,
    frames: entry.frames,
    sprites: entry.sprites,
    images: entry.images,
    release() {
      if (released) return
      released = true
      entry.refCount = Math.max(0, entry.refCount - 1)
      maybeDisposeEntry(entry)
    },
  }
}

async function fetchAndDecodeSvga(
  normalizedUrl: string,
  controller: AbortController,
  fetcher: typeof fetch = fetch,
  timeoutMs = SVGA_FETCH_TIMEOUT_MS,
): Promise<CacheEntry> {
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    // 禁止跟随跳转，避免可信图片 CDN 入口重定向到非可信地址。
    const response = await fetcher(normalizedUrl, {
      credentials: 'omit',
      cache: 'force-cache',
      redirect: 'error',
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`SVGA HTTP ${response.status}`)
    if (response.url && !normalizeMomentLikeAnimationUrl(response.url)) {
      throw new Error('Untrusted SVGA final response URL')
    }

    const contentLength = Number(response.headers?.get?.('content-length') || 0)
    if (contentLength > SVGA_MAX_COMPRESSED_BYTES) throw new Error('SVGA resource too large')

    const rawBytes = response.body
      ? await readStreamWithLimit(
          response.body,
          SVGA_MAX_COMPRESSED_BYTES,
          'SVGA compressed',
          controller.signal,
        )
      : new Uint8Array(await response.arrayBuffer())

    const movie = await parseSvgaBuffer(rawBytes, controller.signal)
    const decodedImages = await decodeImagesWithBudget(movie.images, controller.signal)

    if (controller.signal.aborted) {
      disposeDecodedImages(decodedImages)
      throw new Error('SVGA load aborted')
    }

    const entry: CacheEntry = {
      url: normalizedUrl,
      viewBoxWidth: movie.viewBoxWidth,
      viewBoxHeight: movie.viewBoxHeight,
      fps: movie.fps,
      frames: movie.frames,
      sprites: movie.sprites,
      images: decodedImages,
      refCount: 0,
      evicted: false,
    }
    touchCacheEntry(normalizedUrl, entry)
    return entry
  } finally {
    clearTimeout(timer)
  }
}

export async function loadSvgaAsset(
  rawUrl: string,
  options: { fetcher?: typeof fetch; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<LoadedSvgaAsset> {
  if (options.signal?.aborted) throw new Error('SVGA load aborted')

  const normalizedUrl = normalizeMomentLikeAnimationUrl(rawUrl)
  if (!normalizedUrl) throw new Error('Untrusted SVGA URL')

  const cached = assetCache.get(normalizedUrl)
  if (cached && !cached.evicted) {
    touchCacheEntry(normalizedUrl, cached)
    return wrapAssetHandle(cached)
  }

  let pending = inFlightLoads.get(normalizedUrl)
  if (!pending) {
    const controller = new AbortController()
    const promise = fetchAndDecodeSvga(
      normalizedUrl,
      controller,
      options.fetcher,
      options.timeoutMs,
    )
    pending = { promise, controller, waiters: 0 }
    inFlightLoads.set(normalizedUrl, pending)
    const cleanupPending = () => {
      if (inFlightLoads.get(normalizedUrl) === pending) inFlightLoads.delete(normalizedUrl)
    }
    promise.then(cleanupPending, cleanupPending)
  }

  pending.waiters += 1
  const currentPending = pending
  let callerAborted = false

  const decrementWaiters = () => {
    currentPending.waiters = Math.max(0, currentPending.waiters - 1)
    if (currentPending.waiters === 0) currentPending.controller.abort()
  }

  const entry = await new Promise<CacheEntry>((resolve, reject) => {
    const onAbort = () => {
      callerAborted = true
      decrementWaiters()
      reject(new Error('SVGA load aborted'))
    }
    if (options.signal) {
      if (options.signal.aborted) {
        onAbort()
        return
      }
      options.signal.addEventListener('abort', onAbort, { once: true })
    }
    currentPending.promise.then(
      (res) => {
        options.signal?.removeEventListener('abort', onAbort)
        if (!callerAborted) {
          currentPending.waiters = Math.max(0, currentPending.waiters - 1)
          resolve(res)
        }
      },
      (err) => {
        options.signal?.removeEventListener('abort', onAbort)
        if (!callerAborted) {
          currentPending.waiters = Math.max(0, currentPending.waiters - 1)
          reject(err)
        }
      },
    )
  })
  return wrapAssetHandle(entry)
}

export function clearSvgaCache() {
  for (const pending of inFlightLoads.values()) pending.controller.abort()
  inFlightLoads.clear()
  for (const entry of assetCache.values()) {
    entry.evicted = true
    maybeDisposeEntry(entry)
  }
  assetCache.clear()
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pagehide', () => clearSvgaCache())
}

function toCssRgba(color: SvgaRgbaColor): string {
  const r = Math.round(Math.max(0, Math.min(1, color.r)) * 255)
  const g = Math.round(Math.max(0, Math.min(1, color.g)) * 255)
  const b = Math.round(Math.max(0, Math.min(1, color.b)) * 255)
  const a = Math.max(0, Math.min(1, color.a))
  return `rgba(${r}, ${g}, ${b}, ${a})`
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  cornerRadius: number,
) {
  const r = Math.max(0, Math.min(cornerRadius, width / 2, height / 2))
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + width - r, y)
  ctx.quadraticCurveTo(x + width, y, x + width, y + r)
  ctx.lineTo(x + width, y + height - r)
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height)
  ctx.lineTo(x + r, y + height)
  ctx.quadraticCurveTo(x, y + height, x, y + height - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

function drawShapes(ctx: CanvasRenderingContext2D, shapes: SvgaShape[]) {
  for (const shape of shapes) {
    ctx.save()
    if (shape.transform) {
      const t = shape.transform
      ctx.transform(t.a, t.b, t.c, t.d, t.tx, t.ty)
    }

    const styles = shape.styles
    if (styles?.fill) ctx.fillStyle = toCssRgba(styles.fill)
    if (styles?.stroke) ctx.strokeStyle = toCssRgba(styles.stroke)
    if (styles?.strokeWidth !== undefined) ctx.lineWidth = styles.strokeWidth
    if (styles?.lineCap) ctx.lineCap = styles.lineCap
    if (styles?.lineJoin) ctx.lineJoin = styles.lineJoin
    if (styles?.miterLimit !== undefined) ctx.miterLimit = styles.miterLimit
    if (styles?.lineDash) ctx.setLineDash(styles.lineDash)

    if (shape.type === 0 && shape.pathD && typeof Path2D !== 'undefined') {
      const path = new Path2D(shape.pathD)
      if (styles?.fill) ctx.fill(path)
      if (styles?.stroke) ctx.stroke(path)
    } else if (shape.type === 1 && shape.rect) {
      const { x, y, width, height, cornerRadius } = shape.rect
      drawRoundedRectPath(ctx, x, y, width, height, cornerRadius)
      if (styles?.fill) ctx.fill()
      if (styles?.stroke) ctx.stroke()
    } else if (shape.type === 2 && shape.ellipse) {
      const { x, y, radiusX, radiusY } = shape.ellipse
      ctx.beginPath()
      ctx.ellipse(x, y, Math.max(0, radiusX), Math.max(0, radiusY), 0, 0, Math.PI * 2)
      if (styles?.fill) ctx.fill()
      if (styles?.stroke) ctx.stroke()
    }
    ctx.restore()
  }
}

function drawSpriteFrame(
  ctx: CanvasRenderingContext2D,
  asset: LoadedSvgaAsset,
  sprite: SvgaSprite,
  frame: SvgaFrame,
) {
  ctx.save()
  ctx.globalAlpha = Math.max(0, Math.min(1, frame.alpha))
  const t = frame.transform
  ctx.transform(t.a, t.b, t.c, t.d, t.tx, t.ty)

  if (frame.clipPath && typeof Path2D !== 'undefined') {
    try {
      ctx.clip(new Path2D(frame.clipPath))
    } catch {
      // 忽略异常路径
    }
  }

  const image = sprite.imageKey ? asset.images.get(sprite.imageKey) : undefined
  if (image) {
    const width = frame.layout.width || image.width
    const height = frame.layout.height || image.height
    if (width > 0 && height > 0) ctx.drawImage(image, frame.layout.x, frame.layout.y, width, height)
  }

  if (frame.shapes?.length) drawShapes(ctx, frame.shapes)
  ctx.restore()
}

export function renderSvgaFrame(
  ctx: CanvasRenderingContext2D,
  asset: LoadedSvgaAsset,
  frameIndex: number,
  pixelWidth: number,
  pixelHeight: number,
) {
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, pixelWidth, pixelHeight)

  const scaleX = pixelWidth / asset.viewBoxWidth
  const scaleY = pixelHeight / asset.viewBoxHeight
  const scale = Math.min(scaleX, scaleY)
  const offsetX = (pixelWidth - asset.viewBoxWidth * scale) / 2
  const offsetY = (pixelHeight - asset.viewBoxHeight * scale) / 2

  const matteSprites = new Map<string, SvgaSprite>()
  for (const sprite of asset.sprites) {
    if (sprite.imageKey.endsWith('.matte')) matteSprites.set(sprite.imageKey, sprite)
  }

  let matteCanvas: HTMLCanvasElement | null = null
  let matteCtx: CanvasRenderingContext2D | null = null

  ctx.save()
  ctx.setTransform(scale, 0, 0, scale, offsetX, offsetY)

  for (const sprite of asset.sprites) {
    if (sprite.imageKey.endsWith('.matte')) continue
    const frame = sprite.frames[frameIndex]
    if (!frame || frame.alpha <= 0) continue

    const matteSprite = sprite.matteKey ? matteSprites.get(sprite.matteKey) : undefined
    if (matteSprite) {
      const matteFrame = matteSprite.frames[frameIndex]
      if (!matteFrame || matteFrame.alpha <= 0) continue
      if (!matteCanvas) {
        matteCanvas = document.createElement('canvas')
        matteCanvas.width = pixelWidth
        matteCanvas.height = pixelHeight
        matteCtx = matteCanvas.getContext('2d')
      }
      if (matteCtx) {
        matteCtx.setTransform(1, 0, 0, 1, 0, 0)
        matteCtx.clearRect(0, 0, pixelWidth, pixelHeight)
        matteCtx.setTransform(scale, 0, 0, scale, offsetX, offsetY)
        matteCtx.globalCompositeOperation = 'source-over'
        drawSpriteFrame(matteCtx, asset, sprite, frame)
        matteCtx.globalCompositeOperation = 'destination-in'
        drawSpriteFrame(matteCtx, asset, matteSprite, matteFrame)
        matteCtx.globalCompositeOperation = 'source-over'
        ctx.save()
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.drawImage(matteCanvas, 0, 0)
        ctx.restore()
        continue
      }
    }

    drawSpriteFrame(ctx, asset, sprite, frame)
  }

  ctx.restore()
}

export interface SvgaPlaybackHandle {
  cancel: () => void
  finished: Promise<boolean>
}

export function playSvgaOnce(
  canvas: HTMLCanvasElement,
  asset: LoadedSvgaAsset,
  options: {
    displaySize?: number
    beforeFrame?: (frameIndex: number) => boolean | void
  } = {},
): SvgaPlaybackHandle {
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    return {
      cancel: () => {},
      finished: Promise.resolve(false),
    }
  }

  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
  const displaySize = Math.max(32, options.displaySize ?? 72)
  const pixelWidth = Math.round(displaySize * dpr)
  const pixelHeight = Math.round(displaySize * dpr)
  canvas.width = pixelWidth
  canvas.height = pixelHeight

  let rafId = 0
  let cancelled = false
  let resolved = false
  let startTime: number | null = null
  let lastFrame = -1
  let resolveFinished!: (completed: boolean) => void

  const finished = new Promise<boolean>((resolve) => {
    resolveFinished = resolve
  })

  const finish = (completed: boolean) => {
    if (resolved) return
    resolved = true
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, pixelWidth, pixelHeight)
    } catch {
      // ignore
    }
    resolveFinished(completed)
  }

  const step = (now: number) => {
    if (cancelled) {
      finish(false)
      return
    }
    try {
      if (startTime === null) startTime = now

      const elapsedMs = Math.max(0, now - startTime)
      const frameIndex = Math.floor((elapsedMs * asset.fps) / 1000)
      if (frameIndex >= asset.frames) {
        finish(true)
        return
      }

      if (options.beforeFrame && options.beforeFrame(frameIndex) === false) {
        cancelled = true
        finish(false)
        return
      }

      if (frameIndex !== lastFrame) {
        lastFrame = frameIndex
        renderSvgaFrame(ctx, asset, frameIndex, pixelWidth, pixelHeight)
      }

      rafId = requestAnimationFrame(step)
    } catch {
      cancelled = true
      finish(false)
    }
  }

  rafId = requestAnimationFrame(step)

  return {
    cancel() {
      cancelled = true
      finish(false)
    },
    finished,
  }
}

export { parseSvgaBuffer }
