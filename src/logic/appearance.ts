import { computed, reactive } from 'vue'

import type { Settings } from './storage'
import { flatVisualKeys, settings } from './storage'

export const isFlatFrostedGlass = computed(
  () => settings.value.enableFrostedGlass && settings.value.frostedGlassStyle === 'flat',
)

function visualSetting<K extends keyof typeof flatVisualKeys>(key: K) {
  type ActiveKey = K | (typeof flatVisualKeys)[K]
  const activeKey = (): ActiveKey => (isFlatFrostedGlass.value ? flatVisualKeys[key] : key)
  return computed({
    get: () => settings.value[activeKey()],
    set: (value: Settings[ActiveKey]) => {
      settings.value[activeKey()] = value
    },
  })
}

// 所有入口都直接绑定当前风格，无需在切换时交换或回写整套设置。
export const visualSettings = reactive({
  themeColor: visualSetting('themeColor'),
  darkModeBaseColor: visualSetting('darkModeBaseColor'),
  frostedGlassBlurIntensity: visualSetting('frostedGlassBlurIntensity'),
  enableShadow: visualSetting('enableShadow'),
  enableLiquidSegmentIndicator: visualSetting('enableLiquidSegmentIndicator'),
  enableSidebarCoverBlur: visualSetting('enableSidebarCoverBlur'),
  enableDockGlowingEffect: visualSetting('enableDockGlowingEffect'),
  searchPageLogoColor: visualSetting('searchPageLogoColor'),
  searchPageLogoGlow: visualSetting('searchPageLogoGlow'),
})
