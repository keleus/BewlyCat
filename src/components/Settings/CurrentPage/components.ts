import type { Component } from 'vue'
import { defineAsyncComponent } from 'vue'

import type { CurrentPageComponentId, CurrentPageInlineControlId } from './types'

/**
 * 复用现有设置分类与切片组件，统一按需懒加载。
 * 「本页相关」只挂载当前页/当前激活子标签对应的 chunk，避免一次初始化多个重型设置页。
 */
export const currentPageComponents: Record<CurrentPageComponentId, Component> = {
  home: defineAsyncComponent(() => import('../PluginComponentsAndPages/Home/Home.vue')),
  moments: defineAsyncComponent(() => import('../PluginComponentsAndPages/Moments/Moments.vue')),
  'search-page': defineAsyncComponent(
    () => import('../PluginComponentsAndPages/SearchPage/SearchPage.vue'),
  ),
  'link-opening': defineAsyncComponent(() => import('../Navigation/LinkOpening.vue')),
  'video-playback': defineAsyncComponent(
    () => import('../BilibiliFeaturesEnhancement/VideoPlayback/VideoPlayback.vue'),
  ),
  'bewly-widescreen': defineAsyncComponent(
    () => import('../BilibiliFeaturesEnhancement/VideoPlayback/BewlyWidescreen.vue'),
  ),
  'auto-play': defineAsyncComponent(
    () => import('../BilibiliFeaturesEnhancement/AutoPlay/AutoPlay.vue'),
  ),
  ambilight: defineAsyncComponent(
    () => import('../BilibiliFeaturesEnhancement/Ambilight/Ambilight.vue'),
  ),
  'volume-balance': defineAsyncComponent(
    () => import('../BilibiliFeaturesEnhancement/VolumeBalance/VolumeBalance.vue'),
  ),
  'video-page-appearance': defineAsyncComponent(
    () => import('../Appearance/VideoPageAppearanceSettings.vue'),
  ),
  comments: defineAsyncComponent(
    () => import('../BilibiliFeaturesEnhancement/Comments/Comments.vue'),
  ),
  'favorite-organizer': defineAsyncComponent(
    () => import('../BilibiliFeaturesEnhancement/FavoriteOrganizer/Favorites.vue'),
  ),
}

/** 跨页聚合转化而来的单条聚焦控件，同样按需懒加载。 */
export const currentPageInlineControls: Record<CurrentPageInlineControlId, Component> = {
  'moments-dialog-player-mode': defineAsyncComponent(
    () => import('../BilibiliFeaturesEnhancement/VideoPlayback/MomentsDialogPlayerModeControl.vue'),
  ),
  'video-page-top-bar': defineAsyncComponent(
    () => import('../PluginComponentsAndPages/TopBar/VideoPageTopBarControl.vue'),
  ),
}
