import type { Ref } from 'vue'
import { computed, onActivated, onBeforeUnmount, onDeactivated, watch } from 'vue'

import { useDark } from '~/composables/useDark'
import { settings } from '~/logic'
import { isFlatThemeStyle, prefersReducedMotionNow } from '~/logic/appearance'
import {
  applyResolvedThemeToElement,
  clearResolvedThemeFromElement,
  clearThemePreview,
  resolveThemeRecord,
  themePreviewSession,
} from '~/theme/runtime'

/**
 * 将主题库卡片的临时预览仅作用于设置容器局部根节点，
 * 不改动宿主页面与其他标签页；取消、卸载或失活时立即清除预览变量。
 */
export function useLocalThemePreview(targetRef: Ref<HTMLElement | undefined>) {
  const { isDark } = useDark()

  const isPreviewing = computed(() => Boolean(themePreviewSession.value))

  const effectiveIsFlatStyle = computed(() =>
    themePreviewSession.value
      ? themePreviewSession.value.theme.manifest.baseStyle === 'flat'
      : isFlatThemeStyle.value,
  )

  function syncPreviewRoot() {
    const el = targetRef.value
    if (!el) return

    const session = themePreviewSession.value
    if (!session) {
      clearResolvedThemeFromElement(el)
      return
    }

    const resolved = resolveThemeRecord(session.theme, session.overrides, {
      isDark: isDark.value,
      wallpaperReady: false,
      reduceTransparency: !settings.value.enableFrostedGlass,
      disableShadow: !settings.value.enableShadow,
      reduceMotion: !settings.value.enableLiquidSegmentIndicator || prefersReducedMotionNow(),
    })
    applyResolvedThemeToElement(el, resolved, { applyFullPalette: true })
  }

  watch(
    [
      targetRef,
      themePreviewSession,
      isDark,
      () => settings.value.enableFrostedGlass,
      () => settings.value.enableShadow,
      () => settings.value.enableLiquidSegmentIndicator,
    ],
    syncPreviewRoot,
    { immediate: true },
  )

  onActivated(syncPreviewRoot)

  onDeactivated(() => {
    clearThemePreview()
    clearResolvedThemeFromElement(targetRef.value ?? null)
  })

  onBeforeUnmount(() => {
    clearThemePreview()
    clearResolvedThemeFromElement(targetRef.value ?? null)
  })

  return {
    isPreviewing,
    effectiveIsFlatStyle,
  }
}
