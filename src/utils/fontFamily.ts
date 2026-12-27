const genericFamilies = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  '-apple-system',
  'blinkmacsystemfont',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'math',
  'emoji',
  'fangsong',
])

const controlEscapeChars = new Set(['\n', '\r', '\f'])

/** 将单个字体名序列化为 CSS font-family 值（通用族不加引号，其余转义引号、反斜杠与控制字符） */
export function toCssFamily(family: string): string {
  const trimmed = family.trim()
  if (genericFamilies.has(trimmed.toLowerCase())) return trimmed
  let escaped = ''
  for (const ch of trimmed) {
    const code = ch.codePointAt(0)!
    if (ch === '\\') escaped += '\\\\'
    else if (ch === '"') escaped += '\\"'
    else if (code < 0x20 || code === 0x7f) escaped += `\\${code.toString(16)} `
    else escaped += ch
  }
  return `"${escaped}"`
}

export function toCssFontFamilyList(families: string[]): string {
  return dedupeFamilies(families).map(toCssFamily).join(', ')
}

/**
 * 解析 CSS font-family 字符串：支持引号内逗号、反斜杠转义与 CSS hex 转义，
 * 并按小写归一去重（保留首次出现的大小写），避免重复 key 与大小写重复项。
 */
export function parseFontFamilyList(value: string): string[] {
  const items: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let i = 0

  const flush = () => {
    const item = current.trim()
    current = ''
    if (item) items.push(item)
  }

  while (i < value.length) {
    const ch = value[i]

    if (ch === '\\') {
      i++
      if (i >= value.length) break
      const next = value[i]
      if (next === '\r' && value[i + 1] === '\n') {
        i += 2
        continue
      }
      if (controlEscapeChars.has(next)) {
        i++
        continue
      }
      if (/[0-9a-fA-F]/.test(next)) {
        let hex = ''
        while (i < value.length && hex.length < 6 && /[0-9a-fA-F]/.test(value[i])) {
          hex += value[i]
          i++
        }
        if (i < value.length && /[\s]/.test(value[i])) {
          if (value[i] === '\r' && value[i + 1] === '\n') i++
          i++
        }
        const codePoint = Number.parseInt(hex, 16)
        current +=
          codePoint === 0 || codePoint > 0x10ffff ? '\ufffd' : String.fromCodePoint(codePoint)
        continue
      }
      current += next
      i++
      continue
    }

    if (ch === '"' || ch === "'") {
      if (quote === null) quote = ch
      else if (quote === ch) quote = null
      else current += ch
      i++
      continue
    }

    if (ch === ',' && quote === null) {
      flush()
      i++
      continue
    }

    // 字符串字面量内不允许出现裸换行（容错忽略），引号外换行视为普通分隔空白
    if (!(quote !== null && controlEscapeChars.has(ch))) current += ch
    i++
  }
  flush()
  return dedupeFamilies(items)
}

export function dedupeFamilies(families: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const family of families) {
    const trimmed = family.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
  }
  return result
}
