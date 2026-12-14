import type { ComputedRef, Ref } from 'vue'
import { computed } from 'vue'

import { useResolvedTheme } from '~/composables/useResolvedTheme'
import { settings } from '~/logic'

export interface EffectiveWallpaperOverlayState {
  /** 是否应绘制叠层（无图或关闭遮罩时为 false）。 */
  showOverlay: boolean
  /** 壁纸图片本身的静态模糊半径（px），禁用透明/模糊时恒为 0。 */
  blurPx: number
  /** 单层叠层的 CSS background（纯色或静态线性渐变），不响应指针事件。 */
  overlayBackground: string
  /** 传给页面控件融合计算的平均遮罩强度（0..100）。 */
  maskOpacityPct: number
  /** 当前是否由主题包的 wallpaperOverlay 驱动。 */
  usingThemeOverlay: boolean
}

/**
 * 统一解析壁纸叠层决策（AppBackground、Home 搜索模式与 App 控件遮罩共用）：
 * 1. 无图或加载失败 -> 不绘制叠层、不模糊、遮罩量为 0；
 * 2. 当前明暗版本提供 wallpaperOverlay 且用户开启「使用主题叠层」-> 仅用主题叠层，不叠加个人遮罩；
 * 3. 否则回退到插件既有的全局或独立搜索页个人遮罩设置。
 */
export function useWallpaperOverlay(
  wallpaperReady: Ref<boolean> | ComputedRef<boolean>,
  isSearchWallpaperActive: Ref<boolean> | ComputedRef<boolean>,
): ComputedRef<EffectiveWallpaperOverlayState> {
  const { resolvedTheme } = useResolvedTheme(wallpaperReady)

  return computed<EffectiveWallpaperOverlayState>(() => {
    if (!wallpaperReady.value) {
      return {
        showOverlay: false,
        blurPx: 0,
        overlayBackground: 'transparent',
        maskOpacityPct: 0,
        usingThemeOverlay: false,
      }
    }

    const themeOverlay = resolvedTheme.value.wallpaperOverlay
    if (themeOverlay.source === 'theme') {
      return {
        showOverlay: true,
        blurPx: themeOverlay.blurPx,
        overlayBackground: themeOverlay.backgroundCss,
        maskOpacityPct: themeOverlay.maskOpacityPct,
        usingThemeOverlay: true,
      }
    }

    const useSearchSettings = isSearchWallpaperActive.value
    const personalMaskEnabled = useSearchSettings
      ? settings.value.searchPageEnableWallpaperMasking
      : settings.value.enableWallpaperMasking

    if (!personalMaskEnabled) {
      return {
        showOverlay: false,
        blurPx: 0,
        overlayBackground: 'transparent',
        maskOpacityPct: 0,
        usingThemeOverlay: false,
      }
    }

    const rawOpacity = useSearchSettings
      ? settings.value.searchPageWallpaperMaskOpacity
      : settings.value.wallpaperMaskOpacity
    const maskOpacityPct = Number.isFinite(rawOpacity) ? Math.min(100, Math.max(0, rawOpacity)) : 0

    const rawBlur = useSearchSettings
      ? settings.value.searchPageWallpaperBlurIntensity
      : settings.value.wallpaperBlurIntensity
    // 禁用透明效果（减少模糊）时仅跳过壁纸模糊，保留遮罩色层。
    const blurPx =
      settings.value.enableFrostedGlass && Number.isFinite(rawBlur) && rawBlur > 0 ? rawBlur : 0

    return {
      showOverlay: true,
      blurPx,
      overlayBackground: 'var(--bew-homepage-bg-mask)',
      maskOpacityPct,
      usingThemeOverlay: false,
    }
  })
}
