import { normalizeMomentLikeAnimationUrl } from './momentLikeAnimationUrl'

const SVGA_FETCH_TIMEOUT_MS = 5000
const MAX_COMPRESSED_BYTES = 2 * 1024 * 1024
const MAX_INFLATED_BYTES = 8 * 1024 * 1024
const MAX_IMAGES = 128
const MAX_SPRITES = 128
const MAX_FRAMES = 600
const MAX_VIEWBOX_DIM = 2048
const MAX_IMAGE_DIM = 1024
const MAX_TOTAL_DECODED_PIXELS = 4_000_000
const MAX_CACHE_ENTRIES = 8

interface SvgaTransform {
  a: number
  b: number
  c: number
  d: number
  tx: number
  ty: number
}

interface SvgaLayout {
  x: number
  y: number
  width: number
  height: number
}

interface SvgaRgbaColor {
  r: number
  g: number
  b: number
  a: number
}

interface SvgaShapeStyle {
  fill?: SvgaRgbaColor
  stroke?: SvgaRgbaColor
  strokeWidth?: number
  lineCap?: CanvasLineCap
  lineJoin?: CanvasLineJoin
  miterLimit?: number
  lineDash?: number[]
}

interface SvgaShape {
  type: 0 | 1 | 2 | 3
  pathD?: string
  rect?: { x: number; y: number; width: number; height: number; cornerRadius: number }
  ellipse?: { x: number; y: number; radiusX: number; radiusY: number }
  styles?: SvgaShapeStyle
  transform?: SvgaTransform
}

interface SvgaFrame {
  alpha: number
  layout: SvgaLayout
  transform: SvgaTransform
  clipPath?: string
  shapes?: SvgaShape[]
}

interface SvgaSprite {
  imageKey: string
  matteKey?: string
  frames: SvgaFrame[]
}

export interface SvgaMovieData {
  version: string
  viewBoxWidth: number
  viewBoxHeight: number
  fps: number
  frames: number
  images: Map<string, Uint8Array>
  sprites: SvgaSprite[]
}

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

const IDENTITY_TRANSFORM: SvgaTransform = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }
const ZERO_LAYOUT: SvgaLayout = { x: 0, y: 0, width: 0, height: 0 }
const textDecoder = new TextDecoder()

const assetCache = new Map<string, CacheEntry>()
const inFlightLoads = new Map<string, InFlightLoad>()

class ProtoReader {
  private pos = 0
  private readonly view: DataView

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }

  get eof() {
    return this.pos >= this.bytes.length
  }

  readVarint(): number {
    let result = 0
    let multiplier = 1
    let count = 0
    while (this.pos < this.bytes.length) {
      const byte = this.bytes[this.pos++]
      result += (byte & 0x7f) * multiplier
      if ((byte & 0x80) === 0) return result
      multiplier *= 128
      count += 1
      if (count > 10) throw new Error('Invalid SVGA varint')
    }
    throw new Error('Unexpected EOF in SVGA varint')
  }

  readFloat(): number {
    if (this.pos + 4 > this.bytes.length) throw new Error('Unexpected EOF in SVGA float')
    const value = this.view.getFloat32(this.pos, true)
    this.pos += 4
    return Number.isFinite(value) ? value : 0
  }

  readBytes(): Uint8Array {
    const length = this.readVarint()
    if (length < 0 || this.pos + length > this.bytes.length)
      throw new Error('Invalid SVGA length-delimited field')
    const slice = this.bytes.subarray(this.pos, this.pos + length)
    this.pos += length
    return slice
  }

  readString(): string {
    return textDecoder.decode(this.readBytes())
  }

  skip(wireType: number) {
    if (wireType === 0) {
      this.readVarint()
      return
    }
    if (wireType === 1) {
      if (this.pos + 8 > this.bytes.length) throw new Error('Unexpected EOF skipping 64-bit field')
      this.pos += 8
      return
    }
    if (wireType === 2) {
      this.readBytes()
      return
    }
    if (wireType === 5) {
      if (this.pos + 4 > this.bytes.length) throw new Error('Unexpected EOF skipping 32-bit field')
      this.pos += 4
      return
    }
    throw new Error(`Unsupported SVGA wire type: ${wireType}`)
  }
}

function parseLayout(bytes: Uint8Array): SvgaLayout {
  const layout: SvgaLayout = { x: 0, y: 0, width: 0, height: 0 }
  const reader = new ProtoReader(bytes)
  while (!reader.eof) {
    const tag = reader.readVarint()
    const field = tag >>> 3
    const wire = tag & 7
    if (wire === 5) {
      const value = reader.readFloat()
      if (field === 1) layout.x = value
      else if (field === 2) layout.y = value
      else if (field === 3) layout.width = value
      else if (field === 4) layout.height = value
    } else {
      reader.skip(wire)
    }
  }
  return layout
}

function parseTransform(bytes: Uint8Array): SvgaTransform {
  if (bytes.length === 0) return { ...IDENTITY_TRANSFORM }
  // Proto3 省略值为 0 的浮点字段（例如 90 度旋转时 a=0, d=0），非空消息按 0 初始化再填入字段。
  const transform: SvgaTransform = { a: 0, b: 0, c: 0, d: 0, tx: 0, ty: 0 }
  const reader = new ProtoReader(bytes)
  while (!reader.eof) {
    const tag = reader.readVarint()
    const field = tag >>> 3
    const wire = tag & 7
    if (wire === 5) {
      const value = reader.readFloat()
      if (field === 1) transform.a = value
      else if (field === 2) transform.b = value
      else if (field === 3) transform.c = value
      else if (field === 4) transform.d = value
      else if (field === 5) transform.tx = value
      else if (field === 6) transform.ty = value
    } else {
      reader.skip(wire)
    }
  }
  return transform
}

function parseRgbaColor(bytes: Uint8Array): SvgaRgbaColor {
  const color: SvgaRgbaColor = { r: 0, g: 0, b: 0, a: 0 }
  const reader = new ProtoReader(bytes)
  while (!reader.eof) {
    const tag = reader.readVarint()
    const field = tag >>> 3
    const wire = tag & 7
    if (wire === 5) {
      const value = reader.readFloat()
      if (field === 1) color.r = value
      else if (field === 2) color.g = value
      else if (field === 3) color.b = value
      else if (field === 4) color.a = value
    } else {
      reader.skip(wire)
    }
  }
  return color
}

function parseShapeStyle(bytes: Uint8Array): SvgaShapeStyle {
  const style: SvgaShapeStyle = {}
  const reader = new ProtoReader(bytes)
  let dashI = 0
  let dashII = 0
  let dashIII = 0
  const lineCaps: CanvasLineCap[] = ['butt', 'round', 'square']
  const lineJoins: CanvasLineJoin[] = ['miter', 'round', 'bevel']

  while (!reader.eof) {
    const tag = reader.readVarint()
    const field = tag >>> 3
    const wire = tag & 7
    if (field === 1 && wire === 2) style.fill = parseRgbaColor(reader.readBytes())
    else if (field === 2 && wire === 2) style.stroke = parseRgbaColor(reader.readBytes())
    else if (field === 3 && wire === 5) style.strokeWidth = reader.readFloat()
    else if (field === 4 && wire === 0) style.lineCap = lineCaps[reader.readVarint()] || 'butt'
    else if (field === 5 && wire === 0) style.lineJoin = lineJoins[reader.readVarint()] || 'miter'
    else if (field === 6 && wire === 5) style.miterLimit = reader.readFloat()
    else if (field === 7 && wire === 5) dashI = reader.readFloat()
    else if (field === 8 && wire === 5) dashII = reader.readFloat()
    else if (field === 9 && wire === 5) dashIII = reader.readFloat()
    else reader.skip(wire)
  }

  if (dashI > 0 || dashII > 0) {
    style.lineDash = dashIII > 0 ? [dashI, dashII, dashIII] : [dashI, dashII]
  }
  return style
}

function parseShape(bytes: Uint8Array): SvgaShape {
  const shape: SvgaShape = { type: 0 }
  const reader = new ProtoReader(bytes)
  while (!reader.eof) {
    const tag = reader.readVarint()
    const field = tag >>> 3
    const wire = tag & 7
    if (field === 1 && wire === 0) {
      const value = reader.readVarint()
      if (value === 0 || value === 1 || value === 2 || value === 3) shape.type = value
    } else if (field === 2 && wire === 2) {
      const argReader = new ProtoReader(reader.readBytes())
      while (!argReader.eof) {
        const argTag = argReader.readVarint()
        if (argTag >>> 3 === 1 && (argTag & 7) === 2) shape.pathD = argReader.readString()
        else argReader.skip(argTag & 7)
      }
    } else if (field === 3 && wire === 2) {
      const rect = { x: 0, y: 0, width: 0, height: 0, cornerRadius: 0 }
      const argReader = new ProtoReader(reader.readBytes())
      while (!argReader.eof) {
        const argTag = argReader.readVarint()
        const f = argTag >>> 3
        const w = argTag & 7
        if (w === 5) {
          const val = argReader.readFloat()
          if (f === 1) rect.x = val
          else if (f === 2) rect.y = val
          else if (f === 3) rect.width = val
          else if (f === 4) rect.height = val
          else if (f === 5) rect.cornerRadius = val
        } else {
          argReader.skip(w)
        }
      }
      shape.rect = rect
    } else if (field === 4 && wire === 2) {
      const ellipse = { x: 0, y: 0, radiusX: 0, radiusY: 0 }
      const argReader = new ProtoReader(reader.readBytes())
      while (!argReader.eof) {
        const argTag = argReader.readVarint()
        const f = argTag >>> 3
        const w = argTag & 7
        if (w === 5) {
          const val = argReader.readFloat()
          if (f === 1) ellipse.x = val
          else if (f === 2) ellipse.y = val
          else if (f === 3) ellipse.radiusX = val
          else if (f === 4) ellipse.radiusY = val
        } else {
          argReader.skip(w)
        }
      }
      shape.ellipse = ellipse
    } else if (field === 10 && wire === 2) {
      shape.styles = parseShapeStyle(reader.readBytes())
    } else if (field === 11 && wire === 2) {
      shape.transform = parseTransform(reader.readBytes())
    } else {
      reader.skip(wire)
    }
  }
  return shape
}

function parseFrame(bytes: Uint8Array, previousShapes?: SvgaShape[]): SvgaFrame {
  if (bytes.length === 0) {
    return {
      alpha: 0,
      layout: ZERO_LAYOUT,
      transform: IDENTITY_TRANSFORM,
    }
  }

  let alpha = 0
  let layout: SvgaLayout = ZERO_LAYOUT
  let transform: SvgaTransform = IDENTITY_TRANSFORM
  let clipPath: string | undefined
  let shapes: SvgaShape[] | undefined

  const reader = new ProtoReader(bytes)
  while (!reader.eof) {
    const tag = reader.readVarint()
    const field = tag >>> 3
    const wire = tag & 7
    if (field === 1 && wire === 5) alpha = reader.readFloat()
    else if (field === 2 && wire === 2) layout = parseLayout(reader.readBytes())
    else if (field === 3 && wire === 2) transform = parseTransform(reader.readBytes())
    else if (field === 4 && wire === 2) clipPath = reader.readString() || undefined
    else if (field === 5 && wire === 2) {
      if (!shapes) shapes = []
      shapes.push(parseShape(reader.readBytes()))
    } else {
      reader.skip(wire)
    }
  }

  // SVGA 2.x 矢量帧使用 ShapeType.KEEP(3) 沿用上一帧的矢量路径。
  if (shapes?.length && shapes[0].type === 3 && previousShapes) shapes = previousShapes

  return { alpha, layout, transform, clipPath, shapes }
}

function parseSprite(bytes: Uint8Array): SvgaSprite {
  let imageKey = ''
  let matteKey: string | undefined
  const frames: SvgaFrame[] = []
  let lastShapes: SvgaShape[] | undefined

  const reader = new ProtoReader(bytes)
  while (!reader.eof) {
    const tag = reader.readVarint()
    const field = tag >>> 3
    const wire = tag & 7
    if (field === 1 && wire === 2) imageKey = reader.readString()
    else if (field === 2 && wire === 2) {
      if (frames.length >= MAX_FRAMES) throw new Error('SVGA frame limit exceeded')
      const frame = parseFrame(reader.readBytes(), lastShapes)
      if (frame.shapes?.length) lastShapes = frame.shapes
      frames.push(frame)
    } else if (field === 3 && wire === 2) {
      matteKey = reader.readString() || undefined
    } else {
      reader.skip(wire)
    }
  }

  return { imageKey, matteKey, frames }
}

function parseMovieParams(bytes: Uint8Array) {
  let viewBoxWidth = 0
  let viewBoxHeight = 0
  let fps = 20
  let frames = 0
  const reader = new ProtoReader(bytes)
  while (!reader.eof) {
    const tag = reader.readVarint()
    const field = tag >>> 3
    const wire = tag & 7
    if (field === 1 && wire === 5) viewBoxWidth = reader.readFloat()
    else if (field === 2 && wire === 5) viewBoxHeight = reader.readFloat()
    else if (field === 3 && wire === 0) fps = reader.readVarint()
    else if (field === 4 && wire === 0) frames = reader.readVarint()
    else reader.skip(wire)
  }
  return { viewBoxWidth, viewBoxHeight, fps, frames }
}

function isZlibCompressed(bytes: Uint8Array): boolean {
  if (bytes.length < 2) return false
  const cmf = bytes[0]
  const flg = bytes[1]
  return (cmf & 0x0f) === 8 && cmf >>> 4 <= 7 && ((cmf << 8) + flg) % 31 === 0
}

async function readStreamWithLimit(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  label: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      if (signal?.aborted) {
        await reader.cancel()
        throw new Error(`${label} aborted`)
      }
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        throw new Error(`${label} size limit exceeded`)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const output = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.byteLength
  }
  return output
}

async function inflateIfNeeded(bytes: Uint8Array, signal?: AbortSignal): Promise<Uint8Array> {
  if (!isZlibCompressed(bytes)) return bytes
  if (typeof DecompressionStream === 'undefined')
    throw new Error('DecompressionStream is not available')

  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const decompressedStream = new Blob([copy])
    .stream()
    .pipeThrough(new DecompressionStream('deflate'))
  return readStreamWithLimit(decompressedStream, MAX_INFLATED_BYTES, 'SVGA inflated', signal)
}

export async function parseSvgaBuffer(
  rawBytes: Uint8Array,
  signal?: AbortSignal,
): Promise<SvgaMovieData> {
  if (signal?.aborted) throw new Error('SVGA parse aborted')
  if (!rawBytes.byteLength || rawBytes.byteLength > MAX_COMPRESSED_BYTES)
    throw new Error('Invalid SVGA buffer size')

  const payload = await inflateIfNeeded(rawBytes, signal)
  if (signal?.aborted) throw new Error('SVGA parse aborted')
  const reader = new ProtoReader(payload)

  let version = ''
  let viewBoxWidth = 0
  let viewBoxHeight = 0
  let fps = 20
  let frames = 0
  const images = new Map<string, Uint8Array>()
  const sprites: SvgaSprite[] = []

  while (!reader.eof) {
    const tag = reader.readVarint()
    const field = tag >>> 3
    const wire = tag & 7
    if (field === 1 && wire === 2) {
      version = reader.readString()
    } else if (field === 2 && wire === 2) {
      const params = parseMovieParams(reader.readBytes())
      viewBoxWidth = params.viewBoxWidth
      viewBoxHeight = params.viewBoxHeight
      fps = params.fps
      frames = params.frames
    } else if (field === 3 && wire === 2) {
      if (images.size >= MAX_IMAGES) throw new Error('SVGA image limit exceeded')
      const entryReader = new ProtoReader(reader.readBytes())
      let key = ''
      let value: Uint8Array | null = null
      while (!entryReader.eof) {
        const entryTag = entryReader.readVarint()
        const entryField = entryTag >>> 3
        const entryWire = entryTag & 7
        if (entryField === 1 && entryWire === 2) key = entryReader.readString()
        else if (entryField === 2 && entryWire === 2) value = entryReader.readBytes()
        else entryReader.skip(entryWire)
      }
      if (key && value && value.byteLength > 0) images.set(key, value)
    } else if (field === 4 && wire === 2) {
      if (sprites.length >= MAX_SPRITES) throw new Error('SVGA sprite limit exceeded')
      sprites.push(parseSprite(reader.readBytes()))
    } else {
      reader.skip(wire)
    }
  }

  if (
    !(viewBoxWidth > 0) ||
    !(viewBoxHeight > 0) ||
    viewBoxWidth > MAX_VIEWBOX_DIM ||
    viewBoxHeight > MAX_VIEWBOX_DIM ||
    !(frames > 0) ||
    frames > MAX_FRAMES ||
    !sprites.length
  ) {
    throw new Error('Invalid SVGA movie metadata')
  }

  return {
    version,
    viewBoxWidth,
    viewBoxHeight,
    fps: fps > 0 && fps <= 120 ? fps : 20,
    frames,
    images,
    sprites,
  }
}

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

function disposeDecodedImages(images: Map<string, DecodedImage>) {
  for (const image of images.values()) closeDecodedImage(image)
  images.clear()
}

/**
 * 按严格单图尺寸与累计解码像素预算分批解码；任何单张失败、超限或中途取消都会关闭全部已解码位图。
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
        decoded = await decodeImageBytes(bytes)
        if (failure || signal.aborted) {
          closeDecodedImage(decoded)
          return
        }
        const { width, height } = getDecodedImageSize(decoded)
        if (!(width > 0) || !(height > 0) || width > MAX_IMAGE_DIM || height > MAX_IMAGE_DIM) {
          closeDecodedImage(decoded)
          failure = new Error('SVGA image dimension limit exceeded')
          return
        }
        totalPixels += width * height
        if (totalPixels > MAX_TOTAL_DECODED_PIXELS) {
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
    if (contentLength > MAX_COMPRESSED_BYTES) throw new Error('SVGA resource too large')

    const rawBytes = response.body
      ? await readStreamWithLimit(
          response.body,
          MAX_COMPRESSED_BYTES,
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
