import {
  compositeHexOver,
  contrastRatio,
  hexToCssRgba,
  hexToRgb,
  isHexColor,
  mixHex,
  normalizeHexColor,
  pickReadableForeground,
  relativeLuminance,
} from './color'
import type {
  DisplayContext,
  ReadabilityWarning,
  ResolvedBilibiliTheme,
  ResolvedTheme,
  ResolvedTopBar,
  ResolvedWallpaperOverlay,
  ShadowLevel,
  ThemeBilibiliStyle,
  ThemeControlDefinition,
  ThemeControlValues,
  ThemeV1,
  ThemeVariant,
  ThemeVariantPatch,
  WallpaperOverlay,
} from './types'
import { extractCustomCssVarFromTarget, sanitizeControlValues } from './validate'

const SHADOW_TABLE: Record<
  'light' | 'dark',
  Record<ShadowLevel, { s1: string; s2: string; s3: string; s4: string }>
> = {
  light: {
    off: {
      s1: '0 0 0 transparent',
      s2: '0 0 0 transparent',
      s3: '0 0 0 transparent',
      s4: '0 0 0 transparent',
    },
    soft: {
      s1: '0 1px 2px rgb(15 23 42 / 0.05), 0 1px 3px rgb(15 23 42 / 0.03)',
      s2: '0 4px 12px rgb(15 23 42 / 0.07), 0 1px 3px rgb(15 23 42 / 0.04)',
      s3: '0 10px 28px rgb(15 23 42 / 0.1), 0 2px 6px rgb(15 23 42 / 0.05)',
      s4: '0 18px 44px rgb(15 23 42 / 0.14), 0 4px 12px rgb(15 23 42 / 0.06)',
    },
    normal: {
      s1: '0 4px 6px -1px rgb(0 0 0 / 0.08), 0 2px 4px -2px rgb(0 0 0 / 0.04)',
      s2: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.06)',
      s3: '0 20px 25px -5px rgb(0 0 0 / 0.12), 0 8px 10px -6px rgb(0 0 0 / 0.08)',
      s4: '0 34px 50px -20px rgb(0 0 0 / 0.14), 0 32px 45px -12px rgb(0 0 0 / 0.1), 0 30px 40px -8px rgb(0 0 0 / 0.12)',
    },
  },
  dark: {
    off: {
      s1: '0 0 0 transparent',
      s2: '0 0 0 transparent',
      s3: '0 0 0 transparent',
      s4: '0 0 0 transparent',
    },
    soft: {
      s1: '0 1px 3px rgb(0 0 0 / 0.22), 0 0 0 0.5px rgb(0 0 0 / 0.28)',
      s2: '0 6px 18px rgb(0 0 0 / 0.28), 0 1px 3px rgb(0 0 0 / 0.2), 0 0 0 0.5px rgb(0 0 0 / 0.36)',
      s3: '0 12px 32px rgb(0 0 0 / 0.38), 0 2px 8px rgb(0 0 0 / 0.24), 0 0 0 0.5px rgb(0 0 0 / 0.42)',
      s4: '0 20px 52px rgb(0 0 0 / 0.48), 0 4px 14px rgb(0 0 0 / 0.28), 0 0 0 0.5px rgb(0 0 0 / 0.48)',
    },
    normal: {
      s1: '0 4px 6px -1px rgb(0 0 0 / 0.08), 0 2px 4px -2px rgb(0 0 0 / 0.06)',
      s2: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.08)',
      s3: '0 20px 25px -5px rgb(0 0 0 / 0.12), 0 8px 10px -6px rgb(0 0 0 / 0.1)',
      s4: '0 34px 50px -20px rgb(0 0 0 / 0.14), 0 32px 45px -12px rgb(0 0 0 / 0.12), 0 30px 40px -8px rgb(0 0 0 / 0.14)',
    },
  },
}

/** 主题运行时唯一允许写入和清理的 CSS 变量白名单。 */
export const MANAGED_THEME_CSS_VARS = [
  '--bew-theme-color',
  '--bew-dark-base-color',
  '--bew-bg',
  '--bew-bg-rgb',
  '--bew-homepage-bg',
  '--bew-homepage-bg-mask',
  '--bew-text-1',
  '--bew-text-2',
  '--bew-text-3',
  '--bew-text-4',
  '--bew-content-opacity',
  '--bew-elevated-opacity',
  '--bew-content',
  '--bew-content-hover',
  '--bew-content-alt',
  '--bew-content-alt-hover',
  '--bew-content-solid',
  '--bew-content-solid-hover',
  '--bew-content-alt-solid',
  '--bew-content-alt-solid-hover',
  '--bew-elevated',
  '--bew-elevated-hover',
  '--bew-elevated-alt',
  '--bew-elevated-alt-hover',
  '--bew-elevated-solid',
  '--bew-elevated-solid-hover',
  '--bew-elevated-alt-solid',
  '--bew-elevated-alt-solid-hover',
  '--bew-popover-wallpaper-background',
  '--bew-border-color',
  '--bew-popover-border-color',
  '--bew-glass-saturate',
  '--bew-filter-glass-1',
  '--bew-filter-glass-2',
  '--bew-filter-glass-blur-1',
  '--bew-filter-glass-blur-2',
  '--bew-radius',
  '--bew-card-radius',
  '--bew-media-radius',
  '--bew-panel-radius',
  '--bew-interactive-radius',
  '--bew-segment-radius',
  '--bew-control-item-radius',
  '--bew-liquid-indicator-radius',
  '--bew-flat-tag-radius',
  '--bew-shadow-1',
  '--bew-shadow-2',
  '--bew-shadow-3',
  '--bew-shadow-4',
  '--bew-control-background',
  '--bew-segment-surface-background',
  '--bew-segment-inline-bg',
  '--bew-segment-item-color',
  '--bew-segment-item-active-bg',
  '--bew-segment-item-active-color',
  '--bew-liquid-indicator-bg',
  '--bew-dock-track-bg',
  '--bew-dock-active-bg',
  '--bew-dock-active-color',
  '--bew-top-bar-fg',
  '--bew-top-bar-ink',
  '--bew-top-bar-flat-bg',
  '--bew-top-bar-flat-border',
] as const

/** B 站原站页面适配受管变量白名单（仅在启用主题 B 站样式时写入宿主根节点）。 */
export const MANAGED_BILIBILI_CSS_VARS = [
  '--bew-bili-brand',
  '--bew-bili-player-accent',
  '--bew-bili-player-radius',
  '--bew-bili-bg1',
  '--bew-bili-bg1-rgb',
  '--bew-bili-bg2',
  '--bew-bili-bg3',
  '--bew-bili-float',
  '--bew-bili-text1',
  '--bew-bili-text2',
  '--bew-bili-line-light',
  '--bew-bili-line-regular',
  '--bew-bili-line-bold',
  '--bew-bili-comment-bg',
  '--bew-bili-video-panel-alpha',
  '--bew-bili-video-control-alpha',
  '--bew-bili-video-control-hover-alpha',
] as const

function cloneBilibiliStyle(bili: ThemeBilibiliStyle): ThemeBilibiliStyle {
  return {
    ...(bili.pageBg !== undefined ? { pageBg: bili.pageBg } : {}),
    ...(bili.cardBg !== undefined ? { cardBg: bili.cardBg } : {}),
    ...(bili.floatBg !== undefined ? { floatBg: bili.floatBg } : {}),
    ...(bili.text !== undefined ? { text: bili.text } : {}),
    ...(bili.secondaryText !== undefined ? { secondaryText: bili.secondaryText } : {}),
    ...(bili.line ? { line: { ...bili.line } } : {}),
    ...(bili.brandAccent !== undefined ? { brandAccent: bili.brandAccent } : {}),
    ...(bili.playerAccent !== undefined ? { playerAccent: bili.playerAccent } : {}),
    ...(bili.playerRadiusPx !== undefined ? { playerRadiusPx: bili.playerRadiusPx } : {}),
    ...(bili.roundedPlayer !== undefined ? { roundedPlayer: bili.roundedPlayer } : {}),
    ...(bili.videoPageSurface !== undefined ? { videoPageSurface: bili.videoPageSurface } : {}),
    ...(bili.videoPanelOpacityPct !== undefined
      ? { videoPanelOpacityPct: bili.videoPanelOpacityPct }
      : {}),
    ...(bili.videoControlOpacityPct !== undefined
      ? { videoControlOpacityPct: bili.videoControlOpacityPct }
      : {}),
    ...(bili.commentSurface ? { commentSurface: { ...bili.commentSurface } } : {}),
  }
}

function ensureBilibiliStyle(variant: ThemeVariant): ThemeBilibiliStyle {
  variant.bilibili ??= {}
  return variant.bilibili
}

function ensureCustomVars(variant: ThemeVariant): Record<string, string> {
  variant.customVars ??= {}
  return variant.customVars
}

function cloneVariant(variant: ThemeVariant): ThemeVariant {
  return {
    palette: {
      accent: variant.palette.accent,
      canvas: variant.palette.canvas,
      text: variant.palette.text,
      secondary: variant.palette.secondary,
      surface: { ...variant.palette.surface },
      border: { ...variant.palette.border },
    },
    glass: { ...variant.glass },
    radii: { ...variant.radii },
    shadow: variant.shadow,
    topBar: {
      tint: variant.topBar.tint,
      foreground: variant.topBar.foreground,
      blurPx: variant.topBar.blurPx,
      edge: { ...variant.topBar.edge },
      atTopPct: [...variant.topBar.atTopPct],
      scrolledPct: [...variant.topBar.scrolledPct],
      scrollDistancePx: variant.topBar.scrollDistancePx,
    },
    segment: {
      track: { ...variant.segment.track },
      selection: { ...variant.segment.selection },
      text: variant.segment.text,
      selectedText: variant.segment.selectedText,
    },
    dock: {
      track: { ...variant.dock.track },
      selection: { ...variant.dock.selection },
    },
    ...(variant.wallpaperOverlay
      ? {
          wallpaperOverlay: {
            blurPx: variant.wallpaperOverlay.blurPx,
            angleDeg: variant.wallpaperOverlay.angleDeg,
            stops: variant.wallpaperOverlay.stops.map((stop) => ({ ...stop })),
          },
        }
      : {}),
    ...(variant.bilibili ? { bilibili: cloneBilibiliStyle(variant.bilibili) } : {}),
    ...(variant.customVars ? { customVars: { ...variant.customVars } } : {}),
  }
}

function applyVariantPatch(target: ThemeVariant, patch: ThemeVariantPatch | undefined): void {
  if (!patch) return

  if (patch.shadow) target.shadow = patch.shadow

  if (patch.glass) {
    if (patch.glass.blurPx !== undefined) target.glass.blurPx = patch.glass.blurPx
    if (patch.glass.saturationPct !== undefined)
      target.glass.saturationPct = patch.glass.saturationPct
  }

  if (patch.radii) {
    if (patch.radii.cardPx !== undefined) target.radii.cardPx = patch.radii.cardPx
    if (patch.radii.controlPx !== undefined) target.radii.controlPx = patch.radii.controlPx
    if (patch.radii.segmentPx !== undefined) target.radii.segmentPx = patch.radii.segmentPx
    if (patch.radii.selectionPx !== undefined) target.radii.selectionPx = patch.radii.selectionPx
    if (target.radii.selectionPx > target.radii.segmentPx)
      target.radii.selectionPx = target.radii.segmentPx
  }

  if (patch.palette) {
    if (patch.palette.accent !== undefined) target.palette.accent = patch.palette.accent
    if (patch.palette.canvas !== undefined) target.palette.canvas = patch.palette.canvas
    if (patch.palette.text !== undefined) target.palette.text = patch.palette.text
    if (patch.palette.secondary !== undefined) target.palette.secondary = patch.palette.secondary
    if (patch.palette.surface) {
      if (patch.palette.surface.color !== undefined)
        target.palette.surface.color = patch.palette.surface.color
      if (patch.palette.surface.opacityPct !== undefined)
        target.palette.surface.opacityPct = patch.palette.surface.opacityPct
    }
    if (patch.palette.border) {
      if (patch.palette.border.color !== undefined)
        target.palette.border.color = patch.palette.border.color
      if (patch.palette.border.opacityPct !== undefined)
        target.palette.border.opacityPct = patch.palette.border.opacityPct
    }
  }

  if (patch.topBar) {
    if (patch.topBar.tint !== undefined) target.topBar.tint = patch.topBar.tint
    if (patch.topBar.foreground !== undefined) target.topBar.foreground = patch.topBar.foreground
    if (patch.topBar.blurPx !== undefined) target.topBar.blurPx = patch.topBar.blurPx
    if (patch.topBar.edge) {
      if (patch.topBar.edge.color !== undefined) target.topBar.edge.color = patch.topBar.edge.color
      if (patch.topBar.edge.opacityPct !== undefined)
        target.topBar.edge.opacityPct = patch.topBar.edge.opacityPct
    }
    if (patch.topBar.atTopPct) target.topBar.atTopPct = [...patch.topBar.atTopPct]
    if (patch.topBar.scrolledPct) target.topBar.scrolledPct = [...patch.topBar.scrolledPct]
    if (patch.topBar.scrollDistancePx !== undefined)
      target.topBar.scrollDistancePx = patch.topBar.scrollDistancePx
  }

  if (patch.segment) {
    if (patch.segment.track) {
      if (patch.segment.track.color !== undefined)
        target.segment.track.color = patch.segment.track.color
      if (patch.segment.track.opacityPct !== undefined)
        target.segment.track.opacityPct = patch.segment.track.opacityPct
    }
    if (patch.segment.selection) {
      if (patch.segment.selection.color !== undefined)
        target.segment.selection.color = patch.segment.selection.color
      if (patch.segment.selection.opacityPct !== undefined)
        target.segment.selection.opacityPct = patch.segment.selection.opacityPct
    }
    if (patch.segment.text !== undefined) target.segment.text = patch.segment.text
    if (patch.segment.selectedText !== undefined)
      target.segment.selectedText = patch.segment.selectedText
  }

  if (patch.dock) {
    if (patch.dock.track) {
      if (patch.dock.track.color !== undefined) target.dock.track.color = patch.dock.track.color
      if (patch.dock.track.opacityPct !== undefined)
        target.dock.track.opacityPct = patch.dock.track.opacityPct
    }
    if (patch.dock.selection) {
      if (patch.dock.selection.color !== undefined)
        target.dock.selection.color = patch.dock.selection.color
      if (patch.dock.selection.opacityPct !== undefined)
        target.dock.selection.opacityPct = patch.dock.selection.opacityPct
    }
  }

  if (patch.wallpaperOverlay) {
    target.wallpaperOverlay = {
      blurPx: patch.wallpaperOverlay.blurPx,
      angleDeg: patch.wallpaperOverlay.angleDeg,
      stops: patch.wallpaperOverlay.stops.map((stop) => ({ ...stop })),
    }
  }

  if (patch.bilibili) {
    const bili = ensureBilibiliStyle(target)
    if (patch.bilibili.pageBg !== undefined) bili.pageBg = patch.bilibili.pageBg
    if (patch.bilibili.cardBg !== undefined) bili.cardBg = patch.bilibili.cardBg
    if (patch.bilibili.floatBg !== undefined) bili.floatBg = patch.bilibili.floatBg
    if (patch.bilibili.text !== undefined) bili.text = patch.bilibili.text
    if (patch.bilibili.secondaryText !== undefined)
      bili.secondaryText = patch.bilibili.secondaryText
    if (patch.bilibili.line) {
      bili.line = {
        color: patch.bilibili.line.color ?? bili.line?.color ?? target.palette.border.color,
        opacityPct:
          patch.bilibili.line.opacityPct ??
          bili.line?.opacityPct ??
          target.palette.border.opacityPct,
      }
    }
    if (patch.bilibili.brandAccent !== undefined) bili.brandAccent = patch.bilibili.brandAccent
    if (patch.bilibili.playerAccent !== undefined) bili.playerAccent = patch.bilibili.playerAccent
    if (patch.bilibili.playerRadiusPx !== undefined)
      bili.playerRadiusPx = patch.bilibili.playerRadiusPx
    if (patch.bilibili.roundedPlayer !== undefined)
      bili.roundedPlayer = patch.bilibili.roundedPlayer
    if (patch.bilibili.videoPageSurface !== undefined)
      bili.videoPageSurface = patch.bilibili.videoPageSurface
    if (patch.bilibili.videoPanelOpacityPct !== undefined)
      bili.videoPanelOpacityPct = patch.bilibili.videoPanelOpacityPct
    if (patch.bilibili.videoControlOpacityPct !== undefined)
      bili.videoControlOpacityPct = patch.bilibili.videoControlOpacityPct
    if (patch.bilibili.commentSurface) {
      bili.commentSurface = {
        color:
          patch.bilibili.commentSurface.color ??
          bili.commentSurface?.color ??
          target.palette.surface.color,
        opacityPct:
          patch.bilibili.commentSurface.opacityPct ??
          bili.commentSurface?.opacityPct ??
          target.palette.surface.opacityPct,
      }
    }
  }

  if (patch.customVars) {
    Object.assign(ensureCustomVars(target), patch.customVars)
  }
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)))
}

function appliesToScheme(control: ThemeControlDefinition, isDark: boolean): boolean {
  const scope = control.scope ?? 'both'
  if (scope === 'both') return true
  return scope === 'dark' ? isDark : !isDark
}

/** 将主题包声明的受约束控件值按确定性规则应用到当前明暗变体副本。 */
export function applyThemeControls(
  baseVariant: ThemeVariant,
  controls: readonly ThemeControlDefinition[] | undefined,
  rawValues: ThemeControlValues | undefined,
  isDark: boolean,
): ThemeVariant {
  const variant = cloneVariant(baseVariant)
  if (!controls?.length) return variant

  const values = sanitizeControlValues(controls, rawValues)

  for (const control of controls) {
    if (!appliesToScheme(control, isDark)) continue
    let value = values[control.id]
    if (value === undefined) {
      // 对于主题作者自声明的 cssVar:--theme-* 控件，若变体未预设同名 customVars，自动落入控件默认值。
      if (control.type === 'number' || control.type === 'color') {
        const customVar = extractCustomCssVarFromTarget(control.target)
        if (customVar && variant.customVars?.[customVar] === undefined) {
          value = control.defaultValue
        } else {
          continue
        }
      } else {
        continue
      }
    }

    if (control.type === 'number' && typeof value === 'number') {
      switch (control.target) {
        case 'glass.blurPx':
          variant.glass.blurPx = value
          break
        case 'glass.saturationPct':
          variant.glass.saturationPct = value
          break
        case 'palette.surface.opacityPct':
          variant.palette.surface.opacityPct = value
          break
        case 'palette.border.opacityPct':
          variant.palette.border.opacityPct = value
          break
        case 'radii.cardPx':
          variant.radii.cardPx = value
          break
        case 'radii.controlPx':
          variant.radii.controlPx = value
          break
        case 'radii.segmentPx':
          variant.radii.segmentPx = value
          if (variant.radii.selectionPx > value) variant.radii.selectionPx = value
          break
        case 'radii.selectionPx':
          variant.radii.selectionPx = Math.min(value, variant.radii.segmentPx)
          break
        case 'topBar.blurPx':
          variant.topBar.blurPx = value
          break
        case 'topBar.edge.opacityPct':
          variant.topBar.edge.opacityPct = value
          break
        case 'topBar.opacityPct': {
          const prevAtTop = variant.topBar.atTopPct
          const prevScrolled = variant.topBar.scrolledPct
          const basePeak = Math.max(...prevAtTop)
          if (basePeak <= 0) {
            variant.topBar.atTopPct = prevAtTop.map(() => value)
            variant.topBar.scrolledPct = prevScrolled.map(() => clampPct(Math.min(100, value + 10)))
          } else {
            const ratio = value / basePeak
            variant.topBar.atTopPct = prevAtTop.map((p) => clampPct(p * ratio))
            variant.topBar.scrolledPct = prevScrolled.map((_p, idx) => {
              const delta = prevScrolled[idx] - prevAtTop[idx]
              return clampPct(variant.topBar.atTopPct[idx] + delta)
            })
          }
          break
        }
        case 'topBar.scrollDistancePx':
          variant.topBar.scrollDistancePx = value
          break
        case 'segment.track.opacityPct':
          variant.segment.track.opacityPct = value
          break
        case 'segment.selection.opacityPct':
          variant.segment.selection.opacityPct = value
          break
        case 'dock.track.opacityPct':
          variant.dock.track.opacityPct = value
          break
        case 'dock.selection.opacityPct':
          variant.dock.selection.opacityPct = value
          break
        case 'wallpaperOverlay.blurPx':
          if (variant.wallpaperOverlay) variant.wallpaperOverlay.blurPx = value
          break
        case 'wallpaperOverlay.angleDeg':
          if (variant.wallpaperOverlay) variant.wallpaperOverlay.angleDeg = value
          break
        case 'wallpaperOverlay.opacityPct':
          if (variant.wallpaperOverlay && variant.wallpaperOverlay.stops.length > 0) {
            const currentMax = Math.max(
              ...variant.wallpaperOverlay.stops.map((stop) => stop.opacityPct),
            )
            variant.wallpaperOverlay.stops = variant.wallpaperOverlay.stops.map((stop) => ({
              ...stop,
              opacityPct:
                currentMax > 0 ? clampPct((stop.opacityPct / currentMax) * value) : clampPct(value),
            }))
          }
          break
        case 'bilibili.line.opacityPct': {
          const bili = ensureBilibiliStyle(variant)
          bili.line = {
            color: bili.line?.color ?? variant.palette.border.color,
            opacityPct: value,
          }
          break
        }
        case 'bilibili.playerRadiusPx':
          ensureBilibiliStyle(variant).playerRadiusPx = value
          break
        case 'bilibili.commentSurface.opacityPct': {
          const bili = ensureBilibiliStyle(variant)
          bili.commentSurface = {
            color: bili.commentSurface?.color ?? variant.palette.surface.color,
            opacityPct: value,
          }
          break
        }
        case 'bilibili.videoPanelOpacityPct':
          ensureBilibiliStyle(variant).videoPanelOpacityPct = value
          break
        case 'bilibili.videoControlOpacityPct':
          ensureBilibiliStyle(variant).videoControlOpacityPct = value
          break
        default: {
          const customVar = extractCustomCssVarFromTarget(control.target)
          if (customVar) {
            ensureCustomVars(variant)[customVar] = `${value}${control.unit ?? ''}`
          }
          break
        }
      }
    } else if (control.type === 'color' && typeof value === 'string') {
      switch (control.target) {
        case 'palette.accent': {
          const prevAccent = variant.palette.accent
          variant.palette.accent = value
          if (variant.segment.selection.color === prevAccent)
            variant.segment.selection.color = value
          if (variant.segment.selectedText === prevAccent) variant.segment.selectedText = value
          if (variant.dock.selection.color === prevAccent) variant.dock.selection.color = value
          break
        }
        case 'palette.canvas': {
          const prevCanvas = variant.palette.canvas
          variant.palette.canvas = value
          if (control.syncSurfaces && value !== control.defaultValue) {
            if (isDark) {
              const derivedSurface = mixHex(value, '#FFFFFF', 0.08)
              const derivedTrack = mixHex(value, '#FFFFFF', 0.1)
              const derivedTopBar = mixHex(value, '#000000', 0.14)
              variant.palette.surface.color = derivedSurface
              variant.segment.track.color = derivedTrack
              variant.dock.track.color = derivedTrack
              if (variant.topBar.tint !== '#000000') {
                variant.topBar.tint = derivedTopBar
              }
            } else {
              const derivedSurface = mixHex(value, '#FFFFFF', 0.65)
              variant.palette.surface.color = derivedSurface
              if (variant.topBar.tint === prevCanvas) {
                variant.topBar.tint = value
              }
            }
          }
          break
        }
        case 'palette.text':
          variant.palette.text = value
          break
        case 'palette.secondary':
          variant.palette.secondary = value
          break
        case 'palette.surface.color':
          variant.palette.surface.color = value
          break
        case 'palette.border.color':
          variant.palette.border.color = value
          break
        case 'topBar.tint':
          variant.topBar.tint = value
          break
        case 'topBar.foreground':
          variant.topBar.foreground = value
          break
        case 'topBar.edge.color':
          variant.topBar.edge.color = value
          break
        case 'segment.track.color':
          variant.segment.track.color = value
          break
        case 'segment.selection.color':
          variant.segment.selection.color = value
          break
        case 'segment.text':
          variant.segment.text = value
          break
        case 'segment.selectedText':
          variant.segment.selectedText = value
          break
        case 'dock.track.color':
          variant.dock.track.color = value
          break
        case 'dock.selection.color':
          variant.dock.selection.color = value
          break
        case 'bilibili.pageBg':
          ensureBilibiliStyle(variant).pageBg = value
          break
        case 'bilibili.cardBg':
          ensureBilibiliStyle(variant).cardBg = value
          break
        case 'bilibili.floatBg':
          ensureBilibiliStyle(variant).floatBg = value
          break
        case 'bilibili.text':
          ensureBilibiliStyle(variant).text = value
          break
        case 'bilibili.secondaryText':
          ensureBilibiliStyle(variant).secondaryText = value
          break
        case 'bilibili.line.color': {
          const bili = ensureBilibiliStyle(variant)
          bili.line = {
            color: value,
            opacityPct: bili.line?.opacityPct ?? variant.palette.border.opacityPct,
          }
          break
        }
        case 'bilibili.brandAccent':
          ensureBilibiliStyle(variant).brandAccent = value
          break
        case 'bilibili.playerAccent':
          ensureBilibiliStyle(variant).playerAccent = value
          break
        case 'bilibili.commentSurface.color': {
          const bili = ensureBilibiliStyle(variant)
          bili.commentSurface = {
            color: value,
            opacityPct: bili.commentSurface?.opacityPct ?? variant.palette.surface.opacityPct,
          }
          break
        }
        default: {
          const customVar = extractCustomCssVarFromTarget(control.target)
          if (customVar) {
            ensureCustomVars(variant)[customVar] = value
          }
          break
        }
      }
    } else if (control.type === 'select' && typeof value === 'string') {
      const option = control.options.find((item) => item.value === value)
      if (option) {
        applyVariantPatch(variant, option.patch)
        applyVariantPatch(variant, isDark ? option.darkPatch : option.lightPatch)
      }
    } else if (control.type === 'boolean' && typeof value === 'boolean') {
      applyVariantPatch(variant, value ? control.whenTrue : control.whenFalse)
      applyVariantPatch(
        variant,
        value
          ? isDark
            ? control.whenTrueDark
            : control.whenTrueLight
          : isDark
            ? control.whenFalseDark
            : control.whenFalseLight,
      )
    }
  }

  return variant
}

/** 协议 §4 顶栏平滑步进曲线插值公式。 */
export function topBarOpacity(
  topBar: Pick<ResolvedTopBar, 'atTopPct' | 'scrolledPct' | 'scrollDistancePx'>,
  scrollY: number,
): number[] {
  const t = Math.min(1, Math.max(0, scrollY / topBar.scrollDistancePx))
  const p = t * t * (3 - 2 * t)
  return topBar.atTopPct.map((a, i) => a + (topBar.scrolledPct[i] - a) * p)
}

export function buildTopBarBackgroundCss(topBar: ResolvedTopBar, scrollY: number): string {
  if (topBar.solid) return topBar.tint

  const opacities = topBarOpacity(topBar, scrollY)
  const first = opacities[0] ?? 0
  const isUniform = opacities.every((value) => Math.abs(value - first) < 1e-6)
  if (isUniform) {
    return hexToCssRgba(topBar.tint, first)
  }

  const lastIdx = opacities.length - 1
  const stops = opacities.map((pct, index) => {
    const pos = +((100 * index) / lastIdx).toFixed(4)
    return `${hexToCssRgba(topBar.tint, pct)} ${pos}%`
  })
  return `linear-gradient(to bottom, ${stops.join(', ')})`
}

/** 协议 §3 壁纸叠层按位置加权的平均不透明度（梯形法）。 */
export function computeWallpaperOverlayMaskPct(overlay: WallpaperOverlay): number {
  const { stops } = overlay
  if (stops.length === 0) return 0
  if (stops.length === 1) return stops[0].opacityPct

  let weightedSum = 0
  for (let i = 0; i < stops.length - 1; i++) {
    const left = stops[i]
    const right = stops[i + 1]
    weightedSum += ((right.atPct - left.atPct) / 100) * ((left.opacityPct + right.opacityPct) / 2)
  }
  return Math.max(0, Math.min(100, +weightedSum.toFixed(2)))
}

export function buildWallpaperOverlayCss(overlay: WallpaperOverlay): string {
  const { stops, angleDeg } = overlay
  if (stops.length === 0) return 'transparent'
  if (stops.length === 1) {
    return hexToCssRgba(stops[0].color, stops[0].opacityPct)
  }
  const stopList = stops.map(
    (stop) => `${hexToCssRgba(stop.color, stop.opacityPct)} ${stop.atPct}%`,
  )
  return `linear-gradient(${angleDeg}deg, ${stopList.join(', ')})`
}

function resolveWallpaperOverlay(
  overlay: WallpaperOverlay | undefined,
  context: DisplayContext,
): ResolvedWallpaperOverlay {
  if (!context.wallpaperReady) {
    return {
      source: 'none',
      blurPx: 0,
      backgroundCss: 'transparent',
      maskOpacityPct: 0,
    }
  }

  if (!overlay || !context.useThemeWallpaperOverlay) {
    return {
      source: 'fallback',
      blurPx: 0,
      backgroundCss: 'transparent',
      maskOpacityPct: 0,
    }
  }

  return {
    source: 'theme',
    // 禁用透明/模糊时仅跳过图片模糊，保留色层（协议 §3）。
    blurPx: context.reduceTransparency ? 0 : overlay.blurPx,
    backgroundCss: buildWallpaperOverlayCss(overlay),
    maskOpacityPct: computeWallpaperOverlayMaskPct(overlay),
  }
}

function formatRgbTriplet(hex: string): string {
  const { r, g, b } = hexToRgb(hex)
  return `${r}, ${g}, ${b}`
}

function resolveBilibiliTheme(
  variant: ThemeVariant,
  isDark: boolean,
  reduceTransparency: boolean,
  bilibiliCss: string | undefined,
): ResolvedBilibiliTheme {
  const bili = variant.bilibili
  const cssVariables: Record<string, string> = {}
  const lightModeDecls: string[] = []
  let hasPageBg = false

  if (bili) {
    if (bili.brandAccent) {
      cssVariables['--bew-bili-brand'] = bili.brandAccent
    }
    if (bili.playerAccent) {
      cssVariables['--bew-bili-player-accent'] = bili.playerAccent
    }
    if (bili.playerRadiusPx !== undefined) {
      cssVariables['--bew-bili-player-radius'] = `${bili.playerRadiusPx}px`
    }
    if (bili.pageBg) {
      const rgb = formatRgbTriplet(bili.pageBg)
      cssVariables['--bew-bili-bg1'] = bili.pageBg
      cssVariables['--bew-bili-bg1-rgb'] = rgb
      lightModeDecls.push(`--bg1: ${bili.pageBg};`, `--bg1_rgb: ${rgb};`)
      hasPageBg = true
    }
    if (bili.cardBg) {
      const bg3 = mixHex(bili.cardBg, bili.pageBg ?? variant.palette.canvas, isDark ? 0.14 : 0.28)
      cssVariables['--bew-bili-bg2'] = bili.cardBg
      cssVariables['--bew-bili-bg3'] = bg3
      lightModeDecls.push(
        `--bg2: ${bili.cardBg};`,
        `--bg3: ${bg3};`,
        `--graph_bg_regular: ${bili.cardBg};`,
      )
    }
    if (bili.floatBg) {
      cssVariables['--bew-bili-float'] = bili.floatBg
      lightModeDecls.push(`--bg1_float: ${bili.floatBg};`, `--bg2_float: ${bili.floatBg};`)
    }
    if (bili.text) {
      cssVariables['--bew-bili-text1'] = bili.text
      lightModeDecls.push(`--text1: ${bili.text};`)
    }
    if (bili.secondaryText) {
      cssVariables['--bew-bili-text2'] = bili.secondaryText
      lightModeDecls.push(`--text2: ${bili.secondaryText};`)
    }
    if (bili.line) {
      const lightLine = hexToCssRgba(
        bili.line.color,
        Math.max(0, Math.round(bili.line.opacityPct * 0.65)),
      )
      const regularLine = hexToCssRgba(bili.line.color, bili.line.opacityPct)
      const boldLine = hexToCssRgba(
        bili.line.color,
        Math.min(100, Math.round(bili.line.opacityPct * 1.45)),
      )
      cssVariables['--bew-bili-line-light'] = lightLine
      cssVariables['--bew-bili-line-regular'] = regularLine
      cssVariables['--bew-bili-line-bold'] = boldLine
      lightModeDecls.push(
        `--line_light: ${lightLine};`,
        `--line_regular: ${regularLine};`,
        `--line_bold: ${boldLine};`,
      )
    }
    if (bili.commentSurface) {
      const opacity = reduceTransparency ? 100 : bili.commentSurface.opacityPct
      cssVariables['--bew-bili-comment-bg'] = hexToCssRgba(bili.commentSurface.color, opacity)
    }
    if (bili.videoPanelOpacityPct !== undefined) {
      cssVariables['--bew-bili-video-panel-alpha'] = `${bili.videoPanelOpacityPct}%`
    }
    if (bili.videoControlOpacityPct !== undefined) {
      cssVariables['--bew-bili-video-control-alpha'] = `${bili.videoControlOpacityPct}%`
      cssVariables['--bew-bili-video-control-hover-alpha'] =
        `${Math.min(100, bili.videoControlOpacityPct + 12)}%`
    }
  }

  const styleSheetParts: string[] = []
  if (!isDark && lightModeDecls.length > 0) {
    styleSheetParts.push(
      `:root.bewly-design:where(:not(.dark)):where(:not(.forceDark)),\n:root.bewly-design:where(:not(.dark)):where(:not(.forceDark)) * {\n  ${lightModeDecls.join('\n  ')}\n}`,
    )
    if (hasPageBg) {
      styleSheetParts.push(
        `:root.bewly-design:where(:not(.dark)):where(:not(.forceDark)) body {\n  background-color: var(--bew-bili-bg1);\n}`,
      )
    }
  }
  const trimmedCss = bilibiliCss?.trim() ?? ''
  if (trimmedCss) {
    styleSheetParts.push(trimmedCss)
  }

  const hasOverrides =
    Object.keys(cssVariables).length > 0 ||
    styleSheetParts.length > 0 ||
    bili?.roundedPlayer !== undefined ||
    bili?.videoPageSurface !== undefined

  return {
    hasOverrides,
    cssVariables,
    styleSheetCss: styleSheetParts.join('\n\n'),
    ...(bili?.roundedPlayer !== undefined ? { roundedPlayer: bili.roundedPlayer } : {}),
    ...(bili?.videoPageSurface !== undefined ? { videoPageSurface: bili.videoPageSurface } : {}),
  }
}

function patchTouchesBilibili(patch: ThemeVariantPatch | undefined): boolean {
  if (!patch) return false
  return Boolean(patch.bilibili || patch.customVars)
}

export function themeHasBilibiliCss(theme: ThemeV1): boolean {
  return Boolean(theme.bilibiliCss && theme.bilibiliCss.trim().length > 0)
}

/** 判断主题包是否声明了 B 站页面样式（含 bilibili.css、bilibili 结构化字段或自定义样式变量）。 */
export function themeHasBilibiliStyles(theme: ThemeV1): boolean {
  if (themeHasBilibiliCss(theme)) return true
  if (theme.light.bilibili || theme.dark.bilibili) return true
  if (
    (theme.light.customVars && Object.keys(theme.light.customVars).length > 0) ||
    (theme.dark.customVars && Object.keys(theme.dark.customVars).length > 0)
  ) {
    return true
  }
  for (const control of theme.manifest.controls ?? []) {
    if (control.type === 'number' || control.type === 'color') {
      if (control.target.startsWith('bilibili.') || control.target.startsWith('cssVar:')) {
        return true
      }
    } else if (control.type === 'select') {
      if (
        control.options.some(
          (opt) =>
            patchTouchesBilibili(opt.patch) ||
            patchTouchesBilibili(opt.lightPatch) ||
            patchTouchesBilibili(opt.darkPatch),
        )
      ) {
        return true
      }
    } else if (control.type === 'boolean') {
      if (
        patchTouchesBilibili(control.whenTrue) ||
        patchTouchesBilibili(control.whenFalse) ||
        patchTouchesBilibili(control.whenTrueLight) ||
        patchTouchesBilibili(control.whenTrueDark) ||
        patchTouchesBilibili(control.whenFalseLight) ||
        patchTouchesBilibili(control.whenFalseDark)
      ) {
        return true
      }
    }
  }
  return false
}

export function resolveTheme(theme: ThemeV1, context: DisplayContext): ResolvedTheme {
  const baseVariant = context.isDark ? theme.dark : theme.light
  const variant = applyThemeControls(
    baseVariant,
    theme.manifest.controls,
    context.controlValues,
    context.isDark,
  )

  const baseAccent = variant.palette.accent
  const hasAccentOverride = Boolean(context.accentOverride && isHexColor(context.accentOverride))
  const accentColor = hasAccentOverride ? normalizeHexColor(context.accentOverride!) : baseAccent

  // 当用户显式覆盖强调色时，若分段选中态或 Dock 选中态原本跟随主题强调色，同步替换。
  const effectiveSegmentSelectionColor =
    hasAccentOverride && variant.segment.selection.color === baseAccent
      ? accentColor
      : variant.segment.selection.color
  const effectiveSegmentSelectedText =
    hasAccentOverride && variant.segment.selectedText === baseAccent
      ? accentColor
      : variant.segment.selectedText
  const effectiveDockSelectionColor =
    hasAccentOverride && variant.dock.selection.color === baseAccent
      ? accentColor
      : variant.dock.selection.color

  const isFlat = theme.manifest.baseStyle === 'flat'
  const blurEnabled = !context.reduceTransparency && variant.glass.blurPx > 0
  const effectiveShadow: ShadowLevel = context.disableShadow ? 'off' : variant.shadow
  const shadowEnabled = effectiveShadow !== 'off'
  const shadows = SHADOW_TABLE[context.isDark ? 'dark' : 'light'][effectiveShadow]

  // 表面色与悬停/弹层实色和透明变体同步计算。
  const surfaceSolid = variant.palette.surface.color
  const surfaceHoverSolid = mixHex(
    surfaceSolid,
    context.isDark ? '#FFFFFF' : '#000000',
    context.isDark ? 0.08 : 0.1,
  )
  const surfaceAltSolid = isFlat
    ? surfaceSolid
    : mixHex(surfaceSolid, variant.palette.canvas, context.isDark ? 0.12 : 0.35)
  const surfaceAltHoverSolid = mixHex(
    surfaceAltSolid,
    context.isDark ? '#FFFFFF' : '#000000',
    context.isDark ? 0.08 : 0.12,
  )

  const surfaceOpacityPct = context.reduceTransparency ? 100 : variant.palette.surface.opacityPct
  const elevatedOpacityPct = context.reduceTransparency
    ? 100
    : surfaceOpacityPct === 0
      ? 0
      : Math.min(100, surfaceOpacityPct + (isFlat ? 6 : 0))
  const hoverOpacityPct = context.reduceTransparency
    ? 100
    : Math.min(100, surfaceOpacityPct + (isFlat ? 6 : 0))

  const contentCss = hexToCssRgba(surfaceSolid, surfaceOpacityPct)
  const contentHoverCss = hexToCssRgba(surfaceHoverSolid, hoverOpacityPct)
  const contentAltCss = hexToCssRgba(surfaceAltSolid, surfaceOpacityPct)
  const contentAltHoverCss = hexToCssRgba(surfaceAltHoverSolid, hoverOpacityPct)
  const elevatedCss = hexToCssRgba(surfaceSolid, elevatedOpacityPct)
  const elevatedHoverCss = hexToCssRgba(surfaceHoverSolid, Math.min(100, elevatedOpacityPct + 4))
  const popoverWallpaperBg = context.reduceTransparency
    ? surfaceSolid
    : hexToCssRgba(surfaceSolid, Math.max(0, surfaceOpacityPct - 16))

  const borderCss = hexToCssRgba(variant.palette.border.color, variant.palette.border.opacityPct)
  const popoverBorderCss = hexToCssRgba(
    variant.palette.border.color,
    Math.min(100, variant.palette.border.opacityPct + (isFlat ? 4 : 8)),
  )

  // 毛玻璃滤镜：blurPx=0 表示无滤镜，弹层非零时 +10px（上限 30px）。
  const glassBlur1 = blurEnabled ? variant.glass.blurPx : 0
  const glassBlur2 = glassBlur1 === 0 ? 0 : Math.min(30, glassBlur1 + 10)
  const glassSaturate = `${variant.glass.saturationPct}%`
  const filterGlass1 = glassBlur1 > 0 ? `blur(${glassBlur1}px) saturate(${glassSaturate})` : 'none'
  const filterGlass2 = glassBlur2 > 0 ? `blur(${glassBlur2}px) saturate(${glassSaturate})` : 'none'
  const filterGlassBlur1 = glassBlur1 > 0 ? `blur(${glassBlur1}px)` : 'none'
  const filterGlassBlur2 = glassBlur2 > 0 ? `blur(${glassBlur2}px)` : 'none'

  // 分段控件
  const segTrackOpacity = context.reduceTransparency ? 100 : variant.segment.track.opacityPct
  const segTrackCss = hexToCssRgba(variant.segment.track.color, segTrackOpacity)
  const segInlineCss = hexToCssRgba(
    variant.segment.track.color,
    context.reduceTransparency ? 100 : Math.min(100, Math.round(segTrackOpacity * 0.72)),
  )
  const segSelectionOpacity = context.reduceTransparency
    ? Math.max(variant.segment.selection.opacityPct, 28)
    : variant.segment.selection.opacityPct
  const segSelectionCss = hexToCssRgba(effectiveSegmentSelectionColor, segSelectionOpacity)

  // Dock 专用轨道与激活色
  const dockTrackOpacity = context.reduceTransparency ? 100 : variant.dock.track.opacityPct
  const dockTrackCss = hexToCssRgba(variant.dock.track.color, dockTrackOpacity)
  const dockSelectionOpacity = context.reduceTransparency
    ? Math.max(variant.dock.selection.opacityPct, 28)
    : variant.dock.selection.opacityPct
  const dockActiveBgCss = hexToCssRgba(effectiveDockSelectionColor, dockSelectionOpacity)
  const compositedDockActiveBg = compositeHexOver(
    effectiveDockSelectionColor,
    dockSelectionOpacity,
    compositeHexOver(variant.dock.track.color, dockTrackOpacity, variant.palette.canvas),
  )
  const dockActiveColor =
    dockSelectionOpacity >= 65
      ? pickReadableForeground(compositedDockActiveBg)
      : contrastRatio(effectiveDockSelectionColor, compositedDockActiveBg) >= 3.2
        ? effectiveDockSelectionColor
        : pickReadableForeground(compositedDockActiveBg, '#F5F7FA', '#15181F')

  // 顶栏解析
  const topBarBlurPx = context.reduceTransparency ? 0 : variant.topBar.blurPx
  const topBarEdgeCss = hexToCssRgba(variant.topBar.edge.color, variant.topBar.edge.opacityPct)
  const topBarEdgeVisible = variant.topBar.edge.opacityPct > 0
  const lastAtTop = variant.topBar.atTopPct[variant.topBar.atTopPct.length - 1] ?? 0
  const lastScrolled = variant.topBar.scrolledPct[variant.topBar.scrolledPct.length - 1] ?? 0
  const resolvedTopBar: ResolvedTopBar = {
    tint: variant.topBar.tint,
    foreground: variant.topBar.foreground,
    isLightForeground: relativeLuminance(variant.topBar.foreground) > 0.45,
    blurPx: topBarBlurPx,
    edgeCss: topBarEdgeCss,
    edgeVisible: topBarEdgeVisible,
    atTopPct: [...variant.topBar.atTopPct],
    scrolledPct: [...variant.topBar.scrolledPct],
    scrollDistancePx: variant.topBar.scrollDistancePx,
    solid: context.reduceTransparency,
    softBlurEdge:
      !context.reduceTransparency && !topBarEdgeVisible && lastAtTop === 0 && lastScrolled === 0,
  }

  const wallpaperOverlay = resolveWallpaperOverlay(variant.wallpaperOverlay, context)
  const bilibili = resolveBilibiliTheme(
    variant,
    context.isDark,
    context.reduceTransparency,
    theme.bilibiliCss,
  )

  // 回退个人遮罩色：与当前主题 canvas 同步，避免旧固定蓝灰色错位。
  const canvasHex = variant.palette.canvas
  const canvasRgb = hexToCssRgba(canvasHex, 100)
  const canvasInner = canvasRgb.slice(4, -1) // "r g b"
  const canvasCommaRgb = formatRgbTriplet(canvasHex)

  const cssVariables: Record<string, string> = {
    '--bew-theme-color': accentColor,
    '--bew-dark-base-color': context.isDark ? variant.palette.canvas : theme.dark.palette.canvas,
    '--bew-bg': variant.palette.canvas,
    '--bew-bg-rgb': canvasCommaRgb,
    '--bew-homepage-bg': variant.palette.canvas,
    '--bew-homepage-bg-mask': `rgb(${canvasInner} / var(--bew-homepage-bg-mask-opacity))`,
    '--bew-text-1': variant.palette.text,
    '--bew-text-2': variant.palette.secondary,
    '--bew-text-3': hexToCssRgba(variant.palette.secondary, 75),
    '--bew-text-4': hexToCssRgba(variant.palette.secondary, 50),
    '--bew-content-opacity': (surfaceOpacityPct / 100).toFixed(2),
    '--bew-elevated-opacity': (elevatedOpacityPct / 100).toFixed(2),
    '--bew-content': contentCss,
    '--bew-content-hover': contentHoverCss,
    '--bew-content-alt': contentAltCss,
    '--bew-content-alt-hover': contentAltHoverCss,
    '--bew-content-solid': surfaceSolid,
    '--bew-content-solid-hover': surfaceHoverSolid,
    '--bew-content-alt-solid': surfaceAltSolid,
    '--bew-content-alt-solid-hover': surfaceAltHoverSolid,
    '--bew-elevated': elevatedCss,
    '--bew-elevated-hover': elevatedHoverCss,
    '--bew-elevated-alt': elevatedCss,
    '--bew-elevated-alt-hover': elevatedHoverCss,
    '--bew-elevated-solid': surfaceSolid,
    '--bew-elevated-solid-hover': surfaceHoverSolid,
    '--bew-elevated-alt-solid': surfaceAltSolid,
    '--bew-elevated-alt-solid-hover': surfaceAltHoverSolid,
    '--bew-popover-wallpaper-background': popoverWallpaperBg,
    '--bew-border-color': borderCss,
    '--bew-popover-border-color': popoverBorderCss,
    '--bew-glass-saturate': glassSaturate,
    '--bew-filter-glass-1': filterGlass1,
    '--bew-filter-glass-2': filterGlass2,
    '--bew-filter-glass-blur-1': filterGlassBlur1,
    '--bew-filter-glass-blur-2': filterGlassBlur2,
    '--bew-radius': `${variant.radii.cardPx}px`,
    '--bew-card-radius': `${variant.radii.cardPx}px`,
    '--bew-media-radius': `${variant.radii.cardPx}px`,
    '--bew-panel-radius': `${variant.radii.cardPx}px`,
    '--bew-interactive-radius': `${variant.radii.controlPx}px`,
    '--bew-segment-radius': `${variant.radii.segmentPx}px`,
    '--bew-control-item-radius': `${variant.radii.selectionPx}px`,
    '--bew-liquid-indicator-radius': `${variant.radii.selectionPx}px`,
    '--bew-flat-tag-radius': `${variant.radii.controlPx}px`,
    '--bew-shadow-1': shadows.s1,
    '--bew-shadow-2': shadows.s2,
    '--bew-shadow-3': shadows.s3,
    '--bew-shadow-4': shadows.s4,
    '--bew-control-background': segTrackCss,
    '--bew-segment-surface-background': segTrackCss,
    '--bew-segment-inline-bg': segInlineCss,
    '--bew-segment-item-color': variant.segment.text,
    '--bew-segment-item-active-bg': segSelectionCss,
    '--bew-segment-item-active-color': effectiveSegmentSelectedText,
    '--bew-liquid-indicator-bg': segSelectionCss,
    '--bew-dock-track-bg': dockTrackCss,
    '--bew-dock-active-bg': dockActiveBgCss,
    '--bew-dock-active-color': dockActiveColor,
    '--bew-top-bar-fg': variant.topBar.foreground,
    '--bew-top-bar-ink': variant.topBar.foreground,
    '--bew-top-bar-flat-bg': buildTopBarBackgroundCss(resolvedTopBar, 0),
    '--bew-top-bar-flat-border': topBarEdgeCss,
  }

  return {
    manifest: theme.manifest,
    baseStyle: theme.manifest.baseStyle,
    isDark: context.isDark,
    accentColor,
    darkBaseColor: context.isDark ? variant.palette.canvas : theme.dark.palette.canvas,
    cssVariables,
    customCssVariables: { ...variant.customVars },
    classes: {
      flat: isFlat,
      disableFrostedGlass: context.reduceTransparency,
      disableShadow: !shadowEnabled,
    },
    topBar: resolvedTopBar,
    wallpaperOverlay,
    bilibili,
    effects: {
      blurEnabled,
      shadowEnabled,
      motionReduced: context.reduceMotion,
    },
  }
}

/** 协议 §5 可读性预警检查（仅提示，不阻止合法主题导入）。 */
export function checkThemeReadability(theme: ThemeV1): ReadabilityWarning[] {
  const warnings: ReadabilityWarning[] = []
  for (const variantName of ['light', 'dark'] as const) {
    const v = theme[variantName]
    const surfaceBg = compositeHexOver(
      v.palette.surface.color,
      v.palette.surface.opacityPct,
      v.palette.canvas,
    )
    const textRatio = contrastRatio(v.palette.text, surfaceBg)
    if (textRatio < 4.5) {
      warnings.push({
        variant: variantName,
        slot: 'text',
        ratio: +textRatio.toFixed(2),
        requiredRatio: 4.5,
      })
    }

    const secondaryRatio = contrastRatio(v.palette.secondary, surfaceBg)
    if (secondaryRatio < 3) {
      warnings.push({
        variant: variantName,
        slot: 'secondary',
        ratio: +secondaryRatio.toFixed(2),
        requiredRatio: 3,
      })
    }

    const topBarBg = compositeHexOver(v.topBar.tint, v.topBar.atTopPct[0] ?? 100, v.palette.canvas)
    const topBarRatio = contrastRatio(v.topBar.foreground, topBarBg)
    if (topBarRatio < 3) {
      warnings.push({
        variant: variantName,
        slot: 'topBar',
        ratio: +topBarRatio.toFixed(2),
        requiredRatio: 3,
      })
    }

    const segTrackBg = compositeHexOver(
      v.segment.track.color,
      v.segment.track.opacityPct,
      surfaceBg,
    )
    const segSelBg = compositeHexOver(
      v.segment.selection.color,
      v.segment.selection.opacityPct,
      segTrackBg,
    )
    const segRatio = contrastRatio(v.segment.selectedText, segSelBg)
    if (segRatio < 3) {
      warnings.push({
        variant: variantName,
        slot: 'segmentSelection',
        ratio: +segRatio.toFixed(2),
        requiredRatio: 3,
      })
    }
  }
  return warnings
}
