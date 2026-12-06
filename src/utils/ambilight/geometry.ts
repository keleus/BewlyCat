import type { AmbilightDisplayMode } from './types'

interface Size {
  width: number
  height: number
}

export interface Rect {
  left: number
  top: number
  width: number
  height: number
}

interface LetterboxMargins {
  left: number
  top: number
  right: number
  bottom: number
  max: number
}

export interface GlowGeometry extends Rect {
  marginX: number
  marginY: number
  blur: number
}

// 计算视频画面在视口中的实际绘制矩形；传入变换前布局尺寸时，先按 contain 适配再按最终
// BoundingClientRect 映射到屏幕坐标，兼容播放比例与画面缩放变换。
export function contentRect(
  rect: Rect,
  vw: number,
  vh: number,
  fit: string = 'contain',
  layoutSize?: Size,
): Rect {
  if (!vw || !vh || fit === 'fill' || fit === 'cover') return { ...rect }

  const boxWidth = layoutSize && layoutSize.width > 0 ? layoutSize.width : rect.width
  const boxHeight = layoutSize && layoutSize.height > 0 ? layoutSize.height : rect.height
  const scale = Math.min(boxWidth / vw, boxHeight / vh)
  const width = vw * scale * (rect.width / boxWidth)
  const height = vh * scale * (rect.height / boxHeight)
  return {
    left: rect.left + (rect.width - width) / 2,
    top: rect.top + (rect.height - height) / 2,
    width,
    height,
  }
}

export function letterboxMargins(stage: Rect, content: Rect): LetterboxMargins {
  const left = Math.max(0, content.left - stage.left)
  const top = Math.max(0, content.top - stage.top)
  const right = Math.max(0, stage.left + stage.width - (content.left + content.width))
  const bottom = Math.max(0, stage.top + stage.height - (content.top + content.height))
  return {
    left,
    top,
    right,
    bottom,
    max: Math.max(left, top, right, bottom),
  }
}

export function glowGeometry(
  rect: Rect,
  viewport: Size,
  spread: number,
  blur: number,
  mode: AmbilightDisplayMode = 'normal',
): GlowGeometry {
  const immersive = mode !== 'normal'
  const effectiveBlur = blur > 0 ? (immersive ? Math.max(100, blur * 1.4) : blur) : 0
  const baseX = immersive ? Math.max(240, (viewport.width - rect.width) / 2 + 130) : 100
  const baseY = immersive ? Math.max(180, Math.min(300, viewport.height * 0.23)) : 100

  // 泊松模式没有模糊，因此不额外预留 bleed。
  const bleed = effectiveBlur > 0 ? Math.ceil(effectiveBlur * 3) + 2 : 0
  // 以视频到视口最远一侧的真实距离计算满屏半径（默认模式下播放器偏左上，不能按居中假设），
  // 纵向用 viewport.height - rect.height 保证不随页面滚动重算布局。
  const maxHorizontalGap = Math.max(
    Math.max(0, rect.left),
    Math.max(0, viewport.width - (rect.left + rect.width)),
    Math.max(0, (viewport.width - rect.width) / 2),
  )
  const maxVerticalGap = Math.max(0, viewport.height - rect.height)
  const reachX = Math.max(baseX, maxHorizontalGap + bleed)
  const reachY = Math.max(baseY, maxVerticalGap + bleed)

  // 0–100% 映射为从贴边局部光晕到完整铺满视口：
  // 0–40% 为局部光晕（40% 对应原 100% 默认范围），40–100% 平滑扩展至铺满视口。
  const normalized = Math.max(0, Math.min(100, spread))
  const local = 0.3 + 0.7 * Math.min(normalized / 40, 1)
  const fill = Math.max(0, (normalized - 40) / 60)
  const marginX = baseX * local + (reachX - baseX) * fill
  const marginY = baseY * local + (reachY - baseY) * fill

  return {
    left: rect.left - marginX,
    top: rect.top - marginY,
    width: rect.width + 2 * marginX,
    height: rect.height + 2 * marginY,
    marginX,
    marginY,
    blur: effectiveBlur,
  }
}
