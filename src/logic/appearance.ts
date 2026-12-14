import { computed } from 'vue'

import type { ResolvedTheme } from '~/theme/core'
import {
  activeTheme,
  activeThemeOverrides,
  activeThemeRecordId,
  initThemeRuntime,
  resolveThemeRecord,
} from '~/theme/runtime'

import { settings } from './storage'

// 模块首次被任意页面加载时即启动本地主题状态水合与跨标签监听。
initThemeRuntime()

/** 当前生效主题的基础组件形态是否为扁平雾面（与是否关闭透明/模糊解耦）。 */
export const isFlatThemeStyle = computed(() => activeTheme.value.manifest.baseStyle === 'flat')

export function prefersReducedMotionNow(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** 根据实际明暗状态和壁纸就绪状态解析当前激活主题（单向只读，不回写设置）。 */
export function resolveActiveTheme(
  isDark: boolean,
  wallpaperReady = false,
  reduceMotion = !settings.value.enableLiquidSegmentIndicator || prefersReducedMotionNow(),
): ResolvedTheme {
  return resolveThemeRecord(activeTheme.value, activeThemeOverrides.value, {
    isDark,
    wallpaperReady,
    reduceTransparency: !settings.value.enableFrostedGlass,
    disableShadow: !settings.value.enableShadow,
    reduceMotion,
  })
}

/** 深色模式下当前主题的最终底色，供 useDark、iframe 同步和内容脚本首屏同步使用。 */
export const activeDarkBaseColor = computed(() => resolveActiveTheme(true, false).darkBaseColor)

export function activeThemeHasWallpaperOverlay(isDark: boolean): boolean {
  const variant = isDark ? activeTheme.value.dark : activeTheme.value.light
  return Boolean(variant.wallpaperOverlay)
}

export { activeTheme, activeThemeOverrides, activeThemeRecordId }
