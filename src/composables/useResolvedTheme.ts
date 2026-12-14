import { useMediaQuery } from '@vueuse/core'
import type { ComputedRef, Ref } from 'vue'
import { computed } from 'vue'

import { useDark } from '~/composables/useDark'
import { settings } from '~/logic'
import {
  activeTheme,
  activeThemeHasWallpaperOverlay,
  activeThemeOverrides,
  isFlatThemeStyle,
  resolveActiveTheme,
} from '~/logic/appearance'
import type { ResolvedTheme } from '~/theme/core'

export function useResolvedTheme(wallpaperReady?: Ref<boolean> | ComputedRef<boolean>) {
  const { isDark } = useDark()
  const systemReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')

  const isMotionReduced = computed(
    () => !settings.value.enableLiquidSegmentIndicator || systemReducedMotion.value,
  )

  const resolvedTheme = computed<ResolvedTheme>(() =>
    resolveActiveTheme(isDark.value, Boolean(wallpaperReady?.value), isMotionReduced.value),
  )

  const hasThemeWallpaperOverlay = computed(() => activeThemeHasWallpaperOverlay(isDark.value))

  const isThemeWallpaperOverlayActive = computed(
    () => hasThemeWallpaperOverlay.value && activeThemeOverrides.value.useThemeWallpaperOverlay,
  )

  return {
    activeTheme,
    activeThemeOverrides,
    resolvedTheme,
    isFlatThemeStyle,
    isMotionReduced,
    hasThemeWallpaperOverlay,
    isThemeWallpaperOverlayActive,
  }
}
