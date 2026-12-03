import type { AmbilightBackdropSample, AmbilightRgb, AmbilightTone } from './types'

// 离散灰阶档位：每个极性只使用少量高清晰度档位，避免画面亮度细微波动时反复触发整棵子树样式重算，
// 同时保证暗/彩色光晕上浅字保持纯白级高清晰度、亮光晕/裸白底上深字保持清晰层级。
const DARK_INK_PALETTES: readonly (readonly string[])[] = [
  // 亮底 / 裸白页（worst >= 0.65）：接近浅色主题原生质感，四级仍满足 >= 4.5:1
  ['rgb(20 20 20)', 'rgb(74 74 74)', 'rgb(92 92 92)', 'rgb(106 106 106)'],
  // 中亮光晕（0.35 <= worst < 0.65）：加深的炭黑层级
  ['rgb(0 0 0)', 'rgb(36 36 36)', 'rgb(52 52 52)', 'rgb(66 66 66)'],
  // 偏暗浅色光晕（worst < 0.35）：尽量贴近纯黑保证对比度
  ['rgb(0 0 0)', 'rgb(8 8 8)', 'rgb(16 16 16)', 'rgb(24 24 24)'],
]

const LIGHT_INK_PALETTES: readonly (readonly string[])[] = [
  // 深暗光晕（worst < 0.08）：柔和纯白与清晰四级灰阶，避免过刺眼
  ['rgb(248 248 248)', 'rgb(228 228 228)', 'rgb(206 206 206)', 'rgb(184 184 184)'],
  // 中等/彩色光晕（worst >= 0.08）：纯白高清晰度，兼顾天空/绿植等中等亮度光晕
  ['rgb(255 255 255)', 'rgb(250 250 250)', 'rgb(238 238 238)', 'rgb(224 224 224)'],
]

// html 页面级兜底字色（仅随页面明暗主题切换写入一次，播放期不触发整页 2000+ 节点重算）
const PAGE_FALLBACK_PALETTES: Record<AmbilightTone, readonly string[]> = {
  light: DARK_INK_PALETTES[0],
  dark: LIGHT_INK_PALETTES[0],
}

// 档位切换迟滞宽度，防止亮度停留在分界点附近时两档来回跳动
const TIER_HYSTERESIS = 0.03

// 极性决策阈值（结合人眼对彩色/中等亮度光晕上纯白字的高可读性感知）：
// - 深字切浅字：深字对比度低于 4.5:1 且浅字占优时切到浅字（约 L <= 0.17）
// - 浅字切深字：仅当背景确实变亮（如裸白页、白底 PPT、强白光，L >= ~0.37，浅字低于 2.5:1）时才切回深字，
//   避免常规天空/绿植/暖色画面（L = 0.18–0.34）频繁反色造成视觉不适
const DARK_INK_MIN_SCORE = 4.5
const DARK_TO_LIGHT_ADVANTAGE = 1.15
const LIGHT_INK_MIN_SCORE = 2.5
const LIGHT_TO_DARK_MIN_SCORE = 6
// 全页光晕倾向浅字时，若单区浅字仍具足够清晰度（约 L <= 0.32），优先保持整页统一浅字
const UNIFIED_LIGHT_INK_MIN_SCORE = 2.8
// 当前极性跌破该值说明文字已几乎看不清（如滚动离开光晕到裸白底），立即切换不等防抖时间
const EMERGENCY_CONTRAST_SCORE = 1.8

// 页面底色的 sRGB 通道值（0..1）：实际值由 readPageBase 读取，未读到前使用默认主题的近似值
export type AmbilightBaseColors = Record<AmbilightTone, AmbilightRgb>

export const DEFAULT_BASE_COLORS: Readonly<AmbilightBaseColors> = {
  light: [0.95, 0.95, 0.95],
  dark: [0.135, 0.135, 0.135],
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function toSrgbEncoded(linear: number): number {
  const clamped = clamp01(linear)
  return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055
}

/**
 * 解析页面底色的 sRGB 通道值（0..1）。深色底色由 color-mix(in oklab) 得出，计算值为 oklab()；
 * 透明或无法识别时返回 null。
 */
export function parseBaseRgb(color: string): AmbilightRgb | null {
  const oklab =
    /^oklab\(\s*([\d.]+)(%?)\s+([-+]?[\d.]+)(%?)\s+([-+]?[\d.]+)(%?)(?:\s*\/\s*([\d.]+)(%?))?\s*\)/.exec(
      color,
    )
  if (oklab) {
    if (oklab[7] !== undefined && Number(oklab[7]) === 0) return null
    const L = oklab[2] === '%' ? Number(oklab[1]) / 100 : Number(oklab[1])
    const a = oklab[4] === '%' ? (Number(oklab[3]) * 0.4) / 100 : Number(oklab[3])
    const b = oklab[6] === '%' ? (Number(oklab[5]) * 0.4) / 100 : Number(oklab[5])
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b
    const s_ = L - 0.0894841775 * a - 1.291485548 * b
    const l = l_ * l_ * l_
    const m = m_ * m_ * m_
    const s = s_ * s_ * s_
    const lr = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
    const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
    const lb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
    return [toSrgbEncoded(lr), toSrgbEncoded(lg), toSrgbEncoded(lb)]
  }

  const channels =
    /^(?:rgba?\(|color\(srgb )([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?/.exec(color)
  if (!channels || Number(channels[4]) === 0) return null
  const scale = color.startsWith('color(') ? 1 : 255
  const [r, g, b] = channels.slice(1, 4).map(Number)
  return [clamp01(r / scale), clamp01(g / scale), clamp01(b / scale)]
}

function toLinear(value: number): number {
  const clamped = clamp01(value)
  return clamped <= 0.04045 ? clamped / 12.92 : ((clamped + 0.055) / 1.055) ** 2.4
}

// 浏览器按 sRGB 编码值分通道合成透明度，再求精确的 WCAG 相对亮度，避免高饱和光晕被低估亮度
function sampleLuminance(sample: AmbilightBackdropSample, base: AmbilightRgb): number {
  const alpha = clamp01(sample.alpha)
  const inv = 1 - alpha
  const r = alpha * sample.glow[0] + inv * base[0]
  const g = alpha * sample.glow[1] + inv * base[1]
  const b = alpha * sample.glow[2] + inv * base[2]
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
}

// 文字背后的有效相对亮度：typical 为均值与最不利位置的折中，worst 为最不利位置
export interface AmbilightBackdrop {
  typical: number
  worst: number
}

export interface AmbilightRegionDecision {
  desiredTone: AmbilightTone
  backdrops: Record<AmbilightTone, AmbilightBackdrop>
  currentScore: number
  urgent: boolean
}

function quantizeLuminance(value: number): number {
  return Math.round(clamp01(value) * 100) / 100
}

function maxTextContrast(tone: AmbilightTone, backdrop: number): number {
  return tone === 'light' ? (backdrop + 0.05) / 0.05 : 1.05 / (backdrop + 0.05)
}

function summarizeBackdrop(
  values: readonly number[],
  tone: AmbilightTone,
): { typical: number; worst: number; score: number } {
  let sum = 0
  let worst = tone === 'light' ? 1 : 0
  for (const value of values) {
    sum += value
    if (tone === 'light') {
      if (value < worst) worst = value
    } else if (value > worst) {
      worst = value
    }
  }
  const mean = sum / values.length
  const typical = (mean + worst) / 2
  const score = Math.sqrt(maxTextContrast(tone, typical) * maxTextContrast(tone, worst))
  return { typical, worst, score }
}

/**
 * 供 html 根节点使用的页面主题兜底字色，避免播放过程中修改 html 变量触发整页重排/重算样式。
 */
export function getPageFallbackTextColors(pageTone: AmbilightTone): readonly string[] {
  return PAGE_FALLBACK_PALETTES[pageTone]
}

/**
 * 估算页面整体光晕更适合浅字（'dark'）还是深字（'light'），用于在各区域首次定调时保持视觉统一。
 */
export function resolveDominantGlowTone(
  samples: readonly AmbilightBackdropSample[],
  pageTone: AmbilightTone,
  baseColors: Readonly<AmbilightBaseColors>,
): AmbilightTone {
  if (samples.length === 0) return pageTone
  const base = baseColors[pageTone]
  const values = samples.map((sample) => sampleLuminance(sample, base))
  const lightSummary = summarizeBackdrop(values, 'light')
  const darkSummary = summarizeBackdrop(values, 'dark')

  if (pageTone === 'dark') {
    return darkSummary.score < LIGHT_INK_MIN_SCORE && lightSummary.score >= LIGHT_TO_DARK_MIN_SCORE
      ? 'light'
      : 'dark'
  }
  return lightSummary.score < DARK_INK_MIN_SCORE &&
    darkSummary.score >= lightSummary.score * DARK_TO_LIGHT_ADVANTAGE
    ? 'dark'
    : 'light'
}

/**
 * 为单个透明环境光区域计算期望的文字极性（深字 'light' / 浅字 'dark'）与对应背景亮度。
 * 偏重在暗色与中等亮度彩色光晕上稳定使用纯白字，仅在背景确实足够亮时才切回深字。
 */
export function evaluateRegionBackdrop(
  samples: readonly AmbilightBackdropSample[],
  pageTone: AmbilightTone,
  baseColors: Readonly<AmbilightBaseColors>,
  currentTone?: AmbilightTone,
  preferredTone: AmbilightTone = pageTone,
): AmbilightRegionDecision {
  const base = baseColors[pageTone]
  const values = samples.map((sample) => sampleLuminance(sample, base))
  const lightSummary = summarizeBackdrop(values, 'light')
  const darkSummary = summarizeBackdrop(values, 'dark')

  let desiredTone: AmbilightTone
  if (!currentTone) {
    if (preferredTone === 'dark' && darkSummary.score >= UNIFIED_LIGHT_INK_MIN_SCORE) {
      desiredTone = 'dark'
    } else if (
      lightSummary.score < DARK_INK_MIN_SCORE &&
      darkSummary.score >= lightSummary.score * DARK_TO_LIGHT_ADVANTAGE
    ) {
      desiredTone = 'dark'
    } else if (
      pageTone === 'dark' &&
      !(darkSummary.score < LIGHT_INK_MIN_SCORE && lightSummary.score >= LIGHT_TO_DARK_MIN_SCORE)
    ) {
      desiredTone = 'dark'
    } else {
      desiredTone = 'light'
    }
  } else if (currentTone === 'dark') {
    desiredTone =
      darkSummary.score < LIGHT_INK_MIN_SCORE && lightSummary.score >= LIGHT_TO_DARK_MIN_SCORE
        ? 'light'
        : 'dark'
  } else {
    const needsLightInk =
      lightSummary.score < DARK_INK_MIN_SCORE &&
      darkSummary.score >= lightSummary.score * DARK_TO_LIGHT_ADVANTAGE
    const canRejoinUnifiedLightInk =
      preferredTone === 'dark' && darkSummary.score >= UNIFIED_LIGHT_INK_MIN_SCORE + 0.3
    desiredTone = needsLightInk || canRejoinUnifiedLightInk ? 'dark' : 'light'
  }

  const activeTone = currentTone ?? desiredTone
  const currentScore = activeTone === 'light' ? lightSummary.score : darkSummary.score
  const oppositeScore = activeTone === 'light' ? darkSummary.score : lightSummary.score
  const urgent =
    desiredTone !== activeTone &&
    currentScore < EMERGENCY_CONTRAST_SCORE &&
    oppositeScore >= currentScore * 1.5

  return {
    desiredTone,
    backdrops: {
      light: {
        typical: quantizeLuminance(lightSummary.typical),
        worst: quantizeLuminance(lightSummary.worst),
      },
      dark: {
        typical: quantizeLuminance(darkSummary.typical),
        worst: quantizeLuminance(darkSummary.worst),
      },
    },
    currentScore,
    urgent,
  }
}

/**
 * 为指定极性与背景亮度选择离散灰阶档位（带迟滞），减少播放期无感知的小幅灰阶跳动与样式重算。
 */
export function resolveAmbilightTier(
  tone: AmbilightTone,
  backdrop: AmbilightBackdrop,
  previousTier?: number,
): number {
  const worst = backdrop.worst
  if (tone === 'dark') {
    const threshold = 0.08
    if (previousTier === 0) return worst >= threshold + TIER_HYSTERESIS ? 1 : 0
    if (previousTier === 1) return worst <= threshold - TIER_HYSTERESIS ? 0 : 1
    return worst < threshold ? 0 : 1
  }

  const highThreshold = 0.65
  const midThreshold = 0.35
  if (previousTier === 0) {
    if (worst < midThreshold - TIER_HYSTERESIS) return 2
    if (worst < highThreshold - TIER_HYSTERESIS) return 1
    return 0
  }
  if (previousTier === 1) {
    if (worst >= highThreshold + TIER_HYSTERESIS) return 0
    if (worst < midThreshold - TIER_HYSTERESIS) return 2
    return 1
  }
  if (previousTier === 2) {
    if (worst >= highThreshold + TIER_HYSTERESIS) return 0
    if (worst >= midThreshold + TIER_HYSTERESIS) return 1
    return 2
  }
  if (worst >= highThreshold) return 0
  if (worst >= midThreshold) return 1
  return 2
}

export function getAmbilightTextColorsForTier(
  tone: AmbilightTone,
  tier: number,
): readonly string[] {
  const palettes = tone === 'light' ? DARK_INK_PALETTES : LIGHT_INK_PALETTES
  return palettes[Math.min(palettes.length - 1, Math.max(0, tier))]
}
