import type { Result, ThemeError, ThemeV1 } from './types'
import type { ValidateThemeOptions } from './validate'
import { validateTheme } from './validate'

export const MAX_ARCHIVE_BYTES = 256 * 1024 // 256 KiB
export const MAX_ENTRY_UNCOMPRESSED_BYTES = 64 * 1024 // 64 KiB
export const MAX_TOTAL_UNCOMPRESSED_BYTES = 192 * 1024 // 192 KiB（含可选 64 KiB bilibili.css）

const REQUIRED_ENTRIES = ['manifest.json', 'light.json', 'dark.json'] as const
const OPTIONAL_BILIBILI_CSS_ENTRY = 'bilibili.css'
const ALLOWED_ENTRY_SET = new Set<string>([...REQUIRED_ENTRIES, OPTIONAL_BILIBILI_CSS_ENTRY])

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_DIR_SIGNATURE = 0x02014b50
const LOCAL_FILE_SIGNATURE = 0x04034b50
const ZIP_METHOD_STORE = 0
const ZIP_METHOD_DEFLATE = 8
const UNIX_FILE_TYPE_MASK = 0o170000
const UNIX_SYMLINK_MODE = 0o120000
const UNIX_DIR_MODE = 0o040000

// 固定 DOS 时间戳 1980-01-01 00:00:00，保证重复导出稳定。
const FIXED_DOS_TIME = 0
const FIXED_DOS_DATE = 0x0021

const utf8Decoder = new TextDecoder('utf-8', { fatal: true })
const utf8Encoder = new TextEncoder()

let crcTable: Uint32Array | undefined
function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  crcTable = table
  return table
}

export function crc32(bytes: Uint8Array): number {
  const table = getCrcTable()
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function fail(code: ThemeError['code'], path: string, detail: string): Result<never> {
  return { ok: false, errors: [{ code, path, detail }] }
}

async function inflateRawBounded(
  compressed: Uint8Array,
  maxBytes: number,
): Promise<{ ok: true; data: Uint8Array } | { ok: false; code: 'BAD_ARCHIVE' | 'SIZE_LIMIT' }> {
  if (typeof DecompressionStream !== 'function') {
    return { ok: false, code: 'BAD_ARCHIVE' }
  }

  try {
    const stream = new DecompressionStream('deflate-raw')
    const writer = stream.writable.getWriter()
    const reader = stream.readable.getReader()

    const writePromise = writer
      .write(compressed as BufferSource)
      .then(() => writer.close())
      .catch(() => {
        // 读取端取消或流异常时会由读取结果统一处理。
      })

    const chunks: Uint8Array[] = []
    let total = 0

    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        try {
          await reader.cancel()
        } catch {
          // ignore
        }
        await writePromise
        return { ok: false, code: 'SIZE_LIMIT' }
      }
      chunks.push(value)
    }

    await writePromise
    const output = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      output.set(chunk, offset)
      offset += chunk.byteLength
    }
    return { ok: true, data: output }
  } catch {
    return { ok: false, code: 'BAD_ARCHIVE' }
  }
}

async function deflateRaw(raw: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== 'function') return null
  try {
    const stream = new CompressionStream('deflate-raw')
    const writer = stream.writable.getWriter()
    const reader = stream.readable.getReader()
    const writePromise = writer.write(raw as BufferSource).then(() => writer.close())

    const chunks: Uint8Array[] = []
    let total = 0
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      chunks.push(value)
    }
    await writePromise
    const output = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      output.set(chunk, offset)
      offset += chunk.byteLength
    }
    return output
  } catch {
    return null
  }
}

interface ParsedCentralDirEntry {
  name: string
  flags: number
  method: number
  crc32: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
}

function findEocdOffset(bytes: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, bytes.byteLength - 65557)
  for (let offset = bytes.byteLength - 22; offset >= minOffset; offset--) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) {
      const commentLen = view.getUint16(offset + 20, true)
      if (offset + 22 + commentLen === bytes.byteLength) return offset
    }
  }
  return -1
}

export async function readPackage(
  bytes: Uint8Array,
  options: ValidateThemeOptions = {},
): Promise<Result<ThemeV1>> {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    return fail('BAD_ARCHIVE', '', '空的主题包文件')
  }
  if (bytes.byteLength > MAX_ARCHIVE_BYTES) {
    return fail('SIZE_LIMIT', '', '主题包体积超出 256 KiB 上限')
  }
  if (bytes.byteLength < 22) {
    return fail('BAD_ARCHIVE', '', '不是有效的 ZIP 主题包')
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const eocdOffset = findEocdOffset(bytes, view)
  if (eocdOffset < 0) {
    return fail('BAD_ARCHIVE', '', '未找到 ZIP 中央目录结束标记')
  }

  const diskNumber = view.getUint16(eocdOffset + 4, true)
  const cdDisk = view.getUint16(eocdOffset + 6, true)
  const entriesOnDisk = view.getUint16(eocdOffset + 8, true)
  const totalEntries = view.getUint16(eocdOffset + 10, true)
  const cdSize = view.getUint32(eocdOffset + 12, true)
  const cdOffset = view.getUint32(eocdOffset + 16, true)

  if (diskNumber !== 0 || cdDisk !== 0 || entriesOnDisk !== totalEntries) {
    return fail('BAD_ARCHIVE', '', '不支持多卷 ZIP 主题包')
  }
  if (cdOffset + cdSize > eocdOffset) {
    return fail('BAD_ARCHIVE', '', 'ZIP 中央目录边界损坏')
  }
  if (totalEntries < REQUIRED_ENTRIES.length || totalEntries > ALLOWED_ENTRY_SET.size) {
    return fail(
      'BAD_ARCHIVE',
      '',
      '主题包根目录必须包含 manifest.json、light.json 与 dark.json（可选附带 bilibili.css）',
    )
  }

  const entries: ParsedCentralDirEntry[] = []
  const seenNames = new Set<string>()
  const seenLowerNames = new Set<string>()
  let cursor = cdOffset
  let declaredTotalUncompressed = 0

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > cdOffset + cdSize) {
      return fail('BAD_ARCHIVE', '', 'ZIP 中央目录条目截断')
    }
    if (view.getUint32(cursor, true) !== CENTRAL_DIR_SIGNATURE) {
      return fail('BAD_ARCHIVE', '', 'ZIP 中央目录签名无效')
    }

    const versionMadeBy = view.getUint16(cursor + 4, true)
    const flags = view.getUint16(cursor + 8, true)
    const method = view.getUint16(cursor + 10, true)
    const expectedCrc = view.getUint32(cursor + 16, true)
    const compressedSize = view.getUint32(cursor + 20, true)
    const uncompressedSize = view.getUint32(cursor + 24, true)
    const nameLen = view.getUint16(cursor + 28, true)
    const extraLen = view.getUint16(cursor + 30, true)
    const commentLen = view.getUint16(cursor + 32, true)
    const entryDisk = view.getUint16(cursor + 34, true)
    const externalAttr = view.getUint32(cursor + 38, true)
    const localHeaderOffset = view.getUint32(cursor + 42, true)

    if (cursor + 46 + nameLen + extraLen + commentLen > cdOffset + cdSize) {
      return fail('BAD_ARCHIVE', '', 'ZIP 中央目录条目长度越界')
    }
    if (entryDisk !== 0) {
      return fail('BAD_ARCHIVE', '', '不支持跨卷 ZIP 条目')
    }
    if ((flags & 0x0001) !== 0) {
      return fail('BAD_ARCHIVE', '', '不支持加密的主题包')
    }
    if (method !== ZIP_METHOD_STORE && method !== ZIP_METHOD_DEFLATE) {
      return fail('BAD_ARCHIVE', '', '仅支持 STORE 或 DEFLATE 压缩方式')
    }
    // 检查 Unix 符号链接 / 目录属性与 DOS 目录位
    const hostOs = versionMadeBy >>> 8
    const unixMode = (externalAttr >>> 16) & UNIX_FILE_TYPE_MASK
    if (
      (externalAttr & 0x10) !== 0 ||
      (hostOs === 3 && (unixMode === UNIX_SYMLINK_MODE || unixMode === UNIX_DIR_MODE))
    ) {
      return fail('BAD_ARCHIVE', '', '主题包不得包含目录或符号链接')
    }

    let name: string
    try {
      name = utf8Decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen))
    } catch {
      return fail('BAD_ARCHIVE', '', 'ZIP 文件名不是有效的 UTF-8 编码')
    }

    if (
      !name ||
      name.includes('/') ||
      name.includes('\\') ||
      name.includes('..') ||
      name.includes('\0')
    ) {
      return fail('BAD_ARCHIVE', name, '主题包内禁止路径分隔或子目录')
    }
    const lowerName = name.toLowerCase()
    if (seenNames.has(name) || seenLowerNames.has(lowerName)) {
      return fail('BAD_ARCHIVE', name, '主题包内存在重复条目')
    }
    if (!ALLOWED_ENTRY_SET.has(name)) {
      return fail('BAD_ARCHIVE', name, `包含未允许的文件 "${name}"`)
    }
    if (uncompressedSize > MAX_ENTRY_UNCOMPRESSED_BYTES) {
      return fail('SIZE_LIMIT', name, `文件 "${name}" 解压体积超出 64 KiB 上限`)
    }
    declaredTotalUncompressed += uncompressedSize
    if (declaredTotalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      return fail('SIZE_LIMIT', '', '主题包解压总体积超出 192 KiB 上限')
    }

    seenNames.add(name)
    seenLowerNames.add(lowerName)
    entries.push({
      name,
      flags,
      method,
      crc32: expectedCrc,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    })

    cursor += 46 + nameLen + extraLen + commentLen
  }

  for (const required of REQUIRED_ENTRIES) {
    if (!seenNames.has(required)) {
      return fail('BAD_ARCHIVE', required, `缺少必需文件 "${required}"`)
    }
  }

  const parsedEntries: Record<string, unknown> = {}
  let actualTotalUncompressed = 0

  for (const entry of entries) {
    const lh = entry.localHeaderOffset
    if (lh + 30 > cdOffset) {
      return fail('BAD_ARCHIVE', entry.name, 'ZIP 本地文件头越界')
    }
    if (view.getUint32(lh, true) !== LOCAL_FILE_SIGNATURE) {
      return fail('BAD_ARCHIVE', entry.name, 'ZIP 本地文件头签名无效')
    }
    const localFlags = view.getUint16(lh + 6, true)
    const localMethod = view.getUint16(lh + 8, true)
    const localNameLen = view.getUint16(lh + 26, true)
    const localExtraLen = view.getUint16(lh + 28, true)
    if ((localFlags & 0x0001) !== 0 || localMethod !== entry.method) {
      return fail('BAD_ARCHIVE', entry.name, 'ZIP 本地文件头与中央目录不一致')
    }

    const dataStart = lh + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + entry.compressedSize
    if (dataStart > cdOffset || dataEnd > cdOffset) {
      return fail('BAD_ARCHIVE', entry.name, 'ZIP 条目数据区越界')
    }
    let localName: string
    try {
      localName = utf8Decoder.decode(bytes.subarray(lh + 30, lh + 30 + localNameLen))
    } catch {
      return fail('BAD_ARCHIVE', entry.name, 'ZIP 本地文件名 UTF-8 解码失败')
    }
    if (localName !== entry.name) {
      return fail('BAD_ARCHIVE', entry.name, 'ZIP 本地文件名与中央目录不匹配')
    }

    const compressedSlice = bytes.subarray(dataStart, dataEnd)
    let rawBytes: Uint8Array
    if (entry.method === ZIP_METHOD_STORE) {
      if (compressedSlice.byteLength > MAX_ENTRY_UNCOMPRESSED_BYTES) {
        return fail('SIZE_LIMIT', entry.name, `文件 "${entry.name}" 解压体积超出 64 KiB 上限`)
      }
      rawBytes = compressedSlice
    } else {
      const remainingBudget = Math.min(
        MAX_ENTRY_UNCOMPRESSED_BYTES,
        MAX_TOTAL_UNCOMPRESSED_BYTES - actualTotalUncompressed,
      )
      const inflated = await inflateRawBounded(compressedSlice, remainingBudget)
      if (!inflated.ok) {
        return fail(
          inflated.code,
          entry.name,
          inflated.code === 'SIZE_LIMIT'
            ? `文件 "${entry.name}" 实际解压体积超出上限`
            : `文件 "${entry.name}" DEFLATE 解压失败`,
        )
      }
      rawBytes = inflated.data
    }

    if (rawBytes.byteLength !== entry.uncompressedSize) {
      return fail('BAD_ARCHIVE', entry.name, `文件 "${entry.name}" 实际长度与文件头不一致`)
    }
    actualTotalUncompressed += rawBytes.byteLength
    if (actualTotalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      return fail('SIZE_LIMIT', '', '主题包实际解压总体积超出 192 KiB 上限')
    }
    if (crc32(rawBytes) !== entry.crc32) {
      return fail('BAD_ARCHIVE', entry.name, `文件 "${entry.name}" CRC-32 校验失败`)
    }

    let text: string
    try {
      text = utf8Decoder.decode(rawBytes)
    } catch {
      return fail('BAD_ARCHIVE', entry.name, `文件 "${entry.name}" 不是有效的 UTF-8 文本`)
    }

    if (entry.name === OPTIONAL_BILIBILI_CSS_ENTRY) {
      parsedEntries.bilibiliCss = text
      continue
    }

    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      return fail('INVALID_FIELD', entry.name, `文件 "${entry.name}" JSON 解析失败`)
    }

    const rootKey = entry.name.replace(/\.json$/, '')
    parsedEntries[rootKey] = json
  }

  return validateTheme(parsedEntries, options)
}

export async function writePackage(
  theme: ThemeV1,
  options: ValidateThemeOptions = {},
): Promise<Uint8Array> {
  const validated = validateTheme(theme, options)
  if (!validated.ok) {
    throw new Error(validated.errors.map((e) => `${e.path}: ${e.detail}`).join('; '))
  }

  const canonical = validated.value
  const files: Array<{ name: string; raw: Uint8Array }> = [
    {
      name: 'manifest.json',
      raw: utf8Encoder.encode(`${JSON.stringify(canonical.manifest, null, 2)}\n`),
    },
    {
      name: 'light.json',
      raw: utf8Encoder.encode(`${JSON.stringify(canonical.light, null, 2)}\n`),
    },
    {
      name: 'dark.json',
      raw: utf8Encoder.encode(`${JSON.stringify(canonical.dark, null, 2)}\n`),
    },
    ...(canonical.bilibiliCss
      ? [
          {
            name: OPTIONAL_BILIBILI_CSS_ENTRY,
            raw: utf8Encoder.encode(canonical.bilibiliCss),
          },
        ]
      : []),
  ]

  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let localOffset = 0

  for (const file of files) {
    const nameBytes = utf8Encoder.encode(file.name)
    const checksum = crc32(file.raw)
    const deflated = await deflateRaw(file.raw)
    const useDeflate = deflated !== null && deflated.byteLength < file.raw.byteLength
    const payload = useDeflate ? deflated : file.raw
    const method = useDeflate ? ZIP_METHOD_DEFLATE : ZIP_METHOD_STORE

    // Local File Header (30 + nameLen)
    const lfh = new Uint8Array(30 + nameBytes.byteLength)
    const lfhView = new DataView(lfh.buffer)
    lfhView.setUint32(0, LOCAL_FILE_SIGNATURE, true)
    lfhView.setUint16(4, 20, true) // version needed 2.0
    lfhView.setUint16(6, 0x0800, true) // UTF-8 flag
    lfhView.setUint16(8, method, true)
    lfhView.setUint16(10, FIXED_DOS_TIME, true)
    lfhView.setUint16(12, FIXED_DOS_DATE, true)
    lfhView.setUint32(14, checksum, true)
    lfhView.setUint32(18, payload.byteLength, true)
    lfhView.setUint32(22, file.raw.byteLength, true)
    lfhView.setUint16(26, nameBytes.byteLength, true)
    lfhView.setUint16(28, 0, true)
    lfh.set(nameBytes, 30)

    localParts.push(lfh, payload)

    // Central Directory Header (46 + nameLen)
    const cdh = new Uint8Array(46 + nameBytes.byteLength)
    const cdhView = new DataView(cdh.buffer)
    cdhView.setUint32(0, CENTRAL_DIR_SIGNATURE, true)
    cdhView.setUint16(4, 20, true) // version made by (MS-DOS / 2.0)
    cdhView.setUint16(6, 20, true) // version needed
    cdhView.setUint16(8, 0x0800, true) // UTF-8 flag
    cdhView.setUint16(10, method, true)
    cdhView.setUint16(12, FIXED_DOS_TIME, true)
    cdhView.setUint16(14, FIXED_DOS_DATE, true)
    cdhView.setUint32(16, checksum, true)
    cdhView.setUint32(20, payload.byteLength, true)
    cdhView.setUint32(24, file.raw.byteLength, true)
    cdhView.setUint16(28, nameBytes.byteLength, true)
    cdhView.setUint16(30, 0, true)
    cdhView.setUint16(32, 0, true)
    cdhView.setUint16(34, 0, true)
    cdhView.setUint16(36, 0, true)
    cdhView.setUint32(38, 0, true)
    cdhView.setUint32(42, localOffset, true)
    cdh.set(nameBytes, 46)

    centralParts.push(cdh)
    localOffset += lfh.byteLength + payload.byteLength
  }

  const cdSize = centralParts.reduce((sum, part) => sum + part.byteLength, 0)
  const eocd = new Uint8Array(22)
  const eocdView = new DataView(eocd.buffer)
  eocdView.setUint32(0, EOCD_SIGNATURE, true)
  eocdView.setUint16(4, 0, true)
  eocdView.setUint16(6, 0, true)
  eocdView.setUint16(8, files.length, true)
  eocdView.setUint16(10, files.length, true)
  eocdView.setUint32(12, cdSize, true)
  eocdView.setUint32(16, localOffset, true)
  eocdView.setUint16(20, 0, true)

  const totalSize = localOffset + cdSize + eocd.byteLength
  const archive = new Uint8Array(totalSize)
  let pos = 0
  for (const part of localParts) {
    archive.set(part, pos)
    pos += part.byteLength
  }
  for (const part of centralParts) {
    archive.set(part, pos)
    pos += part.byteLength
  }
  archive.set(eocd, pos)
  return archive
}
