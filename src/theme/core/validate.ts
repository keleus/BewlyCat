import { isHexColor, normalizeHexColor } from './color'
import type {
  BaseStyle,
  ColorLayer,
  Result,
  ShadowLevel,
  ThemeBilibiliPatch,
  ThemeBilibiliStyle,
  ThemeBooleanControl,
  ThemeBuiltinColorControlTarget,
  ThemeBuiltinNumericControlTarget,
  ThemeColorControl,
  ThemeColorControlTarget,
  ThemeControlDefinition,
  ThemeControlScope,
  ThemeControlValues,
  ThemeDock,
  ThemeError,
  ThemeGlass,
  ThemeManifest,
  ThemeNumberControl,
  ThemeNumberUnit,
  ThemeNumericControlTarget,
  ThemePalette,
  ThemeRadii,
  ThemeSegment,
  ThemeSelectControl,
  ThemeSelectControlOption,
  ThemeTopBar,
  ThemeV1,
  ThemeVariant,
  ThemeVariantPatch,
  VideoPageSurfaceStyleOption,
  WallpaperOverlay,
  WallpaperOverlayStop,
} from './types'

export const THEME_SCHEMA_VERSION = 1
export const TOP_BAR_CURVE_SAMPLES = 16
export const MAX_THEME_CONTROLS = 24
export const MAX_CONTROL_OPTIONS = 8
export const MAX_COLOR_PRESETS = 12
export const MAX_CUSTOM_VARS = 32
export const MAX_PATCH_CUSTOM_VARS = 16
export const MAX_BILIBILI_CSS_BYTES = 64 * 1024 // 64 KiB

const THEME_ID_RE = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/
const THEME_VERSION_RE = /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/
const CONTROL_ID_RE = /^[a-z][a-z0-9-]{0,31}$/
const CONTROL_OPTION_VALUE_RE = /^[a-zA-Z0-9_-]{1,32}$/
const CUSTOM_CSS_VAR_NAME_RE = /^--theme-[a-z][a-z0-9-]{0,47}$/
const CUSTOM_CSS_VAR_TARGET_RE = /^cssVar:(--theme-[a-z][a-z0-9-]{0,47})$/
const SAFE_SVG_FRAGMENT_RE = /^#[a-zA-Z0-9_-]+$/
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml)(?:;[a-z0-9=+-]+)*,/i

const utf8ByteCounter = new TextEncoder()

export function extractCustomCssVarFromTarget(target: string): string | null {
  const match = CUSTOM_CSS_VAR_TARGET_RE.exec(target)
  return match ? match[1] : null
}

function hasDisallowedTextChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x061c ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      return true
    }
  }
  return false
}

function hasDisallowedCssChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (
      (code <= 0x1f && code !== 0x09 && code !== 0x0a && code !== 0x0c && code !== 0x0d) ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x061c ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      return true
    }
  }
  return false
}

/** 去除 CSS 注释并解码反斜杠转义，仅用于安全边界扫描，避免 @\69 mport / u\72 l() 绕过。 */
function normalizeCssForSecurityScan(css: string): string {
  const withoutComments = css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ')
  const decoded = withoutComments
    .replace(/\\([0-9a-fA-F]{1,6})[\t\n\f\r ]?/g, (_match, hex: string) => {
      const cp = Number.parseInt(hex, 16)
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff) return ' '
      try {
        return String.fromCodePoint(cp)
      } catch {
        return ' '
      }
    })
    .replace(/\\([^\n\r\f0-9a-fA-F])/g, '$1')
  return decoded.toLowerCase()
}

function isSafeCssUrlTarget(rawArg: string): boolean {
  let trimmed = rawArg.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim()
  }
  if (!trimmed) return true
  if (SAFE_SVG_FRAGMENT_RE.test(trimmed)) return true
  if (!SAFE_DATA_IMAGE_RE.test(trimmed)) return false
  let decodedPayload = trimmed
  try {
    decodedPayload = decodeURIComponent(trimmed)
  } catch {
    // 保留原始文本继续检查
  }
  if (/<script|javascript:|vbscript:|http:|https:|\/\/|foreignobject/i.test(decodedPayload)) {
    return false
  }
  return true
}

function findDisallowedCssReason(rawCss: string): string | null {
  const normalized = normalizeCssForSecurityScan(rawCss)
  if (rawCss.toLowerCase().includes('</style') || normalized.includes('</style')) {
    return 'CSS 不得包含 </style 闭合标签'
  }
  if (/@import\b/.test(normalized)) {
    return 'CSS 不得使用 @import 引入外部样式表'
  }
  if (/\bexpression\s*\(/.test(normalized)) {
    return 'CSS 不得包含 expression() 动态表达式'
  }
  if (/(?:-moz-binding|behavior)\s*:/.test(normalized)) {
    return 'CSS 不得包含 behavior 或 -moz-binding 行为绑定'
  }
  if (/(?:java|vb)script\s*:/.test(normalized)) {
    return 'CSS 不得包含脚本协议'
  }

  // 检查所有 url(...) / src(...) 参数，仅允许本地 SVG 片段 #id 或纯图像 data: URI
  const urlCallRe = /\b(?:url|src)\s*\(([^)]*)\)/g
  let urlMatch: RegExpExecArray | null
  while ((urlMatch = urlCallRe.exec(normalized)) !== null) {
    if (!isSafeCssUrlTarget(urlMatch[1] ?? '')) {
      return 'CSS 中的 url() 禁止加载外部链接或站内网络路径（仅允许 #片段 或纯图像 data: URI）'
    }
  }

  // 检查 image-set(...) 内可能直接写引号字符串的地址
  const imageSetRe = /\bimage-set\s*\(([^)]*)\)/g
  let setMatch: RegExpExecArray | null
  while ((setMatch = imageSetRe.exec(normalized)) !== null) {
    const body = setMatch[1] ?? ''
    const quotedRe = /(['"])((?:\\.|(?!\1).)*)\1/g
    let quoteMatch: RegExpExecArray | null
    while ((quoteMatch = quotedRe.exec(body)) !== null) {
      if (!isSafeCssUrlTarget(quoteMatch[2] ?? '')) {
        return 'CSS 中的 image-set() 禁止引用外部网络地址'
      }
    }
  }

  return null
}

const VALID_BASE_STYLES: ReadonlySet<string> = new Set<BaseStyle>(['classic', 'flat'])
const VALID_SHADOW_LEVELS: ReadonlySet<string> = new Set<ShadowLevel>(['off', 'soft', 'normal'])
const VALID_VIDEO_PAGE_SURFACES: ReadonlySet<string> = new Set<VideoPageSurfaceStyleOption>([
  'seamless',
  'card',
])
const VALID_CUSTOM_NUMBER_UNITS: ReadonlySet<string> = new Set<ThemeNumberUnit>([
  'px',
  '%',
  'deg',
  'rem',
  'em',
  'ms',
  '',
])
const VALID_CONTROL_SCOPES: ReadonlySet<string> = new Set<ThemeControlScope>([
  'both',
  'light',
  'dark',
])

export const THEME_NUMERIC_CONTROL_BOUNDS: Record<
  ThemeBuiltinNumericControlTarget,
  { min: number; max: number; unit: 'px' | '%' | 'deg' }
> = {
  'glass.blurPx': { min: 0, max: 20, unit: 'px' },
  'glass.saturationPct': { min: 100, max: 200, unit: '%' },
  'palette.surface.opacityPct': { min: 0, max: 100, unit: '%' },
  'palette.border.opacityPct': { min: 0, max: 100, unit: '%' },
  'radii.cardPx': { min: 0, max: 24, unit: 'px' },
  'radii.controlPx': { min: 0, max: 16, unit: 'px' },
  'radii.segmentPx': { min: 0, max: 16, unit: 'px' },
  'radii.selectionPx': { min: 0, max: 16, unit: 'px' },
  'topBar.blurPx': { min: 0, max: 20, unit: 'px' },
  'topBar.opacityPct': { min: 0, max: 100, unit: '%' },
  'topBar.edge.opacityPct': { min: 0, max: 100, unit: '%' },
  'topBar.scrollDistancePx': { min: 1, max: 320, unit: 'px' },
  'segment.track.opacityPct': { min: 0, max: 100, unit: '%' },
  'segment.selection.opacityPct': { min: 0, max: 100, unit: '%' },
  'dock.track.opacityPct': { min: 0, max: 100, unit: '%' },
  'dock.selection.opacityPct': { min: 0, max: 100, unit: '%' },
  'wallpaperOverlay.blurPx': { min: 0, max: 20, unit: 'px' },
  'wallpaperOverlay.opacityPct': { min: 0, max: 100, unit: '%' },
  'wallpaperOverlay.angleDeg': { min: 0, max: 359, unit: 'deg' },
  'bilibili.line.opacityPct': { min: 0, max: 100, unit: '%' },
  'bilibili.playerRadiusPx': { min: 0, max: 24, unit: 'px' },
  'bilibili.commentSurface.opacityPct': { min: 0, max: 100, unit: '%' },
  'bilibili.videoPanelOpacityPct': { min: 0, max: 100, unit: '%' },
  'bilibili.videoControlOpacityPct': { min: 0, max: 100, unit: '%' },
}

const VALID_COLOR_CONTROL_TARGETS: ReadonlySet<string> = new Set<ThemeBuiltinColorControlTarget>([
  'palette.accent',
  'palette.canvas',
  'palette.text',
  'palette.secondary',
  'palette.surface.color',
  'palette.border.color',
  'topBar.tint',
  'topBar.foreground',
  'topBar.edge.color',
  'segment.track.color',
  'segment.selection.color',
  'segment.text',
  'segment.selectedText',
  'dock.track.color',
  'dock.selection.color',
  'bilibili.pageBg',
  'bilibili.cardBg',
  'bilibili.floatBg',
  'bilibili.text',
  'bilibili.secondaryText',
  'bilibili.line.color',
  'bilibili.brandAccent',
  'bilibili.playerAccent',
  'bilibili.commentSurface.color',
])

export interface ValidateThemeOptions {
  /** 仅插件内部加载内置主题时允许 `builtin.*` 命名空间。 */
  allowBuiltinNamespace?: boolean
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function rejectUnknownKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  basePath: string,
  errors: ThemeError[],
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      errors.push({
        code: 'INVALID_FIELD',
        path: basePath ? `${basePath}.${key}` : key,
        detail: `未知字段 "${key}"`,
        params: { key },
      })
    }
  }
}

function readInteger(
  value: unknown,
  min: number,
  max: number,
  path: string,
  errors: ThemeError[],
): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    errors.push({
      code: 'INVALID_FIELD',
      path,
      detail: `需为 ${min} 至 ${max} 的整数`,
      params: { min, max },
    })
    return undefined
  }
  return value
}

function readHex(value: unknown, path: string, errors: ThemeError[]): string | undefined {
  if (!isHexColor(value)) {
    errors.push({
      code: 'INVALID_FIELD',
      path,
      detail: '需为 #RRGGBB 格式的十六进制颜色',
    })
    return undefined
  }
  return normalizeHexColor(value)
}

function readSafeText(
  value: unknown,
  minLen: number,
  maxLen: number,
  path: string,
  errors: ThemeError[],
): string | undefined {
  if (typeof value !== 'string') {
    errors.push({
      code: 'INVALID_FIELD',
      path,
      detail: '需为非空纯文本字符串',
    })
    return undefined
  }
  if (value.length < minLen || value.length > maxLen) {
    errors.push({
      code: 'INVALID_FIELD',
      path,
      detail: `长度需为 ${minLen} 至 ${maxLen} 个字符`,
      params: { min: minLen, max: maxLen },
    })
    return undefined
  }
  if (value.trim().length === 0) {
    errors.push({
      code: 'INVALID_FIELD',
      path,
      detail: '去首尾空白后不能为空',
    })
    return undefined
  }
  if (hasDisallowedTextChar(value)) {
    errors.push({
      code: 'INVALID_FIELD',
      path,
      detail: '不得包含控制字符或双向文本控制符',
    })
    return undefined
  }
  return value.trim()
}

const COLOR_LAYER_KEYS = new Set(['color', 'opacityPct'])

function readColorLayer(
  value: unknown,
  path: string,
  errors: ThemeError[],
  minOpacity = 0,
  maxOpacity = 100,
): ColorLayer | undefined {
  if (!isPlainObject(value)) {
    errors.push({ code: 'INVALID_FIELD', path, detail: '需为包含 color 与 opacityPct 的对象' })
    return undefined
  }
  rejectUnknownKeys(value, COLOR_LAYER_KEYS, path, errors)
  const color = readHex(value.color, `${path}.color`, errors)
  const opacityPct = readInteger(
    value.opacityPct,
    minOpacity,
    maxOpacity,
    `${path}.opacityPct`,
    errors,
  )
  if (color === undefined || opacityPct === undefined) return undefined
  return { color, opacityPct }
}

function readPartialColorLayer(
  value: unknown,
  path: string,
  errors: ThemeError[],
  minOpacity = 0,
  maxOpacity = 100,
): Partial<ColorLayer> | undefined {
  if (!isPlainObject(value)) {
    errors.push({ code: 'INVALID_FIELD', path, detail: '需为色层补丁对象' })
    return undefined
  }
  rejectUnknownKeys(value, COLOR_LAYER_KEYS, path, errors)
  const result: Partial<ColorLayer> = {}
  if ('color' in value) {
    const color = readHex(value.color, `${path}.color`, errors)
    if (color !== undefined) result.color = color
  }
  if ('opacityPct' in value) {
    const opacityPct = readInteger(
      value.opacityPct,
      minOpacity,
      maxOpacity,
      `${path}.opacityPct`,
      errors,
    )
    if (opacityPct !== undefined) result.opacityPct = opacityPct
  }
  if (Object.keys(result).length === 0) {
    errors.push({ code: 'INVALID_FIELD', path, detail: '色层补丁至少需包含一项有效字段' })
    return undefined
  }
  return result
}

function readCurveArray(value: unknown, path: string, errors: ThemeError[]): number[] | undefined {
  if (!Array.isArray(value) || value.length !== TOP_BAR_CURVE_SAMPLES) {
    errors.push({
      code: 'INVALID_GEOMETRY',
      path,
      detail: `曲线数组长度必须恰好为 ${TOP_BAR_CURVE_SAMPLES}`,
      params: { expected: TOP_BAR_CURVE_SAMPLES },
    })
    return undefined
  }
  const result: number[] = []
  let valid = true
  for (let i = 0; i < value.length; i++) {
    const n = readInteger(value[i], 0, 100, `${path}[${i}]`, errors)
    if (n === undefined) valid = false
    else result.push(n)
  }
  return valid ? result : undefined
}

const PATCH_ROOT_KEYS = new Set([
  'shadow',
  'glass',
  'radii',
  'palette',
  'topBar',
  'segment',
  'dock',
  'wallpaperOverlay',
  'bilibili',
  'customVars',
])
const PATCH_GLASS_KEYS = new Set(['blurPx', 'saturationPct'])
const PATCH_RADII_KEYS = new Set(['cardPx', 'controlPx', 'segmentPx', 'selectionPx'])
const PATCH_PALETTE_KEYS = new Set(['accent', 'canvas', 'text', 'secondary', 'surface', 'border'])
const PATCH_TOP_BAR_KEYS = new Set([
  'tint',
  'foreground',
  'blurPx',
  'edge',
  'atTopPct',
  'scrolledPct',
  'scrollDistancePx',
])
const PATCH_SEGMENT_KEYS = new Set(['track', 'selection', 'text', 'selectedText'])
const PATCH_DOCK_KEYS = new Set(['track', 'selection'])
const BILIBILI_STYLE_KEYS = new Set([
  'pageBg',
  'cardBg',
  'floatBg',
  'text',
  'secondaryText',
  'line',
  'brandAccent',
  'playerAccent',
  'playerRadiusPx',
  'roundedPlayer',
  'videoPageSurface',
  'videoPanelOpacityPct',
  'videoControlOpacityPct',
  'commentSurface',
])

function readCustomVars(
  value: unknown,
  path: string,
  maxEntries: number,
  errors: ThemeError[],
): Record<string, string> | undefined {
  if (!isPlainObject(value)) {
    errors.push({ code: 'INVALID_FIELD', path, detail: 'customVars 必须为键值对象' })
    return undefined
  }
  const entries = Object.entries(value)
  if (entries.length > maxEntries) {
    errors.push({
      code: 'INVALID_GEOMETRY',
      path,
      detail: `自定义样式变量最多 ${maxEntries} 项`,
      params: { max: maxEntries },
    })
    return undefined
  }
  const result: Record<string, string> = {}
  for (const [key, rawVal] of entries) {
    const itemPath = `${path}.${key}`
    if (!CUSTOM_CSS_VAR_NAME_RE.test(key)) {
      errors.push({
        code: 'INVALID_FIELD',
        path: itemPath,
        detail: '自定义样式变量名必须以 --theme- 开头，仅含小写字母、数字与连字符',
      })
      continue
    }
    const textVal = readSafeText(rawVal, 1, 128, itemPath, errors)
    if (textVal === undefined) continue
    if (/[;{}]/.test(textVal)) {
      errors.push({
        code: 'INVALID_FIELD',
        path: itemPath,
        detail: '自定义样式变量值不得包含分号或花括号',
      })
      continue
    }
    const disallowedReason = findDisallowedCssReason(textVal)
    if (disallowedReason) {
      errors.push({ code: 'INVALID_FIELD', path: itemPath, detail: disallowedReason })
      continue
    }
    result[key] = textVal
  }
  return Object.keys(result).length > 0 ? result : undefined
}

function readBilibiliStyle(
  value: unknown,
  path: string,
  errors: ThemeError[],
): ThemeBilibiliStyle | undefined {
  if (!isPlainObject(value)) {
    errors.push({ code: 'INVALID_FIELD', path, detail: 'bilibili 必须为对象' })
    return undefined
  }
  rejectUnknownKeys(value, BILIBILI_STYLE_KEYS, path, errors)
  const bili: ThemeBilibiliStyle = {}
  if ('pageBg' in value && value.pageBg !== undefined) {
    const v = readHex(value.pageBg, `${path}.pageBg`, errors)
    if (v !== undefined) bili.pageBg = v
  }
  if ('cardBg' in value && value.cardBg !== undefined) {
    const v = readHex(value.cardBg, `${path}.cardBg`, errors)
    if (v !== undefined) bili.cardBg = v
  }
  if ('floatBg' in value && value.floatBg !== undefined) {
    const v = readHex(value.floatBg, `${path}.floatBg`, errors)
    if (v !== undefined) bili.floatBg = v
  }
  if ('text' in value && value.text !== undefined) {
    const v = readHex(value.text, `${path}.text`, errors)
    if (v !== undefined) bili.text = v
  }
  if ('secondaryText' in value && value.secondaryText !== undefined) {
    const v = readHex(value.secondaryText, `${path}.secondaryText`, errors)
    if (v !== undefined) bili.secondaryText = v
  }
  if ('line' in value && value.line !== undefined) {
    const v = readColorLayer(value.line, `${path}.line`, errors, 0, 100)
    if (v !== undefined) bili.line = v
  }
  if ('brandAccent' in value && value.brandAccent !== undefined) {
    const v = readHex(value.brandAccent, `${path}.brandAccent`, errors)
    if (v !== undefined) bili.brandAccent = v
  }
  if ('playerAccent' in value && value.playerAccent !== undefined) {
    const v = readHex(value.playerAccent, `${path}.playerAccent`, errors)
    if (v !== undefined) bili.playerAccent = v
  }
  if ('playerRadiusPx' in value && value.playerRadiusPx !== undefined) {
    const v = readInteger(value.playerRadiusPx, 0, 24, `${path}.playerRadiusPx`, errors)
    if (v !== undefined) bili.playerRadiusPx = v
  }
  if ('roundedPlayer' in value && value.roundedPlayer !== undefined) {
    if (typeof value.roundedPlayer === 'boolean') {
      bili.roundedPlayer = value.roundedPlayer
    } else {
      errors.push({ code: 'INVALID_FIELD', path: `${path}.roundedPlayer`, detail: '需为布尔值' })
    }
  }
  if ('videoPageSurface' in value && value.videoPageSurface !== undefined) {
    if (
      typeof value.videoPageSurface === 'string' &&
      VALID_VIDEO_PAGE_SURFACES.has(value.videoPageSurface)
    ) {
      bili.videoPageSurface = value.videoPageSurface as VideoPageSurfaceStyleOption
    } else {
      errors.push({
        code: 'INVALID_FIELD',
        path: `${path}.videoPageSurface`,
        detail: '需为 seamless 或 card',
      })
    }
  }
  if ('videoPanelOpacityPct' in value && value.videoPanelOpacityPct !== undefined) {
    const v = readInteger(
      value.videoPanelOpacityPct,
      0,
      100,
      `${path}.videoPanelOpacityPct`,
      errors,
    )
    if (v !== undefined) bili.videoPanelOpacityPct = v
  }
  if ('videoControlOpacityPct' in value && value.videoControlOpacityPct !== undefined) {
    const v = readInteger(
      value.videoControlOpacityPct,
      0,
      100,
      `${path}.videoControlOpacityPct`,
      errors,
    )
    if (v !== undefined) bili.videoControlOpacityPct = v
  }
  if ('commentSurface' in value && value.commentSurface !== undefined) {
    const v = readColorLayer(value.commentSurface, `${path}.commentSurface`, errors, 0, 100)
    if (v !== undefined) bili.commentSurface = v
  }
  return Object.keys(bili).length > 0 ? bili : undefined
}

function readBilibiliPatch(
  value: unknown,
  path: string,
  errors: ThemeError[],
): ThemeBilibiliPatch | undefined {
  if (!isPlainObject(value)) {
    errors.push({ code: 'INVALID_FIELD', path, detail: 'bilibili 补丁必须为对象' })
    return undefined
  }
  rejectUnknownKeys(value, BILIBILI_STYLE_KEYS, path, errors)
  const bili: ThemeBilibiliPatch = {}
  if ('pageBg' in value) {
    const v = readHex(value.pageBg, `${path}.pageBg`, errors)
    if (v !== undefined) bili.pageBg = v
  }
  if ('cardBg' in value) {
    const v = readHex(value.cardBg, `${path}.cardBg`, errors)
    if (v !== undefined) bili.cardBg = v
  }
  if ('floatBg' in value) {
    const v = readHex(value.floatBg, `${path}.floatBg`, errors)
    if (v !== undefined) bili.floatBg = v
  }
  if ('text' in value) {
    const v = readHex(value.text, `${path}.text`, errors)
    if (v !== undefined) bili.text = v
  }
  if ('secondaryText' in value) {
    const v = readHex(value.secondaryText, `${path}.secondaryText`, errors)
    if (v !== undefined) bili.secondaryText = v
  }
  if ('line' in value) {
    const v = readPartialColorLayer(value.line, `${path}.line`, errors, 0, 100)
    if (v !== undefined) bili.line = v
  }
  if ('brandAccent' in value) {
    const v = readHex(value.brandAccent, `${path}.brandAccent`, errors)
    if (v !== undefined) bili.brandAccent = v
  }
  if ('playerAccent' in value) {
    const v = readHex(value.playerAccent, `${path}.playerAccent`, errors)
    if (v !== undefined) bili.playerAccent = v
  }
  if ('playerRadiusPx' in value) {
    const v = readInteger(value.playerRadiusPx, 0, 24, `${path}.playerRadiusPx`, errors)
    if (v !== undefined) bili.playerRadiusPx = v
  }
  if ('roundedPlayer' in value) {
    if (typeof value.roundedPlayer === 'boolean') {
      bili.roundedPlayer = value.roundedPlayer
    } else {
      errors.push({ code: 'INVALID_FIELD', path: `${path}.roundedPlayer`, detail: '需为布尔值' })
    }
  }
  if ('videoPageSurface' in value) {
    if (
      typeof value.videoPageSurface === 'string' &&
      VALID_VIDEO_PAGE_SURFACES.has(value.videoPageSurface)
    ) {
      bili.videoPageSurface = value.videoPageSurface as VideoPageSurfaceStyleOption
    } else {
      errors.push({
        code: 'INVALID_FIELD',
        path: `${path}.videoPageSurface`,
        detail: '需为 seamless 或 card',
      })
    }
  }
  if ('videoPanelOpacityPct' in value) {
    const v = readInteger(
      value.videoPanelOpacityPct,
      0,
      100,
      `${path}.videoPanelOpacityPct`,
      errors,
    )
    if (v !== undefined) bili.videoPanelOpacityPct = v
  }
  if ('videoControlOpacityPct' in value) {
    const v = readInteger(
      value.videoControlOpacityPct,
      0,
      100,
      `${path}.videoControlOpacityPct`,
      errors,
    )
    if (v !== undefined) bili.videoControlOpacityPct = v
  }
  if ('commentSurface' in value) {
    const v = readPartialColorLayer(value.commentSurface, `${path}.commentSurface`, errors, 0, 100)
    if (v !== undefined) bili.commentSurface = v
  }
  return Object.keys(bili).length > 0 ? bili : undefined
}

function readBilibiliCss(value: unknown, path: string, errors: ThemeError[]): string | undefined {
  if (typeof value !== 'string') {
    errors.push({ code: 'INVALID_FIELD', path, detail: 'bilibili.css 必须为 UTF-8 文本' })
    return undefined
  }
  if (utf8ByteCounter.encode(value).byteLength > MAX_BILIBILI_CSS_BYTES) {
    errors.push({
      code: 'SIZE_LIMIT',
      path,
      detail: 'bilibili.css 体积超出 64 KiB 上限',
    })
    return undefined
  }
  if (hasDisallowedCssChar(value)) {
    errors.push({
      code: 'INVALID_FIELD',
      path,
      detail: 'bilibili.css 不得包含控制字符或双向文本控制符',
    })
    return undefined
  }
  const disallowedReason = findDisallowedCssReason(value)
  if (disallowedReason) {
    errors.push({ code: 'INVALID_FIELD', path, detail: disallowedReason })
    return undefined
  }
  return value.trim().length > 0 ? value : undefined
}

function readVariantPatch(
  value: unknown,
  path: string,
  errors: ThemeError[],
): ThemeVariantPatch | undefined {
  if (!isPlainObject(value)) {
    errors.push({ code: 'INVALID_FIELD', path, detail: '补丁必须为对象' })
    return undefined
  }
  rejectUnknownKeys(value, PATCH_ROOT_KEYS, path, errors)
  const patch: ThemeVariantPatch = {}

  if ('shadow' in value) {
    if (typeof value.shadow === 'string' && VALID_SHADOW_LEVELS.has(value.shadow)) {
      patch.shadow = value.shadow as ShadowLevel
    } else {
      errors.push({
        code: 'INVALID_FIELD',
        path: `${path}.shadow`,
        detail: '需为 off、soft 或 normal',
      })
    }
  }

  if ('glass' in value) {
    const gPath = `${path}.glass`
    if (!isPlainObject(value.glass)) {
      errors.push({ code: 'INVALID_FIELD', path: gPath, detail: '需为对象' })
    } else {
      rejectUnknownKeys(value.glass, PATCH_GLASS_KEYS, gPath, errors)
      const glass: Partial<ThemeGlass> = {}
      if ('blurPx' in value.glass) {
        const blurPx = readInteger(value.glass.blurPx, 0, 20, `${gPath}.blurPx`, errors)
        if (blurPx !== undefined) glass.blurPx = blurPx
      }
      if ('saturationPct' in value.glass) {
        const sat = readInteger(
          value.glass.saturationPct,
          100,
          200,
          `${gPath}.saturationPct`,
          errors,
        )
        if (sat !== undefined) glass.saturationPct = sat
      }
      if (Object.keys(glass).length > 0) patch.glass = glass
    }
  }

  if ('radii' in value) {
    const rPath = `${path}.radii`
    if (!isPlainObject(value.radii)) {
      errors.push({ code: 'INVALID_FIELD', path: rPath, detail: '需为对象' })
    } else {
      rejectUnknownKeys(value.radii, PATCH_RADII_KEYS, rPath, errors)
      const radii: Partial<ThemeRadii> = {}
      if ('cardPx' in value.radii) {
        const v = readInteger(value.radii.cardPx, 0, 24, `${rPath}.cardPx`, errors)
        if (v !== undefined) radii.cardPx = v
      }
      if ('controlPx' in value.radii) {
        const v = readInteger(value.radii.controlPx, 0, 16, `${rPath}.controlPx`, errors)
        if (v !== undefined) radii.controlPx = v
      }
      if ('segmentPx' in value.radii) {
        const v = readInteger(value.radii.segmentPx, 0, 16, `${rPath}.segmentPx`, errors)
        if (v !== undefined) radii.segmentPx = v
      }
      if ('selectionPx' in value.radii) {
        const v = readInteger(value.radii.selectionPx, 0, 16, `${rPath}.selectionPx`, errors)
        if (v !== undefined) radii.selectionPx = v
      }
      if (
        radii.segmentPx !== undefined &&
        radii.selectionPx !== undefined &&
        radii.selectionPx > radii.segmentPx
      ) {
        errors.push({
          code: 'INVALID_GEOMETRY',
          path: `${rPath}.selectionPx`,
          detail: '选中项圆角不得超过外框圆角（segmentPx）',
        })
      } else if (Object.keys(radii).length > 0) {
        patch.radii = radii
      }
    }
  }

  if ('palette' in value) {
    const pPath = `${path}.palette`
    if (!isPlainObject(value.palette)) {
      errors.push({ code: 'INVALID_FIELD', path: pPath, detail: '需为对象' })
    } else {
      rejectUnknownKeys(value.palette, PATCH_PALETTE_KEYS, pPath, errors)
      const palette: NonNullable<ThemeVariantPatch['palette']> = {}
      if ('accent' in value.palette) {
        const accent = readHex(value.palette.accent, `${pPath}.accent`, errors)
        if (accent !== undefined) palette.accent = accent
      }
      if ('canvas' in value.palette) {
        const canvas = readHex(value.palette.canvas, `${pPath}.canvas`, errors)
        if (canvas !== undefined) palette.canvas = canvas
      }
      if ('text' in value.palette) {
        const text = readHex(value.palette.text, `${pPath}.text`, errors)
        if (text !== undefined) palette.text = text
      }
      if ('secondary' in value.palette) {
        const secondary = readHex(value.palette.secondary, `${pPath}.secondary`, errors)
        if (secondary !== undefined) palette.secondary = secondary
      }
      if ('surface' in value.palette) {
        const surface = readPartialColorLayer(
          value.palette.surface,
          `${pPath}.surface`,
          errors,
          0,
          100,
        )
        if (surface) palette.surface = surface
      }
      if ('border' in value.palette) {
        const border = readPartialColorLayer(
          value.palette.border,
          `${pPath}.border`,
          errors,
          0,
          100,
        )
        if (border) palette.border = border
      }
      if (Object.keys(palette).length > 0) patch.palette = palette
    }
  }

  if ('topBar' in value) {
    const tPath = `${path}.topBar`
    if (!isPlainObject(value.topBar)) {
      errors.push({ code: 'INVALID_FIELD', path: tPath, detail: '需为对象' })
    } else {
      rejectUnknownKeys(value.topBar, PATCH_TOP_BAR_KEYS, tPath, errors)
      const topBar: NonNullable<ThemeVariantPatch['topBar']> = {}
      if ('tint' in value.topBar) {
        const tint = readHex(value.topBar.tint, `${tPath}.tint`, errors)
        if (tint !== undefined) topBar.tint = tint
      }
      if ('foreground' in value.topBar) {
        const fg = readHex(value.topBar.foreground, `${tPath}.foreground`, errors)
        if (fg !== undefined) topBar.foreground = fg
      }
      if ('blurPx' in value.topBar) {
        const blur = readInteger(value.topBar.blurPx, 0, 20, `${tPath}.blurPx`, errors)
        if (blur !== undefined) topBar.blurPx = blur
      }
      if ('edge' in value.topBar) {
        const edge = readPartialColorLayer(value.topBar.edge, `${tPath}.edge`, errors, 0, 100)
        if (edge) topBar.edge = edge
      }
      if ('atTopPct' in value.topBar) {
        const arr = readCurveArray(value.topBar.atTopPct, `${tPath}.atTopPct`, errors)
        if (arr) topBar.atTopPct = arr
      }
      if ('scrolledPct' in value.topBar) {
        const arr = readCurveArray(value.topBar.scrolledPct, `${tPath}.scrolledPct`, errors)
        if (arr) topBar.scrolledPct = arr
      }
      if ('scrollDistancePx' in value.topBar) {
        const dist = readInteger(
          value.topBar.scrollDistancePx,
          1,
          320,
          `${tPath}.scrollDistancePx`,
          errors,
        )
        if (dist !== undefined) topBar.scrollDistancePx = dist
      }
      if (Object.keys(topBar).length > 0) patch.topBar = topBar
    }
  }

  if ('segment' in value) {
    const sPath = `${path}.segment`
    if (!isPlainObject(value.segment)) {
      errors.push({ code: 'INVALID_FIELD', path: sPath, detail: '需为对象' })
    } else {
      rejectUnknownKeys(value.segment, PATCH_SEGMENT_KEYS, sPath, errors)
      const segment: NonNullable<ThemeVariantPatch['segment']> = {}
      if ('track' in value.segment) {
        const track = readPartialColorLayer(value.segment.track, `${sPath}.track`, errors)
        if (track) segment.track = track
      }
      if ('selection' in value.segment) {
        const selection = readPartialColorLayer(
          value.segment.selection,
          `${sPath}.selection`,
          errors,
        )
        if (selection) segment.selection = selection
      }
      if ('text' in value.segment) {
        const text = readHex(value.segment.text, `${sPath}.text`, errors)
        if (text !== undefined) segment.text = text
      }
      if ('selectedText' in value.segment) {
        const selectedText = readHex(value.segment.selectedText, `${sPath}.selectedText`, errors)
        if (selectedText !== undefined) segment.selectedText = selectedText
      }
      if (Object.keys(segment).length > 0) patch.segment = segment
    }
  }

  if ('dock' in value) {
    const dPath = `${path}.dock`
    if (!isPlainObject(value.dock)) {
      errors.push({ code: 'INVALID_FIELD', path: dPath, detail: '需为对象' })
    } else {
      rejectUnknownKeys(value.dock, PATCH_DOCK_KEYS, dPath, errors)
      const dock: NonNullable<ThemeVariantPatch['dock']> = {}
      if ('track' in value.dock) {
        const track = readPartialColorLayer(value.dock.track, `${dPath}.track`, errors)
        if (track) dock.track = track
      }
      if ('selection' in value.dock) {
        const selection = readPartialColorLayer(value.dock.selection, `${dPath}.selection`, errors)
        if (selection) dock.selection = selection
      }
      if (Object.keys(dock).length > 0) patch.dock = dock
    }
  }

  if ('wallpaperOverlay' in value) {
    const overlay = readWallpaperOverlay(value.wallpaperOverlay, `${path}.wallpaperOverlay`, errors)
    if (overlay) patch.wallpaperOverlay = overlay
  }

  if ('bilibili' in value) {
    const bili = readBilibiliPatch(value.bilibili, `${path}.bilibili`, errors)
    if (bili) patch.bilibili = bili
  }

  if ('customVars' in value) {
    const customVars = readCustomVars(
      value.customVars,
      `${path}.customVars`,
      MAX_PATCH_CUSTOM_VARS,
      errors,
    )
    if (customVars) patch.customVars = customVars
  }

  return patch
}

const NUMBER_CONTROL_KEYS = new Set([
  'id',
  'type',
  'label',
  'description',
  'scope',
  'target',
  'min',
  'max',
  'step',
  'unit',
  'defaultValue',
])
const COLOR_CONTROL_KEYS = new Set([
  'id',
  'type',
  'label',
  'description',
  'scope',
  'target',
  'defaultValue',
  'presets',
  'syncSurfaces',
])
const SELECT_CONTROL_KEYS = new Set([
  'id',
  'type',
  'label',
  'description',
  'scope',
  'defaultValue',
  'options',
])
const SELECT_OPTION_KEYS = new Set(['value', 'label', 'patch', 'lightPatch', 'darkPatch'])
const BOOLEAN_CONTROL_KEYS = new Set([
  'id',
  'type',
  'label',
  'description',
  'scope',
  'defaultValue',
  'whenTrue',
  'whenFalse',
  'whenTrueLight',
  'whenTrueDark',
  'whenFalseLight',
  'whenFalseDark',
])

function readControls(
  value: unknown,
  path: string,
  errors: ThemeError[],
): ThemeControlDefinition[] | undefined {
  if (!Array.isArray(value)) {
    errors.push({ code: 'INVALID_FIELD', path, detail: 'controls 必须为数组' })
    return undefined
  }
  if (value.length > MAX_THEME_CONTROLS) {
    errors.push({
      code: 'INVALID_GEOMETRY',
      path,
      detail: `单个主题包最多声明 ${MAX_THEME_CONTROLS} 个可调设置项`,
      params: { max: MAX_THEME_CONTROLS },
    })
    return undefined
  }

  const seenIds = new Set<string>()
  const controls: ThemeControlDefinition[] = []

  for (let i = 0; i < value.length; i++) {
    const item = value[i]
    const itemPath = `${path}[${i}]`
    if (!isPlainObject(item)) {
      errors.push({ code: 'INVALID_FIELD', path: itemPath, detail: '设置项定义必须为对象' })
      continue
    }

    const id =
      typeof item.id === 'string' && CONTROL_ID_RE.test(item.id)
        ? item.id
        : (errors.push({
            code: 'INVALID_FIELD',
            path: `${itemPath}.id`,
            detail: '设置项 id 需以小写字母开头，仅含小写字母、数字与连字符（最多 32 字符）',
          }),
          undefined)
    if (id) {
      if (seenIds.has(id)) {
        errors.push({
          code: 'INVALID_FIELD',
          path: `${itemPath}.id`,
          detail: `存在重复的设置项 id "${id}"`,
          params: { id },
        })
      }
      seenIds.add(id)
    }

    const label = readSafeText(item.label, 1, 32, `${itemPath}.label`, errors)
    const description =
      'description' in item && item.description !== undefined
        ? readSafeText(item.description, 1, 120, `${itemPath}.description`, errors)
        : undefined
    let scope: ThemeControlScope | undefined
    if ('scope' in item && item.scope !== undefined) {
      if (typeof item.scope === 'string' && VALID_CONTROL_SCOPES.has(item.scope)) {
        scope = item.scope as ThemeControlScope
      } else {
        errors.push({
          code: 'INVALID_FIELD',
          path: `${itemPath}.scope`,
          detail: 'scope 需为 both、light 或 dark',
        })
      }
    }

    const type = item.type
    if (type === 'number') {
      rejectUnknownKeys(item, NUMBER_CONTROL_KEYS, itemPath, errors)
      const target = item.target
      const isBuiltinNumericTarget =
        typeof target === 'string' && target in THEME_NUMERIC_CONTROL_BOUNDS
      const customCssVar = typeof target === 'string' ? extractCustomCssVarFromTarget(target) : null

      if (!isBuiltinNumericTarget && !customCssVar) {
        errors.push({
          code: 'INVALID_FIELD',
          path: `${itemPath}.target`,
          detail: '需为本主题内置数值样式字段或 cssVar:--theme-* 自定义变量',
        })
        continue
      }

      const typedTarget = target as ThemeNumericControlTarget
      let min: number | undefined
      let max: number | undefined
      let step: number | undefined
      let unit: ThemeNumberUnit | undefined

      if (isBuiltinNumericTarget) {
        const bounds = THEME_NUMERIC_CONTROL_BOUNDS[typedTarget as ThemeBuiltinNumericControlTarget]
        min = readInteger(item.min, bounds.min, bounds.max, `${itemPath}.min`, errors)
        max = readInteger(item.max, bounds.min, bounds.max, `${itemPath}.max`, errors)
        step = readInteger(item.step, 1, bounds.max - bounds.min || 1, `${itemPath}.step`, errors)
        unit = bounds.unit
        if ('unit' in item && item.unit !== undefined) {
          if (item.unit !== bounds.unit) {
            errors.push({
              code: 'INVALID_FIELD',
              path: `${itemPath}.unit`,
              detail: `目标 ${typedTarget} 的单位必须为 ${bounds.unit}`,
            })
          } else {
            unit = bounds.unit
          }
        }
      } else {
        min = readInteger(item.min, -10000, 10000, `${itemPath}.min`, errors)
        max = readInteger(item.max, -10000, 10000, `${itemPath}.max`, errors)
        const maxStep = min !== undefined && max !== undefined && max > min ? max - min : 20000
        step = readInteger(item.step, 1, maxStep, `${itemPath}.step`, errors)
        unit = ''
        if ('unit' in item && item.unit !== undefined) {
          if (typeof item.unit === 'string' && VALID_CUSTOM_NUMBER_UNITS.has(item.unit)) {
            unit = item.unit as ThemeNumberUnit
          } else {
            errors.push({
              code: 'INVALID_FIELD',
              path: `${itemPath}.unit`,
              detail: '自定义数值变量单位仅允许 px、%、deg、rem、em、ms 或空字符串',
            })
          }
        }
      }

      if (min !== undefined && max !== undefined && min >= max) {
        errors.push({
          code: 'INVALID_GEOMETRY',
          path: `${itemPath}.min`,
          detail: 'min 必须小于 max',
        })
      }
      const defaultValue =
        min !== undefined && max !== undefined && min < max
          ? readInteger(item.defaultValue, min, max, `${itemPath}.defaultValue`, errors)
          : readInteger(item.defaultValue, -10000, 10000, `${itemPath}.defaultValue`, errors)

      if (
        id &&
        label &&
        min !== undefined &&
        max !== undefined &&
        min < max &&
        step !== undefined &&
        defaultValue !== undefined
      ) {
        const control: ThemeNumberControl = {
          id,
          type: 'number',
          label,
          ...(description ? { description } : {}),
          ...(scope ? { scope } : {}),
          target: typedTarget,
          min,
          max,
          step,
          ...(unit ? { unit } : {}),
          defaultValue,
        }
        controls.push(control)
      }
    } else if (type === 'color') {
      rejectUnknownKeys(item, COLOR_CONTROL_KEYS, itemPath, errors)
      const target = item.target
      const isValidColorTarget =
        typeof target === 'string' &&
        (VALID_COLOR_CONTROL_TARGETS.has(target) || extractCustomCssVarFromTarget(target) !== null)
      if (!isValidColorTarget) {
        errors.push({
          code: 'INVALID_FIELD',
          path: `${itemPath}.target`,
          detail: '需为本主题内置颜色样式字段或 cssVar:--theme-* 自定义变量',
        })
        continue
      }
      const defaultValue = readHex(item.defaultValue, `${itemPath}.defaultValue`, errors)
      let presets: string[] | undefined
      if ('presets' in item && item.presets !== undefined) {
        if (!Array.isArray(item.presets) || item.presets.length > MAX_COLOR_PRESETS) {
          errors.push({
            code: 'INVALID_FIELD',
            path: `${itemPath}.presets`,
            detail: `预设颜色最多 ${MAX_COLOR_PRESETS} 个`,
            params: { max: MAX_COLOR_PRESETS },
          })
        } else {
          presets = []
          for (let j = 0; j < item.presets.length; j++) {
            const hex = readHex(item.presets[j], `${itemPath}.presets[${j}]`, errors)
            if (hex) presets.push(hex)
          }
        }
      }
      let syncSurfaces: boolean | undefined
      if ('syncSurfaces' in item && item.syncSurfaces !== undefined) {
        if (typeof item.syncSurfaces !== 'boolean') {
          errors.push({
            code: 'INVALID_FIELD',
            path: `${itemPath}.syncSurfaces`,
            detail: '需为布尔值',
          })
        } else if (item.syncSurfaces && target !== 'palette.canvas') {
          errors.push({
            code: 'INVALID_FIELD',
            path: `${itemPath}.syncSurfaces`,
            detail: '仅 palette.canvas 支持 syncSurfaces',
          })
        } else {
          syncSurfaces = item.syncSurfaces
        }
      }
      if (id && label && defaultValue) {
        const control: ThemeColorControl = {
          id,
          type: 'color',
          label,
          ...(description ? { description } : {}),
          ...(scope ? { scope } : {}),
          target: target as ThemeColorControlTarget,
          defaultValue,
          ...(presets ? { presets } : {}),
          ...(syncSurfaces ? { syncSurfaces } : {}),
        }
        controls.push(control)
      }
    } else if (type === 'select') {
      rejectUnknownKeys(item, SELECT_CONTROL_KEYS, itemPath, errors)
      if (
        !Array.isArray(item.options) ||
        item.options.length < 2 ||
        item.options.length > MAX_CONTROL_OPTIONS
      ) {
        errors.push({
          code: 'INVALID_GEOMETRY',
          path: `${itemPath}.options`,
          detail: `选项数量需在 2 至 ${MAX_CONTROL_OPTIONS} 之间`,
          params: { min: 2, max: MAX_CONTROL_OPTIONS },
        })
        continue
      }
      const parsedOptions: ThemeSelectControlOption[] = []
      const seenValues = new Set<string>()
      for (let j = 0; j < item.options.length; j++) {
        const opt = item.options[j]
        const optPath = `${itemPath}.options[${j}]`
        if (!isPlainObject(opt)) {
          errors.push({ code: 'INVALID_FIELD', path: optPath, detail: '选项必须为对象' })
          continue
        }
        rejectUnknownKeys(opt, SELECT_OPTION_KEYS, optPath, errors)
        const optValue =
          typeof opt.value === 'string' && CONTROL_OPTION_VALUE_RE.test(opt.value)
            ? opt.value
            : (errors.push({
                code: 'INVALID_FIELD',
                path: `${optPath}.value`,
                detail: '选项值需为 1 至 32 位字母、数字、下划线或连字符',
              }),
              undefined)
        if (optValue) {
          if (seenValues.has(optValue)) {
            errors.push({
              code: 'INVALID_FIELD',
              path: `${optPath}.value`,
              detail: `选项值 "${optValue}" 重复`,
            })
          }
          seenValues.add(optValue)
        }
        const optLabel = readSafeText(opt.label, 1, 32, `${optPath}.label`, errors)
        const patch = readVariantPatch(opt.patch ?? {}, `${optPath}.patch`, errors)
        const lightPatch =
          'lightPatch' in opt && opt.lightPatch !== undefined
            ? readVariantPatch(opt.lightPatch, `${optPath}.lightPatch`, errors)
            : undefined
        const darkPatch =
          'darkPatch' in opt && opt.darkPatch !== undefined
            ? readVariantPatch(opt.darkPatch, `${optPath}.darkPatch`, errors)
            : undefined
        if (optValue && optLabel && patch) {
          parsedOptions.push({
            value: optValue,
            label: optLabel,
            patch,
            ...(lightPatch ? { lightPatch } : {}),
            ...(darkPatch ? { darkPatch } : {}),
          })
        }
      }
      const defaultValue =
        typeof item.defaultValue === 'string' && seenValues.has(item.defaultValue)
          ? item.defaultValue
          : (errors.push({
              code: 'INVALID_FIELD',
              path: `${itemPath}.defaultValue`,
              detail: 'defaultValue 必须匹配 options 中的某一项 value',
            }),
            undefined)
      if (id && label && defaultValue && parsedOptions.length >= 2) {
        const control: ThemeSelectControl = {
          id,
          type: 'select',
          label,
          ...(description ? { description } : {}),
          ...(scope ? { scope } : {}),
          defaultValue,
          options: parsedOptions,
        }
        controls.push(control)
      }
    } else if (type === 'boolean') {
      rejectUnknownKeys(item, BOOLEAN_CONTROL_KEYS, itemPath, errors)
      if (typeof item.defaultValue !== 'boolean') {
        errors.push({
          code: 'INVALID_FIELD',
          path: `${itemPath}.defaultValue`,
          detail: '需为布尔值',
        })
        continue
      }
      const whenTrue =
        'whenTrue' in item && item.whenTrue !== undefined
          ? readVariantPatch(item.whenTrue, `${itemPath}.whenTrue`, errors)
          : undefined
      const whenFalse =
        'whenFalse' in item && item.whenFalse !== undefined
          ? readVariantPatch(item.whenFalse, `${itemPath}.whenFalse`, errors)
          : undefined
      const whenTrueLight =
        'whenTrueLight' in item && item.whenTrueLight !== undefined
          ? readVariantPatch(item.whenTrueLight, `${itemPath}.whenTrueLight`, errors)
          : undefined
      const whenTrueDark =
        'whenTrueDark' in item && item.whenTrueDark !== undefined
          ? readVariantPatch(item.whenTrueDark, `${itemPath}.whenTrueDark`, errors)
          : undefined
      const whenFalseLight =
        'whenFalseLight' in item && item.whenFalseLight !== undefined
          ? readVariantPatch(item.whenFalseLight, `${itemPath}.whenFalseLight`, errors)
          : undefined
      const whenFalseDark =
        'whenFalseDark' in item && item.whenFalseDark !== undefined
          ? readVariantPatch(item.whenFalseDark, `${itemPath}.whenFalseDark`, errors)
          : undefined
      if (
        !whenTrue &&
        !whenFalse &&
        !whenTrueLight &&
        !whenTrueDark &&
        !whenFalseLight &&
        !whenFalseDark
      ) {
        errors.push({
          code: 'INVALID_FIELD',
          path: itemPath,
          detail: '布尔设置项至少需定义一项视觉补丁',
        })
        continue
      }
      if (id && label) {
        const control: ThemeBooleanControl = {
          id,
          type: 'boolean',
          label,
          ...(description ? { description } : {}),
          ...(scope ? { scope } : {}),
          defaultValue: item.defaultValue,
          ...(whenTrue ? { whenTrue } : {}),
          ...(whenFalse ? { whenFalse } : {}),
          ...(whenTrueLight ? { whenTrueLight } : {}),
          ...(whenTrueDark ? { whenTrueDark } : {}),
          ...(whenFalseLight ? { whenFalseLight } : {}),
          ...(whenFalseDark ? { whenFalseDark } : {}),
        }
        controls.push(control)
      }
    } else {
      errors.push({
        code: 'INVALID_FIELD',
        path: `${itemPath}.type`,
        detail: '不支持的设置项类型，仅允许 number、color、select 或 boolean',
      })
    }
  }

  return controls
}

const MANIFEST_KEYS = new Set([
  'schemaVersion',
  'id',
  'name',
  'author',
  'version',
  'baseStyle',
  'controls',
])

function readManifest(
  value: unknown,
  options: ValidateThemeOptions,
  errors: ThemeError[],
): ThemeManifest | undefined {
  if (!isPlainObject(value)) {
    errors.push({ code: 'INVALID_FIELD', path: 'manifest', detail: 'manifest 必须为对象' })
    return undefined
  }
  rejectUnknownKeys(value, MANIFEST_KEYS, 'manifest', errors)

  // 先检查协议版本，遇到更高版本明确提示升级。
  if (
    typeof value.schemaVersion === 'number' &&
    Number.isInteger(value.schemaVersion) &&
    value.schemaVersion > THEME_SCHEMA_VERSION
  ) {
    errors.push({
      code: 'UNSUPPORTED_SCHEMA',
      path: 'manifest.schemaVersion',
      detail: `不支持的协议版本 v${value.schemaVersion}，请升级 BewlyCat 后再导入`,
      params: { version: value.schemaVersion },
    })
    return undefined
  }
  if (value.schemaVersion !== THEME_SCHEMA_VERSION) {
    errors.push({
      code: 'INVALID_FIELD',
      path: 'manifest.schemaVersion',
      detail: `schemaVersion 必须为整数 ${THEME_SCHEMA_VERSION}`,
      params: { expected: THEME_SCHEMA_VERSION },
    })
  }

  let id: string | undefined
  if (
    typeof value.id !== 'string' ||
    value.id.length < 1 ||
    value.id.length > 64 ||
    !THEME_ID_RE.test(value.id)
  ) {
    errors.push({
      code: 'INVALID_FIELD',
      path: 'manifest.id',
      detail: 'id 需为小写点分标识（如 author.theme-name），最多 64 字符',
    })
  } else if (!options.allowBuiltinNamespace && value.id.startsWith('builtin.')) {
    errors.push({
      code: 'INVALID_FIELD',
      path: 'manifest.id',
      detail: '外部主题包不得使用 builtin.* 内置命名空间',
    })
  } else {
    id = value.id
  }

  const name = readSafeText(value.name, 1, 48, 'manifest.name', errors)
  const author = readSafeText(value.author, 1, 48, 'manifest.author', errors)

  let version: string | undefined
  if (
    typeof value.version !== 'string' ||
    value.version.length < 1 ||
    value.version.length > 24 ||
    !THEME_VERSION_RE.test(value.version)
  ) {
    errors.push({
      code: 'INVALID_FIELD',
      path: 'manifest.version',
      detail: 'version 需为三段数字版本（如 1.0.0）',
    })
  } else {
    version = value.version
  }

  let baseStyle: BaseStyle | undefined
  if (typeof value.baseStyle !== 'string' || !VALID_BASE_STYLES.has(value.baseStyle)) {
    errors.push({
      code: 'INVALID_FIELD',
      path: 'manifest.baseStyle',
      detail: 'baseStyle 需为 classic 或 flat',
    })
  } else {
    baseStyle = value.baseStyle as BaseStyle
  }

  const controls =
    'controls' in value && value.controls !== undefined
      ? readControls(value.controls, 'manifest.controls', errors)
      : undefined

  if (!id || !name || !author || !version || !baseStyle) return undefined

  return {
    schemaVersion: 1,
    id,
    name,
    author,
    version,
    baseStyle,
    ...(controls && controls.length > 0 ? { controls } : {}),
  }
}

const VARIANT_KEYS = new Set([
  'palette',
  'glass',
  'radii',
  'shadow',
  'topBar',
  'segment',
  'dock',
  'wallpaperOverlay',
  'bilibili',
  'customVars',
])
const PALETTE_KEYS = new Set(['accent', 'canvas', 'text', 'secondary', 'surface', 'border'])
const GLASS_KEYS = new Set(['blurPx', 'saturationPct'])
const RADII_KEYS = new Set(['cardPx', 'controlPx', 'segmentPx', 'selectionPx'])
const TOP_BAR_KEYS = new Set([
  'tint',
  'foreground',
  'blurPx',
  'edge',
  'atTopPct',
  'scrolledPct',
  'scrollDistancePx',
])
const SEGMENT_KEYS = new Set(['track', 'selection', 'text', 'selectedText'])
const DOCK_KEYS = new Set(['track', 'selection'])
const WALLPAPER_OVERLAY_KEYS = new Set(['blurPx', 'angleDeg', 'stops'])
const WALLPAPER_STOP_KEYS = new Set(['atPct', 'color', 'opacityPct'])

function readWallpaperOverlay(
  value: unknown,
  path: string,
  errors: ThemeError[],
): WallpaperOverlay | undefined {
  if (!isPlainObject(value)) {
    errors.push({ code: 'INVALID_FIELD', path, detail: 'wallpaperOverlay 必须为对象' })
    return undefined
  }
  rejectUnknownKeys(value, WALLPAPER_OVERLAY_KEYS, path, errors)

  const blurPx = readInteger(value.blurPx, 0, 20, `${path}.blurPx`, errors)
  const angleDeg = readInteger(value.angleDeg, 0, 359, `${path}.angleDeg`, errors)

  if (!Array.isArray(value.stops) || value.stops.length < 1 || value.stops.length > 4) {
    errors.push({
      code: 'INVALID_GEOMETRY',
      path: `${path}.stops`,
      detail: 'stops 需包含 1 至 4 个色标',
    })
    return undefined
  }

  const stops: WallpaperOverlayStop[] = []
  let stopsValid = true
  for (let i = 0; i < value.stops.length; i++) {
    const rawStop = value.stops[i]
    const stopPath = `${path}.stops[${i}]`
    if (!isPlainObject(rawStop)) {
      errors.push({ code: 'INVALID_FIELD', path: stopPath, detail: '色标必须为对象' })
      stopsValid = false
      continue
    }
    rejectUnknownKeys(rawStop, WALLPAPER_STOP_KEYS, stopPath, errors)
    const atPct = readInteger(rawStop.atPct, 0, 100, `${stopPath}.atPct`, errors)
    const color = readHex(rawStop.color, `${stopPath}.color`, errors)
    const opacityPct = readInteger(rawStop.opacityPct, 0, 100, `${stopPath}.opacityPct`, errors)
    if (atPct === undefined || color === undefined || opacityPct === undefined) {
      stopsValid = false
    } else {
      stops.push({ atPct, color, opacityPct })
    }
  }

  if (stopsValid) {
    if (stops.length === 1) {
      if (stops[0].atPct !== 0) {
        errors.push({
          code: 'INVALID_GEOMETRY',
          path: `${path}.stops[0].atPct`,
          detail: '单色壁纸叠层色标位置必须为 0',
        })
      }
    } else {
      if (stops[0].atPct !== 0) {
        errors.push({
          code: 'INVALID_GEOMETRY',
          path: `${path}.stops[0].atPct`,
          detail: '多色壁纸叠层首色标位置必须为 0',
        })
      }
      if (stops[stops.length - 1].atPct !== 100) {
        errors.push({
          code: 'INVALID_GEOMETRY',
          path: `${path}.stops[${stops.length - 1}].atPct`,
          detail: '多色壁纸叠层尾色标位置必须为 100',
        })
      }
      for (let i = 1; i < stops.length; i++) {
        if (stops[i].atPct <= stops[i - 1].atPct) {
          errors.push({
            code: 'INVALID_GEOMETRY',
            path: `${path}.stops[${i}].atPct`,
            detail: '多色壁纸叠层色标位置必须严格递增',
          })
        }
      }
    }
  }

  if (blurPx === undefined || angleDeg === undefined || !stopsValid) return undefined
  return { blurPx, angleDeg, stops }
}

function readVariant(value: unknown, path: string, errors: ThemeError[]): ThemeVariant | undefined {
  if (!isPlainObject(value)) {
    errors.push({ code: 'INVALID_FIELD', path, detail: `${path} 必须为对象` })
    return undefined
  }
  rejectUnknownKeys(value, VARIANT_KEYS, path, errors)

  // palette
  let palette: ThemePalette | undefined
  const palettePath = `${path}.palette`
  if (!isPlainObject(value.palette)) {
    errors.push({ code: 'INVALID_FIELD', path: palettePath, detail: 'palette 必须为对象' })
  } else {
    rejectUnknownKeys(value.palette, PALETTE_KEYS, palettePath, errors)
    const accent = readHex(value.palette.accent, `${palettePath}.accent`, errors)
    const canvas = readHex(value.palette.canvas, `${palettePath}.canvas`, errors)
    const text = readHex(value.palette.text, `${palettePath}.text`, errors)
    const secondary = readHex(value.palette.secondary, `${palettePath}.secondary`, errors)
    const surface = readColorLayer(value.palette.surface, `${palettePath}.surface`, errors)
    const border = readColorLayer(value.palette.border, `${palettePath}.border`, errors)
    if (accent && canvas && text && secondary && surface && border) {
      palette = { accent, canvas, text, secondary, surface, border }
    }
  }

  // glass
  let glass: ThemeGlass | undefined
  const glassPath = `${path}.glass`
  if (!isPlainObject(value.glass)) {
    errors.push({ code: 'INVALID_FIELD', path: glassPath, detail: 'glass 必须为对象' })
  } else {
    rejectUnknownKeys(value.glass, GLASS_KEYS, glassPath, errors)
    const blurPx = readInteger(value.glass.blurPx, 0, 20, `${glassPath}.blurPx`, errors)
    const saturationPct = readInteger(
      value.glass.saturationPct,
      100,
      200,
      `${glassPath}.saturationPct`,
      errors,
    )
    if (blurPx !== undefined && saturationPct !== undefined) {
      glass = { blurPx, saturationPct }
    }
  }

  // radii
  let radii: ThemeRadii | undefined
  const radiiPath = `${path}.radii`
  if (!isPlainObject(value.radii)) {
    errors.push({ code: 'INVALID_FIELD', path: radiiPath, detail: 'radii 必须为对象' })
  } else {
    rejectUnknownKeys(value.radii, RADII_KEYS, radiiPath, errors)
    const cardPx = readInteger(value.radii.cardPx, 0, 24, `${radiiPath}.cardPx`, errors)
    const controlPx = readInteger(value.radii.controlPx, 0, 16, `${radiiPath}.controlPx`, errors)
    const segmentPx = readInteger(value.radii.segmentPx, 0, 16, `${radiiPath}.segmentPx`, errors)
    const selectionPx = readInteger(
      value.radii.selectionPx,
      0,
      16,
      `${radiiPath}.selectionPx`,
      errors,
    )
    if (
      cardPx !== undefined &&
      controlPx !== undefined &&
      segmentPx !== undefined &&
      selectionPx !== undefined
    ) {
      if (selectionPx > segmentPx) {
        errors.push({
          code: 'INVALID_GEOMETRY',
          path: `${radiiPath}.selectionPx`,
          detail: '选中项圆角不得超过外框圆角（segmentPx）',
        })
      } else {
        radii = { cardPx, controlPx, segmentPx, selectionPx }
      }
    }
  }

  // shadow
  let shadow: ShadowLevel | undefined
  if (typeof value.shadow !== 'string' || !VALID_SHADOW_LEVELS.has(value.shadow)) {
    errors.push({
      code: 'INVALID_FIELD',
      path: `${path}.shadow`,
      detail: 'shadow 需为 off、soft 或 normal',
    })
  } else {
    shadow = value.shadow as ShadowLevel
  }

  // topBar
  let topBar: ThemeTopBar | undefined
  const topBarPath = `${path}.topBar`
  if (!isPlainObject(value.topBar)) {
    errors.push({ code: 'INVALID_FIELD', path: topBarPath, detail: 'topBar 必须为对象' })
  } else {
    rejectUnknownKeys(value.topBar, TOP_BAR_KEYS, topBarPath, errors)
    const tint = readHex(value.topBar.tint, `${topBarPath}.tint`, errors)
    const foreground = readHex(value.topBar.foreground, `${topBarPath}.foreground`, errors)
    const blurPx = readInteger(value.topBar.blurPx, 0, 20, `${topBarPath}.blurPx`, errors)
    const edge = readColorLayer(value.topBar.edge, `${topBarPath}.edge`, errors)
    const atTopPct = readCurveArray(value.topBar.atTopPct, `${topBarPath}.atTopPct`, errors)
    const scrolledPct = readCurveArray(
      value.topBar.scrolledPct,
      `${topBarPath}.scrolledPct`,
      errors,
    )
    const scrollDistancePx = readInteger(
      value.topBar.scrollDistancePx,
      1,
      320,
      `${topBarPath}.scrollDistancePx`,
      errors,
    )
    if (
      tint &&
      foreground &&
      blurPx !== undefined &&
      edge &&
      atTopPct &&
      scrolledPct &&
      scrollDistancePx !== undefined
    ) {
      topBar = { tint, foreground, blurPx, edge, atTopPct, scrolledPct, scrollDistancePx }
    }
  }

  // segment
  let segment: ThemeSegment | undefined
  const segmentPath = `${path}.segment`
  if (!isPlainObject(value.segment)) {
    errors.push({ code: 'INVALID_FIELD', path: segmentPath, detail: 'segment 必须为对象' })
  } else {
    rejectUnknownKeys(value.segment, SEGMENT_KEYS, segmentPath, errors)
    const track = readColorLayer(value.segment.track, `${segmentPath}.track`, errors)
    const selection = readColorLayer(value.segment.selection, `${segmentPath}.selection`, errors)
    const text = readHex(value.segment.text, `${segmentPath}.text`, errors)
    const selectedText = readHex(value.segment.selectedText, `${segmentPath}.selectedText`, errors)
    if (track && selection && text && selectedText) {
      segment = { track, selection, text, selectedText }
    }
  }

  // dock
  let dock: ThemeDock | undefined
  const dockPath = `${path}.dock`
  if (!isPlainObject(value.dock)) {
    errors.push({ code: 'INVALID_FIELD', path: dockPath, detail: 'dock 必须为对象' })
  } else {
    rejectUnknownKeys(value.dock, DOCK_KEYS, dockPath, errors)
    const track = readColorLayer(value.dock.track, `${dockPath}.track`, errors)
    const selection = readColorLayer(value.dock.selection, `${dockPath}.selection`, errors)
    if (track && selection) {
      dock = { track, selection }
    }
  }

  // wallpaperOverlay (optional)
  const wallpaperOverlay =
    'wallpaperOverlay' in value && value.wallpaperOverlay !== undefined
      ? readWallpaperOverlay(value.wallpaperOverlay, `${path}.wallpaperOverlay`, errors)
      : undefined

  // bilibili (optional)
  const bilibili =
    'bilibili' in value && value.bilibili !== undefined
      ? readBilibiliStyle(value.bilibili, `${path}.bilibili`, errors)
      : undefined

  // customVars (optional)
  const customVars =
    'customVars' in value && value.customVars !== undefined
      ? readCustomVars(value.customVars, `${path}.customVars`, MAX_CUSTOM_VARS, errors)
      : undefined

  if (!palette || !glass || !radii || !shadow || !topBar || !segment || !dock) return undefined

  return {
    palette,
    glass,
    radii,
    shadow,
    topBar,
    segment,
    dock,
    ...(wallpaperOverlay ? { wallpaperOverlay } : {}),
    ...(bilibili ? { bilibili } : {}),
    ...(customVars ? { customVars } : {}),
  }
}

const ROOT_KEYS = new Set(['manifest', 'light', 'dark', 'bilibiliCss'])

export function validateTheme(input: unknown, options: ValidateThemeOptions = {}): Result<ThemeV1> {
  const errors: ThemeError[] = []
  if (!isPlainObject(input)) {
    return {
      ok: false,
      errors: [{ code: 'INVALID_FIELD', path: '', detail: '主题根节点必须为对象' }],
    }
  }
  rejectUnknownKeys(input, ROOT_KEYS, '', errors)

  const manifest = readManifest(input.manifest, options, errors)
  // 若协议版本不受支持，直接返回升级提示，避免附带误导性的字段错误。
  if (errors.some((error) => error.code === 'UNSUPPORTED_SCHEMA')) {
    return { ok: false, errors: errors.filter((error) => error.code === 'UNSUPPORTED_SCHEMA') }
  }

  const light = readVariant(input.light, 'light', errors)
  const dark = readVariant(input.dark, 'dark', errors)
  const bilibiliCss =
    'bilibiliCss' in input && input.bilibiliCss !== undefined
      ? readBilibiliCss(input.bilibiliCss, 'bilibili.css', errors)
      : undefined

  if (errors.length > 0 || !manifest || !light || !dark) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    value: {
      manifest,
      light,
      dark,
      ...(bilibiliCss ? { bilibiliCss } : {}),
    },
  }
}

export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  return 0
}

/** 生成用于内容相等判定的确定性序列化字符串（忽略 ZIP 压缩元信息与时间戳）。 */
export function serializeThemeCanonical(theme: ThemeV1): string {
  return JSON.stringify(theme)
}

/** 仅保留并钳制在主题声明控件合法范围内的用户自定义值。 */
export function sanitizeControlValues(
  controls: readonly ThemeControlDefinition[] | undefined,
  rawValues: ThemeControlValues | undefined,
): ThemeControlValues {
  if (!controls?.length || !rawValues) return {}
  const result: ThemeControlValues = {}
  for (const control of controls) {
    const raw = rawValues[control.id]
    if (raw === undefined) continue
    if (control.type === 'number') {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) continue
      const clamped = Math.min(control.max, Math.max(control.min, raw))
      const stepped =
        control.min + Math.round((clamped - control.min) / control.step) * control.step
      result[control.id] = Math.min(control.max, Math.max(control.min, stepped))
    } else if (control.type === 'color') {
      if (isHexColor(raw)) result[control.id] = normalizeHexColor(raw)
    } else if (control.type === 'select') {
      if (typeof raw === 'string' && control.options.some((opt) => opt.value === raw)) {
        result[control.id] = raw
      }
    } else if (control.type === 'boolean') {
      if (typeof raw === 'boolean') result[control.id] = raw
    }
  }
  return result
}
