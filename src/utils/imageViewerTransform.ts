export interface ImageViewerTransformState {
  rotation: number
  flipX: boolean
  flipY: boolean
}

export interface ImageViewerViewportTransform {
  panX: number
  panY: number
  scale: number
}

export function createDefaultImageViewerTransform(): ImageViewerTransformState {
  return {
    rotation: 0,
    flipX: false,
    flipY: false,
  }
}

export function normalizeRotationDegrees(degrees: number): number {
  return ((degrees % 360) + 360) % 360
}

export function isImageViewerTransformed(state: ImageViewerTransformState): boolean {
  return normalizeRotationDegrees(state.rotation) !== 0 || state.flipX || state.flipY
}

/**
 * 按屏幕视角旋转 90°。
 * 渲染顺序为先 rotate 再屏幕坐标 scale(flipX, flipY)，因此存在单轴镜像时旋转方向取反，
 * 确保用户在翻转后点击顺/逆时针旋转仍与屏幕视觉方向一致。
 */
export function rotateImageViewer(state: ImageViewerTransformState, delta: 90 | -90): void {
  const effectiveDelta = state.flipX !== state.flipY ? -delta : delta
  state.rotation = normalizeRotationDegrees(state.rotation + effectiveDelta)
}

export function toggleImageViewerFlipX(state: ImageViewerTransformState): void {
  state.flipX = !state.flipX
}

export function toggleImageViewerFlipY(state: ImageViewerTransformState): void {
  state.flipY = !state.flipY
}

export function resetImageViewerOrientation(state: ImageViewerTransformState): void {
  state.rotation = 0
  state.flipX = false
  state.flipY = false
}

export function buildImageViewerCssTransform(
  state: ImageViewerTransformState,
  viewport: ImageViewerViewportTransform,
): string {
  const scaleX = state.flipX ? -1 : 1
  const scaleY = state.flipY ? -1 : 1
  return `translate3d(${viewport.panX}px, ${viewport.panY}px, 0) scale(${viewport.scale}) scale(${scaleX}, ${scaleY}) rotate(${state.rotation}deg)`
}

/**
 * 通过独立 CSS 属性 rotate / scale 作用于图片节点，避免覆盖第三方查看器（如 PhotoSwipe）的 transform。
 * CSS Transforms Level 2 中独立属性按 rotate 在外、scale 在内生效，旋转 90°/270° 时需互换镜像轴以保持屏幕方向语义。
 */
export function applyImageViewerIndependentTransform(
  image: HTMLElement,
  state: ImageViewerTransformState,
): void {
  if (!isImageViewerTransformed(state)) {
    clearImageViewerIndependentTransform(image)
    return
  }

  const rotation = normalizeRotationDegrees(state.rotation)
  const quarterTurn = rotation % 180 !== 0
  const scaleX = (quarterTurn ? state.flipY : state.flipX) ? -1 : 1
  const scaleY = (quarterTurn ? state.flipX : state.flipY) ? -1 : 1
  image.style.setProperty('rotate', `${rotation}deg`)
  image.style.setProperty('scale', `${scaleX} ${scaleY}`)
}

export function clearImageViewerIndependentTransform(image: HTMLElement): void {
  image.style.removeProperty('rotate')
  image.style.removeProperty('scale')
}

export type ImageViewerActionIcon = 'rotate-ccw' | 'rotate-cw' | 'flip-h' | 'flip-v' | 'reset'

const SVG_NS = 'http://www.w3.org/2000/svg'

const ACTION_ICON_PATHS: Record<ImageViewerActionIcon, string[]> = {
  'rotate-ccw': [
    'M15 4.55a8 8 0 0 0 -6 14.9m0 -4.45v5h-5',
    'M18.37 7.16l0 .01',
    'M13 19.94l0 .01',
    'M16.84 18.37l0 .01',
    'M19.37 15.1l0 .01',
    'M19.94 11l0 .01',
  ],
  'rotate-cw': [
    'M9 4.55a8 8 0 0 1 6 14.9m0 -4.45v5h5',
    'M5.63 7.16l0 .01',
    'M4.06 11l0 .01',
    'M4.63 15.1l0 .01',
    'M7.16 18.37l0 .01',
    'M11 19.94l0 .01',
  ],
  // 左右镜像（沿竖直中轴翻转）
  'flip-h': ['M12 3v18', 'M16 7v10h5z', 'M8 7v10h-5z'],
  // 上下镜像（沿水平中轴翻转）
  'flip-v': ['M3 12h18', 'M7 16h10l-10 5z', 'M7 8h10l-10 -5z'],
  reset: [
    'M3.06 13a9 9 0 1 0 .49 -4.087l.05 -.113',
    'M3 4.001v5h5',
    'M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
  ],
}

/** 创建不依赖 UnoCSS 的宿主内联 SVG 图标（Tabler 风格）。 */
export function createImageViewerActionSvg(icon: ImageViewerActionIcon): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', '18')
  svg.setAttribute('height', '18')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '2')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')

  for (const d of ACTION_ICON_PATHS[icon]) {
    const path = document.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', d)
    svg.appendChild(path)
  }
  return svg
}
