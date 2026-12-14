export type BaseStyle = 'classic' | 'flat'
export type ShadowLevel = 'off' | 'soft' | 'normal'
export type ThemeControlScope = 'both' | 'light' | 'dark'

export interface ColorLayer {
  color: string
  opacityPct: number
}

export interface WallpaperOverlayStop {
  atPct: number
  color: string
  opacityPct: number
}

export interface WallpaperOverlay {
  blurPx: number
  angleDeg: number
  stops: WallpaperOverlayStop[]
}

export interface ThemePalette {
  accent: string
  canvas: string
  text: string
  secondary: string
  surface: ColorLayer
  border: ColorLayer
}

export interface ThemeGlass {
  blurPx: number
  saturationPct: number
}

export interface ThemeRadii {
  cardPx: number
  controlPx: number
  segmentPx: number
  selectionPx: number
}

export interface ThemeTopBar {
  tint: string
  foreground: string
  blurPx: number
  edge: ColorLayer
  atTopPct: number[]
  scrolledPct: number[]
  scrollDistancePx: number
}

export interface ThemeSegment {
  track: ColorLayer
  selection: ColorLayer
  text: string
  selectedText: string
}

export interface ThemeDock {
  track: ColorLayer
  selection: ColorLayer
}

export interface ThemeVariant {
  palette: ThemePalette
  glass: ThemeGlass
  radii: ThemeRadii
  shadow: ShadowLevel
  topBar: ThemeTopBar
  segment: ThemeSegment
  dock: ThemeDock
  wallpaperOverlay?: WallpaperOverlay
}

export type ThemeNumericControlTarget =
  | 'glass.blurPx'
  | 'glass.saturationPct'
  | 'palette.surface.opacityPct'
  | 'palette.border.opacityPct'
  | 'radii.cardPx'
  | 'radii.controlPx'
  | 'radii.segmentPx'
  | 'topBar.blurPx'
  | 'topBar.opacityPct'
  | 'topBar.scrollDistancePx'
  | 'wallpaperOverlay.blurPx'
  | 'wallpaperOverlay.opacityPct'

export type ThemeColorControlTarget =
  | 'palette.accent'
  | 'palette.canvas'
  | 'topBar.tint'
  | 'segment.selection.color'
  | 'dock.selection.color'

export interface ThemeVariantPatch {
  shadow?: ShadowLevel
  glass?: Partial<ThemeGlass>
  palette?: {
    canvas?: string
    surface?: Partial<ColorLayer>
    border?: Partial<ColorLayer>
  }
  topBar?: {
    tint?: string
    foreground?: string
    blurPx?: number
    edge?: Partial<ColorLayer>
    atTopPct?: number[]
    scrolledPct?: number[]
    scrollDistancePx?: number
  }
  segment?: {
    track?: Partial<ColorLayer>
    selection?: Partial<ColorLayer>
    text?: string
    selectedText?: string
  }
  dock?: {
    track?: Partial<ColorLayer>
    selection?: Partial<ColorLayer>
  }
}

export interface ThemeControlPatchByScheme {
  light?: ThemeVariantPatch
  dark?: ThemeVariantPatch
}

export interface ThemeControlBase {
  id: string
  label: string
  description?: string
  scope?: ThemeControlScope
}

export interface ThemeNumberControl extends ThemeControlBase {
  type: 'number'
  target: ThemeNumericControlTarget
  min: number
  max: number
  step: number
  unit?: 'px' | '%'
  defaultValue: number
}

export interface ThemeColorControl extends ThemeControlBase {
  type: 'color'
  target: ThemeColorControlTarget
  defaultValue: string
  presets?: string[]
  /** 仅对 palette.canvas 生效：同步派生深/浅色卡片、顶栏与轨道的协调色。 */
  syncSurfaces?: boolean
}

export interface ThemeSelectControlOption {
  value: string
  label: string
  patch: ThemeVariantPatch
  lightPatch?: ThemeVariantPatch
  darkPatch?: ThemeVariantPatch
}

export interface ThemeSelectControl extends ThemeControlBase {
  type: 'select'
  defaultValue: string
  options: ThemeSelectControlOption[]
}

export interface ThemeBooleanControl extends ThemeControlBase {
  type: 'boolean'
  defaultValue: boolean
  whenTrue?: ThemeVariantPatch
  whenFalse?: ThemeVariantPatch
  whenTrueLight?: ThemeVariantPatch
  whenTrueDark?: ThemeVariantPatch
  whenFalseLight?: ThemeVariantPatch
  whenFalseDark?: ThemeVariantPatch
}

export type ThemeControlDefinition =
  | ThemeNumberControl
  | ThemeColorControl
  | ThemeSelectControl
  | ThemeBooleanControl

export type ThemeControlValue = number | string | boolean
export type ThemeControlValues = Record<string, ThemeControlValue>

export interface ThemeManifest {
  schemaVersion: 1
  id: string
  name: string
  author: string
  version: string
  baseStyle: BaseStyle
  controls?: ThemeControlDefinition[]
}

export interface ThemeV1 {
  manifest: ThemeManifest
  light: ThemeVariant
  dark: ThemeVariant
}

export type ThemeErrorCode =
  | 'BAD_ARCHIVE'
  | 'SIZE_LIMIT'
  | 'UNSUPPORTED_SCHEMA'
  | 'INVALID_FIELD'
  | 'INVALID_GEOMETRY'
  | 'INSTALL_CONFLICT'
  | 'STORAGE_FAILED'

export interface ThemeError {
  code: ThemeErrorCode
  path: string
  detail: string
  params?: Record<string, string | number>
}

export type Result<T> = { ok: true; value: T } | { ok: false; errors: ThemeError[] }

export interface DisplayContext {
  isDark: boolean
  wallpaperReady: boolean
  useThemeWallpaperOverlay: boolean
  accentOverride?: string
  controlValues?: ThemeControlValues
  reduceTransparency: boolean
  disableShadow: boolean
  reduceMotion: boolean
}

export interface ResolvedTopBar {
  tint: string
  foreground: string
  isLightForeground: boolean
  blurPx: number
  edgeCss: string
  edgeVisible: boolean
  atTopPct: number[]
  scrolledPct: number[]
  scrollDistancePx: number
  solid: boolean
  /** 顶栏底边完全透明且无底边线时，对模糊层做平滑渐隐避免 64px 处硬切边。 */
  softBlurEdge: boolean
}

export interface ResolvedWallpaperOverlay {
  source: 'none' | 'theme' | 'fallback'
  blurPx: number
  backgroundCss: string
  maskOpacityPct: number
}

export interface ResolvedTheme {
  manifest: ThemeManifest
  baseStyle: BaseStyle
  isDark: boolean
  accentColor: string
  darkBaseColor: string
  cssVariables: Record<string, string>
  classes: {
    flat: boolean
    disableFrostedGlass: boolean
    disableShadow: boolean
  }
  topBar: ResolvedTopBar
  wallpaperOverlay: ResolvedWallpaperOverlay
  effects: {
    blurEnabled: boolean
    shadowEnabled: boolean
    motionReduced: boolean
  }
}

export interface ReadabilityWarning {
  variant: 'light' | 'dark'
  slot: 'text' | 'secondary' | 'topBar' | 'segmentSelection'
  ratio: number
  requiredRatio: number
}
