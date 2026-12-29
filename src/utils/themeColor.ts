export const DEFAULT_THEME_COLOR = '#00a1d6'

/** 避免异常超长字符串触发不必要的解析开销。 */
const MAX_COLOR_INPUT_LENGTH = 256

const NON_COLOR_KEYWORDS = new Set([
  'transparent',
  'currentcolor',
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
])

const RGB_FUNC_NAMES = ['rgb', 'rgba'] as const
const HSL_FUNC_NAMES = ['hsl', 'hsla'] as const
const PLAIN_RGB_HSL_FUNC_NAMES = ['rgb', 'rgba', 'hsl', 'hsla'] as const

const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const UNSIGNED_CSS_NUMBER_RE = /^\+?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i
const UNSIGNED_CSS_PERCENT_RE = /^\+?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?%$/i
const HUE_RE = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)(deg|grad|rad|turn)?$/i
const NAMED_COLOR_CANDIDATE_RE = /^[a-z]{3,20}$/i
const MODERN_COLOR_FUNC_PREFIX_RE = /^(?:oklch|oklab|lab|lch|hwb|color|color-mix|rgba?|hsla?)\(/i

const canvasContextCache = new WeakMap<Document, CanvasRenderingContext2D | null>()

function toHexByte(channel: number): string {
  return Math.min(255, Math.max(0, Math.round(channel)))
    .toString(16)
    .padStart(2, '0')
}

function rgbToHex(r: number, g: number, b: number): string | undefined {
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return undefined
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`
}

function hasBalancedParentheses(value: string): boolean {
  let depth = 0
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth < 0) return false
    }
  }
  return depth === 0
}

/** 线性扫描提取单层函数参数，避免正则在缺失右括号与连续空白时发生回溯。 */
function extractSingleLevelFunctionArgs(
  value: string,
  names: readonly string[],
): string | undefined {
  if (!value.endsWith(')')) return undefined
  const openIndex = value.indexOf('(')
  if (openIndex <= 0) return undefined

  const fnName = value.slice(0, openIndex).toLowerCase()
  if (!names.includes(fnName)) return undefined

  const inner = value.slice(openIndex + 1, -1)
  if (inner.includes('(') || inner.includes(')')) return undefined
  return inner.trim()
}

function parseAlphaToken(token: string): number | undefined {
  // 全透明颜色（alpha === 0）统一拒绝，避免被错误归一化为不透明纯黑或丢失透明语义。
  if (UNSIGNED_CSS_PERCENT_RE.test(token)) {
    const pct = Number(token.slice(0, -1))
    return Number.isFinite(pct) && pct > 0 && pct <= 100 ? pct / 100 : undefined
  }
  if (UNSIGNED_CSS_NUMBER_RE.test(token)) {
    const num = Number(token)
    return Number.isFinite(num) && num > 0 && num <= 1 ? num : undefined
  }
  return undefined
}

function parseRgbChannel(token: string): { value: number; isPercent: boolean } | undefined {
  if (UNSIGNED_CSS_PERCENT_RE.test(token)) {
    const pct = Number(token.slice(0, -1))
    return Number.isFinite(pct) && pct >= 0 && pct <= 100
      ? { value: (pct / 100) * 255, isPercent: true }
      : undefined
  }
  if (UNSIGNED_CSS_NUMBER_RE.test(token)) {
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
  if (!inner) return undefined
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
  const inner = extractSingleLevelFunctionArgs(value, RGB_FUNC_NAMES)
  if (!inner) return undefined

  const parsed = splitFunctionalColorArgs(inner)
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

  if (!Number.isFinite(degrees)) return undefined
  const normalized = ((degrees % 360) + 360) % 360
  return Number.isFinite(normalized) ? normalized : undefined
}

function parseHslPercentOrNumber(token: string, allowUnitless: boolean): number | undefined {
  if (UNSIGNED_CSS_PERCENT_RE.test(token)) {
    const pct = Number(token.slice(0, -1))
    return Number.isFinite(pct) && pct >= 0 && pct <= 100 ? pct / 100 : undefined
  }
  if (allowUnitless && UNSIGNED_CSS_NUMBER_RE.test(token)) {
    const num = Number(token)
    return Number.isFinite(num) && num >= 0 && num <= 100 ? num / 100 : undefined
  }
  return undefined
}

function parseHslFunction(value: string): string | undefined {
  const inner = extractSingleLevelFunctionArgs(value, HSL_FUNC_NAMES)
  if (!inner) return undefined

  const parsed = splitFunctionalColorArgs(inner)
  if (!parsed) return undefined
  if (parsed.alpha !== undefined && parseAlphaToken(parsed.alpha) === undefined) return undefined

  const h = parseHueDegrees(parsed.channels[0])
  // CSS Color 4 空格语法允许 S/L 省略百分号（如 hsl(120 100 50)），传统逗号语法仍要求百分号。
  const allowUnitless = !parsed.isCommaSyntax
  const s = parseHslPercentOrNumber(parsed.channels[1], allowUnitless)
  const l = parseHslPercentOrNumber(parsed.channels[2], allowUnitless)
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

function getCanvasContext(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
  if (canvasContextCache.has(document)) return canvasContextCache.get(document) ?? null

  let ctx: CanvasRenderingContext2D | null = null
  try {
    const canvas = document.createElement('canvas')
    if (canvas && typeof canvas.getContext === 'function') {
      canvas.width = 1
      canvas.height = 1
      ctx = canvas.getContext('2d', { willReadFrequently: true })
    }
  } catch {
    ctx = null
  }

  canvasContextCache.set(document, ctx)
  return ctx
}

function resolveWithCanvas(trimmed: string): { supported: boolean; value: string | undefined } {
  const ctx = getCanvasContext()
  if (!ctx) return { supported: false, value: undefined }

  // 使用双哨兵判断浏览器是否接受该 CSS 颜色，避免受宿主页面 CSS / !important 干扰。
  ctx.fillStyle = '#010203'
  ctx.fillStyle = trimmed
  let serialized = ctx.fillStyle
  if (serialized === '#010203') {
    ctx.fillStyle = '#040506'
    ctx.fillStyle = trimmed
    serialized = ctx.fillStyle
    if (serialized === '#040506') return { supported: true, value: undefined }
  }

  if (typeof serialized === 'string') {
    const directHex = normalizeHexColor(serialized)
    if (directHex) return { supported: true, value: directHex }
    if (serialized.toLowerCase().startsWith('rgba(') || serialized === 'transparent')
      return { supported: true, value: undefined }
  }

  // 对 oklch()/lab()/color(display-p3 ...) 等非 #rrggbb/rgba 序列化的现代颜色，用 1x1 离屏画布换算为 sRGB。
  if (
    typeof ctx.clearRect === 'function' &&
    typeof ctx.fillRect === 'function' &&
    typeof ctx.getImageData === 'function'
  ) {
    try {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
      if (a === 0) return { supported: true, value: undefined }
      return { supported: true, value: rgbToHex(r, g, b) }
    } catch {
      return { supported: true, value: undefined }
    }
  }

  return { supported: true, value: undefined }
}

function resolveWithDomProbe(trimmed: string): { supported: boolean; value: string | undefined } {
  if (
    typeof document === 'undefined' ||
    typeof document.createElement !== 'function' ||
    typeof getComputedStyle !== 'function'
  )
    return { supported: false, value: undefined }

  const container = document.body ?? document.documentElement
  if (!container || typeof container.appendChild !== 'function')
    return { supported: false, value: undefined }

  const probe = document.createElement('span')
  if (typeof probe.style.setProperty === 'function') {
    probe.style.setProperty('color', trimmed, 'important')
  } else {
    probe.style.color = ''
    probe.style.color = trimmed
  }
  const applied =
    typeof probe.style.getPropertyValue === 'function'
      ? probe.style.getPropertyValue('color')
      : probe.style.color
  if (!applied) return { supported: true, value: undefined }

  probe.style.position = 'fixed'
  probe.style.pointerEvents = 'none'
  probe.style.opacity = '0'

  let resolved = ''
  try {
    container.appendChild(probe)
    resolved = getComputedStyle(probe).color
  } finally {
    probe.remove()
  }

  return { supported: true, value: normalizeHexColor(resolved) }
}

function isPotentialOfflineCssColor(trimmed: string): boolean {
  if (NAMED_COLOR_CANDIDATE_RE.test(trimmed)) return true
  return (
    trimmed.endsWith(')') &&
    MODERN_COLOR_FUNC_PREFIX_RE.test(trimmed) &&
    hasBalancedParentheses(trimmed)
  )
}

function resolveCssColorDetailed(value: unknown): {
  hex: string | undefined
  definitelyInvalid: boolean
} {
  if (typeof value !== 'string' || value.length > MAX_COLOR_INPUT_LENGTH)
    return { hex: undefined, definitelyInvalid: true }

  const trimmed = value.trim()
  if (!trimmed) return { hex: undefined, definitelyInvalid: true }

  const direct = normalizeHexColor(trimmed)
  if (direct) return { hex: direct, definitelyInvalid: false }

  if (NON_COLOR_KEYWORDS.has(trimmed.toLowerCase()) || trimmed.startsWith('#'))
    return { hex: undefined, definitelyInvalid: true }

  // 单层纯 rgb()/rgba()/hsl()/hsla()（非 CSS Color 5 relative `from` 语法）在上面已严格校验，
  // 失败即表示越界、全透明或语法非法，不交由浏览器做越界夹紧。
  const plainRgbHslArgs = extractSingleLevelFunctionArgs(trimmed, PLAIN_RGB_HSL_FUNC_NAMES)
  if (plainRgbHslArgs !== undefined && !/\bfrom\b/i.test(plainRgbHslArgs))
    return { hex: undefined, definitelyInvalid: true }

  if ((trimmed.includes('(') || trimmed.includes(')')) && !hasBalancedParentheses(trimmed))
    return { hex: undefined, definitelyInvalid: true }

  const canvasResult = resolveWithCanvas(trimmed)
  if (canvasResult.supported)
    return { hex: canvasResult.value, definitelyInvalid: canvasResult.value === undefined }

  const domResult = resolveWithDomProbe(trimmed)
  if (domResult.supported)
    return { hex: domResult.value, definitelyInvalid: domResult.value === undefined }

  return {
    hex: undefined,
    definitelyInvalid: !isPotentialOfflineCssColor(trimmed),
  }
}

/**
 * 将合法的 `#rgb`、`#rgba`、`#rrggbb`、`#rrggbbaa`、`rgb(...)`、`rgba(...)`、`hsl(...)`、`hsla(...)`
 * 颜色归一化为小写 `#rrggbb`；格式非法、通道越界、角度溢出或全透明（alpha === 0）时返回 `undefined`。
 * 半透明颜色（0 < alpha <= 1）会保留 RGB 通道并丢弃透明度。
 */
export function normalizeHexColor(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > MAX_COLOR_INPUT_LENGTH) return undefined

  const trimmed = value.trim()
  if (!trimmed) return undefined

  const hexMatch = trimmed.match(HEX_COLOR_RE)
  if (hexMatch) {
    const hex = hexMatch[1].toLowerCase()
    if (hex.length === 3) return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
    if (hex.length === 4) {
      if (hex[3] === '0') return undefined
      return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
    }
    if (hex.length === 8 && hex.slice(6) === '00') return undefined
    return `#${hex.slice(0, 6)}`
  }

  return parseRgbFunction(trimmed) ?? parseHslFunction(trimmed)
}

/**
 * 解析 CSS 颜色为小写 `#rrggbb`。
 * 优先走无 DOM 的纯字符串解析；在浏览器环境中，对命名色、现代广色域颜色等通过离屏 Canvas
 * （不受宿主页面 `!important` 样式影响）或临时 DOM 元素兜底解析，并统一拒绝全透明颜色。
 */
export function resolveCssColorToHex(value: unknown): string | undefined {
  return resolveCssColorDetailed(value).hex
}

/** 将主题色归一化为小写 `#rrggbb`，无法解析或非法值安全回退到默认主题色。 */
export function normalizeThemeColor(value: unknown, fallback = DEFAULT_THEME_COLOR): string {
  return (
    resolveCssColorToHex(value) ??
    (fallback === DEFAULT_THEME_COLOR
      ? DEFAULT_THEME_COLOR
      : (resolveCssColorToHex(fallback) ?? DEFAULT_THEME_COLOR))
  )
}

/**
 * 存储迁移专用：
 * - 能解析为合法颜色时统一归一化为 `#rrggbb`（含浏览器环境下的命名色与现代 CSS 颜色）；
 * - 确认非法、越界或全透明时回退默认主题色；
 * - 仅在无浏览器解析能力（如离线/无 DOM 环境）且输入可能是合法的命名色或现代 CSS 颜色时，
 *   保留原值避免不可逆覆盖为默认色。
 */
export function normalizeStoredThemeColor(value: unknown, fallback = DEFAULT_THEME_COLOR): string {
  const fallbackHex =
    fallback === DEFAULT_THEME_COLOR
      ? DEFAULT_THEME_COLOR
      : (resolveCssColorToHex(fallback) ?? DEFAULT_THEME_COLOR)

  const result = resolveCssColorDetailed(value)
  if (result.hex) return result.hex
  if (!result.definitelyInvalid && typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed) return trimmed
  }
  return fallbackHex
}
