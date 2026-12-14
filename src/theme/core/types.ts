export type BaseStyle = 'classic' | 'flat'
export type ShadowLevel = 'off' | 'soft' | 'normal'
export type ThemeControlScope = 'both' | 'light' | 'dark'
export type VideoPageSurfaceStyleOption = 'seamless' | 'card'
export type ThemeNumberUnit = 'px' | '%' | 'deg' | 'rem' | 'em' | 'ms' | ''
export type ThemeCustomCssVarTarget = `cssVar:--theme-${string}`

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

export interface ThemeBilibiliStyle {
  /** 原站页面主背景色（映射 --bg1 与页面底色） */
  pageBg?: string
  /** 原站次级容器与卡片底色（映射 --bg2 / --graph_bg_regular） */
  cardBg?: string
  /** 原站悬浮卡片与弹层底色（映射 --bg1_float / --bg2_float） */
  floatBg?: string
  /** 原站主文字色（映射 --text1） */
  text?: string
  /** 原站次级文字色（映射 --text2） */
  secondaryText?: string
  /** 原站分割线色层（映射 --line_light / --line_regular / --line_bold） */
  line?: ColorLayer
  /** 原站品牌强调色（映射 --brand_pink / --brand_blue / --text_link） */
  brandAccent?: string
  /** 播放器控件强调色（映射 --bpx-fn-color / --bpx-primary-color） */
  playerAccent?: string
  /** 视频播放器圆角（0–24px，覆盖圆角播放器圆角） */
  playerRadiusPx?: number
  /** 是否启用圆角视频播放器（缺省沿用插件设置） */
  roundedPlayer?: boolean
  /** 视频页沉浸式表面形态（缺省沿用插件设置） */
  videoPageSurface?: VideoPageSurfaceStyleOption
  /** 视频页分组卡片面板不透明度（0–100%） */
  videoPanelOpacityPct?: number
  /** 视频页分组卡片次级按钮不透明度（0–100%） */
  videoControlOpacityPct?: number
  /** 评论区卡片/输入框与标签表面色层 */
  commentSurface?: ColorLayer
}

export interface ThemeBilibiliPatch {
  pageBg?: string
  cardBg?: string
  floatBg?: string
  text?: string
  secondaryText?: string
  line?: Partial<ColorLayer>
  brandAccent?: string
  playerAccent?: string
  playerRadiusPx?: number
  roundedPlayer?: boolean
  videoPageSurface?: VideoPageSurfaceStyleOption
  videoPanelOpacityPct?: number
  videoControlOpacityPct?: number
  commentSurface?: Partial<ColorLayer>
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
  /** 可选 B 站原站页面结构化样式配置（跟随「适应其他页面样式」生效） */
  bilibili?: ThemeBilibiliStyle
  /** 可选主题自有 CSS 自定义变量（键名限定 --theme-*） */
  customVars?: Record<string, string>
}

export type ThemeBuiltinNumericControlTarget =
  | 'glass.blurPx'
  | 'glass.saturationPct'
  | 'palette.surface.opacityPct'
  | 'palette.border.opacityPct'
  | 'radii.cardPx'
  | 'radii.controlPx'
  | 'radii.segmentPx'
  | 'radii.selectionPx'
  | 'topBar.blurPx'
  | 'topBar.opacityPct'
  | 'topBar.edge.opacityPct'
  | 'topBar.scrollDistancePx'
  | 'segment.track.opacityPct'
  | 'segment.selection.opacityPct'
  | 'dock.track.opacityPct'
  | 'dock.selection.opacityPct'
  | 'wallpaperOverlay.blurPx'
  | 'wallpaperOverlay.opacityPct'
  | 'wallpaperOverlay.angleDeg'
  | 'bilibili.line.opacityPct'
  | 'bilibili.playerRadiusPx'
  | 'bilibili.commentSurface.opacityPct'
  | 'bilibili.videoPanelOpacityPct'
  | 'bilibili.videoControlOpacityPct'

export type ThemeNumericControlTarget = ThemeBuiltinNumericControlTarget | ThemeCustomCssVarTarget

export type ThemeBuiltinColorControlTarget =
  | 'palette.accent'
  | 'palette.canvas'
  | 'palette.text'
  | 'palette.secondary'
  | 'palette.surface.color'
  | 'palette.border.color'
  | 'topBar.tint'
  | 'topBar.foreground'
  | 'topBar.edge.color'
  | 'segment.track.color'
  | 'segment.selection.color'
  | 'segment.text'
  | 'segment.selectedText'
  | 'dock.track.color'
  | 'dock.selection.color'
  | 'bilibili.pageBg'
  | 'bilibili.cardBg'
  | 'bilibili.floatBg'
  | 'bilibili.text'
  | 'bilibili.secondaryText'
  | 'bilibili.line.color'
  | 'bilibili.brandAccent'
  | 'bilibili.playerAccent'
  | 'bilibili.commentSurface.color'

export type ThemeColorControlTarget = ThemeBuiltinColorControlTarget | ThemeCustomCssVarTarget

export interface ThemeVariantPatch {
  shadow?: ShadowLevel
  glass?: Partial<ThemeGlass>
  radii?: Partial<ThemeRadii>
  palette?: {
    accent?: string
    canvas?: string
    text?: string
    secondary?: string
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
  wallpaperOverlay?: WallpaperOverlay
  bilibili?: ThemeBilibiliPatch
  customVars?: Record<string, string>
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
  unit?: ThemeNumberUnit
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
  /** 可选 B 站原站页面自定义样式表（来自主题包根目录 bilibili.css） */
  bilibiliCss?: string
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

export interface ResolvedBilibiliTheme {
  /** 当前主题在当前明暗模式下是否包含 B 站原站样式覆写或 bilibili.css */
  hasOverrides: boolean
  /** 写入宿主 :root 的 B 站适配变量（--bew-bili-*） */
  cssVariables: Record<string, string>
  /** 注入到 B 站宿主文档的合并样式表（原站变量覆写 + bilibili.css） */
  styleSheetCss: string
  /** 主题指定的圆角播放器状态（缺省沿用插件设置） */
  roundedPlayer?: boolean
  /** 主题指定的视频页沉浸式表面形态（缺省沿用插件设置） */
  videoPageSurface?: VideoPageSurfaceStyleOption
}

export interface ResolvedTheme {
  manifest: ThemeManifest
  baseStyle: BaseStyle
  isDark: boolean
  accentColor: string
  darkBaseColor: string
  cssVariables: Record<string, string>
  /** 主题包自声明的 --theme-* 自定义 CSS 变量 */
  customCssVariables: Record<string, string>
  classes: {
    flat: boolean
    disableFrostedGlass: boolean
    disableShadow: boolean
  }
  topBar: ResolvedTopBar
  wallpaperOverlay: ResolvedWallpaperOverlay
  bilibili: ResolvedBilibiliTheme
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
