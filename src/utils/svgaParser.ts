export const SVGA_MAX_COMPRESSED_BYTES = 2 * 1024 * 1024
export const SVGA_MAX_INFLATED_BYTES = 8 * 1024 * 1024
export const SVGA_MAX_IMAGES = 128
export const SVGA_MAX_SPRITES = 128
export const SVGA_MAX_FRAMES = 600
export const SVGA_MAX_VIEWBOX_DIM = 2048
export const SVGA_MAX_IMAGE_DIM = 1024
export const SVGA_MAX_TOTAL_DECODED_PIXELS = 4_000_000
export const SVGA_MAX_SHAPES_PER_FRAME = 64
export const SVGA_MAX_TOTAL_SHAPES = 2048
export const SVGA_MAX_PATH_LENGTH = 2048

export interface SvgaTransform {
  a: number
  b: number
  c: number
  d: number
  tx: number
  ty: number
}

export interface SvgaLayout {
  x: number
  y: number
  width: number
  height: number
}

export interface SvgaRgbaColor {
  r: number
  g: number
  b: number
  a: number
}

export interface SvgaShapeStyle {
  fill?: SvgaRgbaColor
  stroke?: SvgaRgbaColor
  strokeWidth?: number
  lineCap?: CanvasLineCap
  lineJoin?: CanvasLineJoin
  miterLimit?: number
  lineDash?: number[]
}

export interface SvgaShape {
  type: 0 | 1 | 2 | 3
  pathD?: string
  rect?: { x: number; y: number; width: number; height: number; cornerRadius: number }
  ellipse?: { x: number; y: number; radiusX: number; radiusY: number }
  styles?: SvgaShapeStyle
  transform?: SvgaTransform
}

export interface SvgaFrame {
  alpha: number
  layout: SvgaLayout
  transform: SvgaTransform
  clipPath?: string
  shapes?: SvgaShape[]
}

export interface SvgaSprite {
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

const IDENTITY_TRANSFORM: SvgaTransform = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }
const ZERO_LAYOUT: SvgaLayout = { x: 0, y: 0, width: 0, height: 0 }
const textDecoder = new TextDecoder()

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

/**
 * 在调用 createImageBitmap 之前直接解析 PNG/WebP/JPEG/GIF 头部尺寸，
 * 提前拦截超大位图与解压炸弹，避免首次解码时的内存峰值失控。
 */
export function readImageDimensionsFromBytes(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  if (bytes.length < 10) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a &&
    bytes[12] === 0x49 &&
    bytes[13] === 0x48 &&
    bytes[14] === 0x44 &&
    bytes[15] === 0x52
  ) {
    return { width: view.getUint32(16, false), height: view.getUint32(20, false) }
  }

  // GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) }
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15])
    if (chunk === 'VP8X') {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16))
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16))
      return { width, height }
    }
    if (chunk === 'VP8L' && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true)
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
    }
    if (chunk === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      return {
        width: view.getUint16(26, true) & 0x3fff,
        height: view.getUint16(28, true) & 0x3fff,
      }
    }
  }

  // JPEG: FF D8 ... SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 / SOF13..SOF15
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) break
      while (offset < bytes.length && bytes[offset] === 0xff) offset += 1
      if (offset >= bytes.length) break
      const marker = bytes[offset++]
      if (marker === 0xd9 || marker === 0xda) break
      if (marker >= 0xd0 && marker <= 0xd7) continue
      if (offset + 2 > bytes.length) break
      const segLen = view.getUint16(offset, false)
      if (segLen < 2 || offset + segLen > bytes.length) break
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      if (isSof && segLen >= 7) {
        return {
          height: view.getUint16(offset + 3, false),
          width: view.getUint16(offset + 5, false),
        }
      }
      offset += segLen
    }
  }

  return null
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
        if (argTag >>> 3 === 1 && (argTag & 7) === 2) {
          const pathD = argReader.readString()
          if (pathD.length > SVGA_MAX_PATH_LENGTH) throw new Error('SVGA shape path limit exceeded')
          shape.pathD = pathD
        } else {
          argReader.skip(argTag & 7)
        }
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

function parseFrame(
  bytes: Uint8Array,
  budget: { totalShapes: number },
  previousShapes?: SvgaShape[],
): SvgaFrame {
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
    else if (field === 4 && wire === 2) {
      const parsedClipPath = reader.readString()
      if (parsedClipPath.length > SVGA_MAX_PATH_LENGTH)
        throw new Error('SVGA clipPath limit exceeded')
      clipPath = parsedClipPath || undefined
    } else if (field === 5 && wire === 2) {
      if (!shapes) shapes = []
      if (shapes.length >= SVGA_MAX_SHAPES_PER_FRAME)
        throw new Error('SVGA frame shape limit exceeded')
      budget.totalShapes += 1
      if (budget.totalShapes > SVGA_MAX_TOTAL_SHAPES)
        throw new Error('SVGA total shape limit exceeded')
      shapes.push(parseShape(reader.readBytes()))
    } else {
      reader.skip(wire)
    }
  }

  // SVGA 2.x 矢量帧使用 ShapeType.KEEP(3) 沿用上一帧的矢量路径。
  if (shapes?.length && shapes[0].type === 3 && previousShapes) shapes = previousShapes

  return { alpha, layout, transform, clipPath, shapes }
}

function parseSprite(bytes: Uint8Array, budget: { totalShapes: number }): SvgaSprite {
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
      if (frames.length >= SVGA_MAX_FRAMES) throw new Error('SVGA frame limit exceeded')
      const frame = parseFrame(reader.readBytes(), budget, lastShapes)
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

export async function readStreamWithLimit(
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
  return readStreamWithLimit(decompressedStream, SVGA_MAX_INFLATED_BYTES, 'SVGA inflated', signal)
}

export async function parseSvgaBuffer(
  rawBytes: Uint8Array,
  signal?: AbortSignal,
): Promise<SvgaMovieData> {
  if (signal?.aborted) throw new Error('SVGA parse aborted')
  if (!rawBytes.byteLength || rawBytes.byteLength > SVGA_MAX_COMPRESSED_BYTES)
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
  const shapeBudget = { totalShapes: 0 }
  let totalHeaderPixels = 0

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
      if (images.size >= SVGA_MAX_IMAGES) throw new Error('SVGA image limit exceeded')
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
      if (key && value && value.byteLength > 0) {
        const dims = readImageDimensionsFromBytes(value)
        if (
          !dims ||
          !(dims.width > 0) ||
          !(dims.height > 0) ||
          dims.width > SVGA_MAX_IMAGE_DIM ||
          dims.height > SVGA_MAX_IMAGE_DIM
        ) {
          throw new Error('SVGA embedded image header dimensions out of bounds')
        }
        totalHeaderPixels += dims.width * dims.height
        if (totalHeaderPixels > SVGA_MAX_TOTAL_DECODED_PIXELS) {
          throw new Error('SVGA embedded image pixel budget exceeded')
        }
        images.set(key, value)
      }
    } else if (field === 4 && wire === 2) {
      if (sprites.length >= SVGA_MAX_SPRITES) throw new Error('SVGA sprite limit exceeded')
      sprites.push(parseSprite(reader.readBytes(), shapeBudget))
    } else {
      reader.skip(wire)
    }
  }

  if (
    !(viewBoxWidth > 0) ||
    !(viewBoxHeight > 0) ||
    viewBoxWidth > SVGA_MAX_VIEWBOX_DIM ||
    viewBoxHeight > SVGA_MAX_VIEWBOX_DIM ||
    !(frames > 0) ||
    frames > SVGA_MAX_FRAMES ||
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
