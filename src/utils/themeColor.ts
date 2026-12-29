export const DEFAULT_THEME_COLOR = '#00a1d6'

const NON_COLOR_KEYWORDS = new Set([
  'transparent',
  'currentcolor',
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
])

const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const RGB_FUNC_RE = /^rgba?\(\s*([^()]+?)\s*\)$/i
const HSL_FUNC_RE = /^hsla?\(\s*([^()]+?)\s*\)$/i
const UNSIGNED_NUMBER_RE = /^\+?(?:\d+(?:\.\d+)?|\.\d+)$/
const PERCENT_RE = /^\+?(?:\d+(?:\.\d+)?|\.\d+)%$/
const HUE_RE = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(deg|grad|rad|turn)?$/i

function toHexByte(channel: number): string {
  return Math.min(255, Math.max(0, Math.round(channel)))
    .toString(16)
    .padStart(2, '0')
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`
}

function parseAlphaToken(token: string): number | undefined {
  if (PERCENT_RE.test(token)) {
    const pct = Number(token.slice(0, -1))
    return Number.isFinite(pct) && pct >= 0 && pct <= 100 ? pct / 100 : undefined
  }
  if (UNSIGNED_NUMBER_RE.test(token)) {
    const num = Number(token)
    return Number.isFinite(num) && num >= 0 && num <= 1 ? num : undefined
  }
  return undefined
}

function parseRgbChannel(token: string): { value: number; isPercent: boolean } | undefined {
  if (PERCENT_RE.test(token)) {
    const pct = Number(token.slice(0, -1))
    return Number.isFinite(pct) && pct >= 0 && pct <= 100
      ? { value: (pct / 100) * 255, isPercent: true }
      : undefined
  }
  if (UNSIGNED_NUMBER_RE.test(token)) {
    const num = Number(token)
    return Number.isFinite(num) && num >= 0 && num <= 255
      ? { value: num, isPercent: false }
      : undefined
  }
  return undefined
}

function splitFunctionalColorArgs(
  inner: string,
): { channels: string[]; alpha?: string; isCommaSyntax: boolean } | undefined {
  if (inner.includes(',')) {
    if (inner.includes('/')) return undefined
    const parts = inner.split(',').map((part) => part.trim())
    if ((parts.length !== 3 && parts.length !== 4) || parts.some((part) => !part)) return undefined
    return {
      channels: parts.slice(0, 3),
      alpha: parts[3],
      isCommaSyntax: true,
    }
  }

  const slashParts = inner.split('/')
  if (slashParts.length > 2) return undefined
  const channels = slashParts[0].trim().split(/\s+/).filter(Boolean)
  if (channels.length !== 3) return undefined
  if (slashParts.length === 2) {
    const alpha = slashParts[1].trim()
    if (!alpha || /\s/.test(alpha)) return undefined
    return { channels, alpha, isCommaSyntax: false }
  }
  return { channels, isCommaSyntax: false }
}

function parseRgbFunction(value: string): string | undefined {
  const match = value.match(RGB_FUNC_RE)
  if (!match) return undefined

  const parsed = splitFunctionalColorArgs(match[1])
  if (!parsed) return undefined
  if (parsed.alpha !== undefined && parseAlphaToken(parsed.alpha) === undefined) return undefined

  const r = parseRgbChannel(parsed.channels[0])
  const g = parseRgbChannel(parsed.channels[1])
  const b = parseRgbChannel(parsed.channels[2])
  if (!r || !g || !b) return undefined

  if (parsed.isCommaSyntax && (r.isPercent !== g.isPercent || r.isPercent !== b.isPercent))
    return undefined

  return rgbToHex(r.value, g.value, b.value)
}

function parseHueDegrees(token: string): number | undefined {
  const match = token.match(HUE_RE)
  if (!match) return undefined

  const raw = Number(match[1])
  if (!Number.isFinite(raw)) return undefined

  const unit = match[2]?.toLowerCase()
  let degrees = raw
  if (unit === 'grad') degrees = raw * 0.9
  else if (unit === 'rad') degrees = (raw * 180) / Math.PI
  else if (unit === 'turn') degrees = raw * 360

  return ((degrees % 360) + 360) % 360
}

function parsePercentChannel(token: string): number | undefined {
  if (!PERCENT_RE.test(token)) return undefined
  const pct = Number(token.slice(0, -1))
  return Number.isFinite(pct) && pct >= 0 && pct <= 100 ? pct / 100 : undefined
}

function parseHslFunction(value: string): string | undefined {
  const match = value.match(HSL_FUNC_RE)
  if (!match) return undefined

  const parsed = splitFunctionalColorArgs(match[1])
  if (!parsed) return undefined
  if (parsed.alpha !== undefined && parseAlphaToken(parsed.alpha) === undefined) return undefined

  const h = parseHueDegrees(parsed.channels[0])
  const s = parsePercentChannel(parsed.channels[1])
  const l = parsePercentChannel(parsed.channels[2])
  if (h === undefined || s === undefined || l === undefined) return undefined

  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2

  let rPrime = 0
  let gPrime = 0
  let bPrime = 0
  if (h < 60) [rPrime, gPrime, bPrime] = [c, x, 0]
  else if (h < 120) [rPrime, gPrime, bPrime] = [x, c, 0]
  else if (h < 180) [rPrime, gPrime, bPrime] = [0, c, x]
  else if (h < 240) [rPrime, gPrime, bPrime] = [0, x, c]
  else if (h < 300) [rPrime, gPrime, bPrime] = [x, 0, c]
  else [rPrime, gPrime, bPrime] = [c, 0, x]

  return rgbToHex((rPrime + m) * 255, (gPrime + m) * 255, (bPrime + m) * 255)
}

/**
 * 将合法的 `#rgb`、`#rgba`、`#rrggbb`、`#rrggbbaa`、`rgb(...)`、`rgba(...)`、`hsl(...)`、`hsla(...)`
 * 颜色归一化为小写 `#rrggbb`；格式非法或通道超范围时返回 `undefined`。
 */
export function normalizeHexColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined

  const trimmed = value.trim()
  if (!trimmed) return undefined

  const hexMatch = trimmed.match(HEX_COLOR_RE)
  if (hexMatch) {
    const hex = hexMatch[1].toLowerCase()
    if (hex.length === 3 || hex.length === 4)
      return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
    return `#${hex.slice(0, 6)}`
  }

  return parseRgbFunction(trimmed) ?? parseHslFunction(trimmed)
}

/** 将主题色归一化为小写 `#rrggbb`，非法值安全回退到默认主题色。 */
export function normalizeThemeColor(value: unknown, fallback = DEFAULT_THEME_COLOR): string {
  return (
    normalizeHexColor(value) ??
    (fallback === DEFAULT_THEME_COLOR
      ? DEFAULT_THEME_COLOR
      : (normalizeHexColor(fallback) ?? DEFAULT_THEME_COLOR))
  )
}

/**
 * 解析页面中的 CSS 颜色为 `#rrggbb`。
 * 优先走纯字符串解析，对命名色或 `oklch()` 等非常规 CSS 颜色在浏览器环境借助临时元素解析。
 */
export function resolveCssColorToHex(value: unknown): string | undefined {
  const direct = normalizeHexColor(value)
  if (direct) return direct

  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || NON_COLOR_KEYWORDS.has(trimmed.toLowerCase())) return undefined
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return undefined

  const probe = document.createElement('span')
  probe.style.color = ''
  probe.style.color = trimmed
  if (!probe.style.color) return undefined

  probe.style.position = 'fixed'
  probe.style.pointerEvents = 'none'
  probe.style.opacity = '0'
  const container = document.body ?? document.documentElement
  if (!container) return undefined

  container.appendChild(probe)
  const resolved = getComputedStyle(probe).color
  probe.remove()

  // 避免 transparent 等全透明计算结果被误归一化为纯黑 #000000。
  if (resolved === 'rgba(0, 0, 0, 0)' || resolved === 'transparent') return undefined
  return normalizeHexColor(resolved)
}
