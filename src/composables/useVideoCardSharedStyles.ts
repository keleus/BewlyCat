import { computed } from 'vue'

import { settings } from '~/logic'

// 字体大小映射表（常量，无需重复计算）
const VIDEO_CARD_FONT_SIZE_MAP = {
  xs: 'text-xs',
  sm: 'text-sm',
  base: 'text-base',
  lg: 'text-lg',
} as const

// 视频与专栏卡片共用字号设置，只创建一组响应式计算。
const sharedStyles = {
  titleFontSizeClass: computed(
    () =>
      VIDEO_CARD_FONT_SIZE_MAP[settings.value.videoCardTitleFontSize] ??
      VIDEO_CARD_FONT_SIZE_MAP.base,
  ),
  titleStyle: { '--bew-title-line-height': '1.35' },
  authorFontSizeClass: computed(
    () =>
      VIDEO_CARD_FONT_SIZE_MAP[settings.value.videoCardAuthorFontSize] ??
      VIDEO_CARD_FONT_SIZE_MAP.sm,
  ),
  metaFontSizeClass: computed(
    () =>
      VIDEO_CARD_FONT_SIZE_MAP[settings.value.videoCardMetaFontSize] ?? VIDEO_CARD_FONT_SIZE_MAP.xs,
  ),
}

export function useVideoCardSharedStyles() {
  return sharedStyles
}
