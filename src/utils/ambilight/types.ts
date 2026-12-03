export type AmbilightScope = 'page' | 'all' | 'letterbox'

export type AmbilightDiffusionMode = 'gaussian' | 'poisson'

export type AmbilightDiffusionQuality = 'ultra-low' | 'low' | 'medium' | 'high' | 'ultra-high'

export interface AmbilightEngineOptions {
  enabled: boolean
  strength: number
  spread: number
  smoothing: number
  blur: number
  saturation: number
  fps: number
  diffusion: AmbilightDiffusionMode
  diffusionQuality: AmbilightDiffusionQuality
  diffusionDecay: number
  diffusionIterations: number
  diffusionFeather: number
}

// 环境光用于默认与宽屏播放器，以及可选的全屏、网页全屏与 Bewly 宽屏黑边适配
export type AmbilightDisplayMode = 'normal' | 'theater' | 'fullscreen' | 'mini'

export type AmbilightTone = 'light' | 'dark'

export type AmbilightRgb = readonly [number, number, number]

// 页面上用于估算文字背景的采样点（视口坐标），region 为所属文字区域
export interface AmbilightBackdropAnchor {
  region: string
  x: number
  y: number
}

// 某个采样点下的光晕：glow 为经滤镜后的 sRGB 通道（0..1），alpha 为其叠在页面底色上的不透明度
export interface AmbilightBackdropSample {
  region: string
  glow: AmbilightRgb
  alpha: number
}

export interface AmbilightBackdropProbe {
  getAnchors: () => AmbilightBackdropAnchor[]
  onSample: (samples: AmbilightBackdropSample[]) => void
  onSleep?: () => void
}
