import { originalSettings } from '~/logic'

/**
 * B 站的点赞、长按三连等动效由 Canvas 绘制，颜色固化在 SVGA 资源里，无法通过 CSS 变量直接改色。
 * 这里按主题色与 B 站品牌蓝的色相/饱和度/明度差生成滤镜，交给样式作用到动效画布上。
 */

// B 站点赞/三连 SVGA 资源里固化的品牌蓝 #00aeec 的 HSL 值，作为滤镜的基准颜色。
const BILIBILI_ACTION_ANIMATION_HUE = 196
const BILIBILI_ACTION_ANIMATION_SATURATION = 1
const BILIBILI_ACTION_ANIMATION_LIGHTNESS = 0.46

interface RgbColor {
  r: number
  g: number
  b: number
}

interface HslColor {
  hue: number
  saturation: number
  lightness: number
}

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const STRICT_RGB_COLOR_RE = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*[\d.]+\s*)?\)$/i
const MAX_COLOR_CACHE_SIZE = 64
const resolvedColorCache = new Map<string, RgbColor | null>()

function parseHexColor(value: string): RgbColor | null {
  if (!HEX_COLOR_RE.test(value)) return null

  const hex = value.slice(1)
  if (hex.length === 3 || hex.length === 4) {
    return {
      r: Number.parseInt(hex[0] + hex[0], 16) / 255,
      g: Number.parseInt(hex[1] + hex[1], 16) / 255,
      b: Number.parseInt(hex[2] + hex[2], 16) / 255,
    }
  }

  return {
    r: Number.parseInt(hex.slice(0, 2), 16) / 255,
    g: Number.parseInt(hex.slice(2, 4), 16) / 255,
    b: Number.parseInt(hex.slice(4, 6), 16) / 255,
  }
}

function parseRgbColor(value: string): RgbColor | null {
  const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
  if (!match) return null

  return {
    r: clamp(Number(match[1]), 0, 255) / 255,
    g: clamp(Number(match[2]), 0, 255) / 255,
    b: clamp(Number(match[3]), 0, 255) / 255,
  }
}

function parseDirectCssColor(value: string): RgbColor | null {
  const hex = parseHexColor(value)
  if (hex) return hex

  const rgbMatch = value.match(STRICT_RGB_COLOR_RE)
  if (!rgbMatch) return null

  return {
    r: clamp(Number(rgbMatch[1]), 0, 255) / 255,
    g: clamp(Number(rgbMatch[2]), 0, 255) / 255,
    b: clamp(Number(rgbMatch[3]), 0, 255) / 255,
  }
}

function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const lightness = (max + min) / 2

  if (max === min) return { hue: 0, saturation: 0, lightness }

  const delta = max - min
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min)

  let hue = 0
  switch (max) {
    case r:
      hue = (g - b) / delta + (g < b ? 6 : 0)
      break
    case g:
      hue = (b - r) / delta + 2
      break
    default:
      hue = (r - g) / delta + 4
      break
  }

  return { hue: hue * 60, saturation, lightness }
}

function resolveCssColor(value: string): RgbColor | null {
  const normalized = value.trim()
  if (!normalized) return null

  if (resolvedColorCache.has(normalized)) return resolvedColorCache.get(normalized) ?? null

  const direct = parseDirectCssColor(normalized)
  if (direct) {
    if (resolvedColorCache.size >= MAX_COLOR_CACHE_SIZE) resolvedColorCache.clear()
    resolvedColorCache.set(normalized, direct)
    return direct
  }

  // 仅对命名色、hsl()/oklch() 等非常规格式回退到临时节点解析，避免常见十六进制主题色在首屏触发强制样式重算。
  const probe = document.createElement('span')
  probe.style.position = 'fixed'
  probe.style.pointerEvents = 'none'
  probe.style.opacity = '0'
  probe.style.color = normalized
  const container = document.body ?? document.documentElement
  container.appendChild(probe)
  const resolved = getComputedStyle(probe).color
  probe.remove()

  const parsed = parseRgbColor(resolved)
  if (resolvedColorCache.size >= MAX_COLOR_CACHE_SIZE) resolvedColorCache.clear()
  resolvedColorCache.set(normalized, parsed)
  return parsed
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function isSameRgbColor(a: RgbColor, b: RgbColor): boolean {
  return a.r === b.r && a.g === b.g && a.b === b.b
}

/** 生成让 B 站动效画布跟随主题色的 CSS 滤镜；主题色为插件默认主题色时返回 `none`。 */
export function createActionAnimationFilter(themeColor: string): string {
  const rawThemeColor = (themeColor || originalSettings.themeColor).trim()
  if (!rawThemeColor) return 'none'

  // 默认主题色 #00a1d6 与 SVGA 资源的 #00aeec 色相只差约 1°，但明度更低，按差值计算会让原生动效整体变暗，这里保持原样
  if (rawThemeColor.toLowerCase() === originalSettings.themeColor.trim().toLowerCase())
    return 'none'

  const rgb = resolveCssColor(rawThemeColor)
  if (!rgb) return 'none'

  const defaultRgb = resolveCssColor(originalSettings.themeColor)
  if (defaultRgb && isSameRgbColor(rgb, defaultRgb)) return 'none'

  const { hue, saturation, lightness } = rgbToHsl(rgb)
  const hueRotate = Math.round(hue - BILIBILI_ACTION_ANIMATION_HUE)
  const saturationRatio = clamp(saturation / BILIBILI_ACTION_ANIMATION_SATURATION, 0.2, 2.4)
  const brightnessRatio = clamp(lightness / BILIBILI_ACTION_ANIMATION_LIGHTNESS, 0.6, 1.35)
  const isIdentity =
    hueRotate === 0 && Math.abs(saturationRatio - 1) < 0.02 && Math.abs(brightnessRatio - 1) < 0.02

  if (isIdentity) return 'none'

  return `hue-rotate(${hueRotate}deg) saturate(${saturationRatio.toFixed(2)}) brightness(${brightnessRatio.toFixed(2)})`
}

/** 把滤镜写入 CSS 变量，供 `.svga-fireworks` 等动效画布使用。 */
export function syncActionAnimationFilter(
  themeColor: string,
  target: HTMLElement = document.documentElement,
): void {
  target.style.setProperty('--bew-action-animation-filter', createActionAnimationFilter(themeColor))
}
