export interface RgbColor {
  r: number
  g: number
  b: number
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value)
}

export function normalizeHexColor(value: string): string {
  return value.toUpperCase()
}

export function hexToRgb(hex: string): RgbColor {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex
  return {
    r: Number.parseInt(clean.slice(0, 2), 16),
    g: Number.parseInt(clean.slice(2, 4), 16),
    b: Number.parseInt(clean.slice(4, 6), 16),
  }
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)))
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const toHex = (n: number) => clampByte(n).toString(16).padStart(2, '0').toUpperCase()
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

export function hexToCssRgba(hex: string, opacityPct: number): string {
  const { r, g, b } = hexToRgb(hex)
  const clamped = Math.max(0, Math.min(100, opacityPct))
  if (clamped >= 100) return `rgb(${r} ${g} ${b})`
  const formatted = Number.isInteger(clamped) ? `${clamped}%` : `${+clamped.toFixed(2)}%`
  return `rgb(${r} ${g} ${b} / ${formatted})`
}

/** 按权重混合两种颜色，weight=0 返回 baseHex，weight=1 返回 targetHex。 */
export function mixHex(baseHex: string, targetHex: string, weight: number): string {
  const t = Math.max(0, Math.min(1, weight))
  const a = hexToRgb(baseHex)
  const b = hexToRgb(targetHex)
  return rgbToHex({
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  })
}

export function compositeHexOver(fgHex: string, opacityPct: number, bgHex: string): string {
  const alpha = Math.max(0, Math.min(100, opacityPct)) / 100
  return mixHex(bgHex, fgHex, alpha)
}

function linearizeChannel(byte: number): number {
  const s = byte / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex)
  return 0.2126 * linearizeChannel(r) + 0.7152 * linearizeChannel(g) + 0.0722 * linearizeChannel(b)
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA)
  const l2 = relativeLuminance(hexB)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

export function pickReadableForeground(
  bgHex: string,
  lightCandidate = '#FFFFFF',
  darkCandidate = '#111318',
): string {
  return contrastRatio(lightCandidate, bgHex) >= contrastRatio(darkCandidate, bgHex)
    ? lightCandidate
    : darkCandidate
}
