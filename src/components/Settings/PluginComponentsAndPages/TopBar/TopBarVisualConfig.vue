<script lang="ts" setup>
import { useI18n } from 'vue-i18n'

import bilibiliBrandLogoUrl from '~/assets/branding/bilibili-wordmark.png'
import Button from '~/components/Button.vue'
import SegmentIndicator from '~/components/SegmentIndicator.vue'
import Select from '~/components/Select.vue'
import { VideoPageTopBarConfig } from '~/enums/appEnums'
import { originalSettings, settings } from '~/logic'
import type { TopBarItemPageKey, TopBarItemPageOpenMode, TopBarStyle } from '~/logic/storage'
import type { NotificationBadgeSettings } from '~/utils/notificationBadge'

import SettingsControlList from '../../components/SettingsControlList.vue'
import SettingsControlRow from '../../components/SettingsControlRow.vue'
import SettingsGrid from '../../components/SettingsGrid.vue'
import SettingsItem from '../../components/SettingsItem.vue'
import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsItemSubgroup from '../../components/SettingsItemSubgroup.vue'
import SettingsSelectRow from '../../components/SettingsSelectRow.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'
import PinnedChannelsManager from './PinnedChannelsManager.vue'
import VideoPageTopBarControl from './VideoPageTopBarControl.vue'

const { t } = useI18n()

type BadgeType = 'number' | 'dot' | 'none'
type NotificationBadgeType = keyof NotificationBadgeSettings

const notificationTypes: { key: NotificationBadgeType; title: string }[] = [
  { key: 'showReplyNotificationReminder', title: 'topbar.noti_dropdown.replys' },
  { key: 'showAtNotificationReminder', title: 'topbar.noti_dropdown.mentions' },
  { key: 'showLikeNotificationReminder', title: 'topbar.noti_dropdown.likes' },
  { key: 'showSystemNotificationReminder', title: 'topbar.noti_dropdown.messages' },
  {
    key: 'showFollowedPrivateMessageUnreadCount',
    title: 'settings.notification_followed_private_messages',
  },
  {
    key: 'showUnfollowedPrivateMessageUnreadCount',
    title: 'settings.notification_unfollowed_private_messages',
  },
]

interface TopBarComponent {
  key: string
  i18nKey: string
  icon: string
  supportsBadge: boolean
}

const topBarComponents: TopBarComponent[] = [
  {
    key: 'moments',
    i18nKey: 'topbar.moments',
    icon: 'i-tabler:windmill',
    supportsBadge: true,
  },
  {
    key: 'favorites',
    i18nKey: 'topbar.favorites',
    icon: 'i-mingcute:star-line',
    supportsBadge: false,
  },
  {
    key: 'history',
    i18nKey: 'topbar.history',
    icon: 'i-mingcute:time-line',
    supportsBadge: false,
  },
  {
    key: 'watchLater',
    i18nKey: 'topbar.watch_later',
    icon: 'i-mingcute:carplay-line',
    supportsBadge: true,
  },
  {
    key: 'creatorCenter',
    i18nKey: 'topbar.creative_center',
    icon: 'i-mingcute:bulb-line',
    supportsBadge: false,
  },
  {
    key: 'upload',
    i18nKey: 'topbar.upload',
    icon: 'i-mingcute:upload-line',
    supportsBadge: false,
  },
  {
    key: 'notifications',
    i18nKey: 'topbar.notifications',
    icon: 'i-tabler:bell',
    supportsBadge: true,
  },
  {
    key: 'topBarSwitcher',
    i18nKey: 'topbar.top_bar_switcher',
    icon: 'i-tabler-refresh',
    supportsBadge: false,
  },
]

const badgeOptions = computed(() => [
  { label: t('settings.top_bar_icon_badges_opt.number'), value: 'number' },
  { label: t('settings.top_bar_icon_badges_opt.dot'), value: 'dot' },
  { label: t('settings.top_bar_icon_badges_opt.none'), value: 'none' },
])

const otherPageTopBarConfigOptions = computed(() => [
  {
    label: t('settings.video_page_top_bar_config_opt.alwaysShow'),
    value: VideoPageTopBarConfig.AlwaysShow,
  },
  {
    label: t('settings.video_page_top_bar_config_opt.showOnMouse'),
    value: VideoPageTopBarConfig.ShowOnMouse,
  },
  {
    label: t('settings.video_page_top_bar_config_opt.showOnScroll'),
    value: VideoPageTopBarConfig.ShowOnScroll,
  },
])

const topBarStyleOptions = computed<{ label: string; value: TopBarStyle }[]>(() => [
  { label: t('settings.top_bar_style_opt.default'), value: 'default' },
  { label: t('settings.top_bar_style_opt.frosted_glass'), value: 'frostedGlass' },
  { label: t('settings.top_bar_style_opt.transparent'), value: 'transparent' },
  { label: t('settings.top_bar_style_opt.exp_default'), value: 'expDefault' },
  { label: t('settings.top_bar_style_opt.exp_frosted_glass'), value: 'expFrostedGlass' },
  { label: t('settings.top_bar_style_opt.exp_transparent'), value: 'expTransparent' },
])

const topBarModeOptions = computed(() => [
  { label: t('settings.top_bar_mode_opt.bewly'), value: false },
  { label: t('settings.top_bar_mode_opt.original'), value: true },
])

const topBarPageOpenModeItems: { key: TopBarItemPageKey; i18nKey: string; icon: string }[] = [
  { key: 'moments', i18nKey: 'topbar.moments', icon: 'i-tabler:windmill' },
  { key: 'favorites', i18nKey: 'topbar.favorites', icon: 'i-mingcute:star-line' },
  { key: 'history', i18nKey: 'topbar.history', icon: 'i-mingcute:time-line' },
  { key: 'watchLater', i18nKey: 'topbar.watch_later', icon: 'i-mingcute:carplay-line' },
]

const topBarItemOpenModeOptions = computed<{ label: string; value: TopBarItemPageOpenMode }[]>(
  () => [
    { label: t('settings.top_bar_item_open_mode_opt.follow'), value: 'follow' },
    { label: t('settings.top_bar_item_open_mode_opt.bewly'), value: 'bewly' },
    { label: t('settings.top_bar_item_open_mode_opt.original'), value: 'original' },
  ],
)

const isDefaultTopBarItemOpenModes = computed(() =>
  topBarPageOpenModeItems.every(
    (item) =>
      settings.value.topBarItemPageOpenModes[item.key] ===
      originalSettings.topBarItemPageOpenModes[item.key],
  ),
)

function setTopBarItemOpenMode(key: TopBarItemPageKey, mode: TopBarItemPageOpenMode) {
  settings.value.topBarItemPageOpenModes = {
    ...settings.value.topBarItemPageOpenModes,
    [key]: mode,
  }
}

function resetTopBarItemOpenModes() {
  settings.value.topBarItemPageOpenModes = { ...originalSettings.topBarItemPageOpenModes }
}

function createDefaultComponentConfig(component: TopBarComponent) {
  return {
    key: component.key,
    visible: true,
    badgeType: (component.supportsBadge ? 'number' : 'none') as BadgeType,
  }
}

function getComponentConfig(componentKey: string) {
  return settings.value.topBarComponentsConfig?.find((component) => component.key === componentKey)
}

function resetTopBarComponents() {
  // 仅重置本组可编辑的图标，保留头像、常驻分区等其他入口的配置。
  const current = settings.value.topBarComponentsConfig
  const others = Array.isArray(current)
    ? current.filter((item) => !topBarComponents.some((component) => component.key === item.key))
    : []
  settings.value.topBarComponentsConfig = [
    ...topBarComponents.map(createDefaultComponentConfig),
    ...others,
  ]
}

function ensureTopBarComponentsConfig() {
  const currentConfig = settings.value.topBarComponentsConfig
  if (!Array.isArray(currentConfig)) {
    resetTopBarComponents()
    return
  }

  const missingConfig = topBarComponents
    .filter((component) => !currentConfig.some((config) => config.key === component.key))
    .map(createDefaultComponentConfig)

  if (missingConfig.length)
    settings.value.topBarComponentsConfig = [...currentConfig, ...missingConfig]
}

function setComponentVisibility(componentKey: string, visible: boolean) {
  const config = getComponentConfig(componentKey)
  if (config) config.visible = visible
}

function setComponentBadgeType(componentKey: string, badgeValue: BadgeType) {
  const config = getComponentConfig(componentKey)
  if (config) config.badgeType = badgeValue
}

ensureTopBarComponentsConfig()
</script>

<template>
  <div class="topbar-settings-groups" :data-settings-title="$t('settings.group_topbar')">
    <SettingsItemGroup
      :title="$t('settings.topbar_display_settings')"
      :desc="$t('settings.topbar_display_settings_desc')"
    >
      <SettingsItem :title="$t('settings.top_bar_mode')" right-width="auto">
        <Select
          v-model="settings.useOriginalBilibiliTopBar"
          :aria-label="$t('settings.top_bar_mode')"
          :options="topBarModeOptions"
          :disabled="!settings.enableTopBar"
          w="180px"
        />
      </SettingsItem>
      <SettingsSwitch
        v-model="settings.enableTopBar"
        :title="$t('settings.topbar_visibility')"
        :desc="$t('settings.topbar_visibility_desc')"
        :hint="settings.enableTopBar ? $t('settings.chk_box.show') : $t('settings.chk_box.hidden')"
      />
      <SettingsItem
        :title="$t('settings.other_page_top_bar_config')"
        :desc="$t('settings.other_page_top_bar_config_desc')"
        right-width="auto"
      >
        <Select
          v-model="settings.otherPageTopBarConfig"
          :options="otherPageTopBarConfigOptions"
          w="160px"
        />
      </SettingsItem>
      <VideoPageTopBarControl />
      <SettingsSwitch
        v-if="!settings.touchScreenOptimization"
        :title="$t('settings.open_top_bar_items_in_bewly')"
        :desc="$t('settings.open_top_bar_items_in_bewly_desc')"
        v-model="settings.openTopBarItemsInBewly"
      />
      <SettingsItemSubgroup
        v-if="!settings.touchScreenOptimization && settings.openTopBarItemsInBewly"
        :title="$t('settings.top_bar_item_open_modes')"
        :desc="$t('settings.top_bar_item_open_modes_desc')"
      >
        <template #action>
          <Button
            size="small"
            type="secondary"
            :disabled="isDefaultTopBarItemOpenModes"
            @click="resetTopBarItemOpenModes"
          >
            <template #left>
              <div i-mingcute:back-line />
            </template>
            {{ $t('common.operation.reset') }}
          </Button>
        </template>

        <SettingsSelectRow
          v-for="item in topBarPageOpenModeItems"
          :key="item.key"
          :icon="item.icon"
          :title="$t(item.i18nKey)"
          :model-value="settings.topBarItemPageOpenModes[item.key]"
          :options="topBarItemOpenModeOptions"
          @update:model-value="setTopBarItemOpenMode(item.key, $event as TopBarItemPageOpenMode)"
        />
      </SettingsItemSubgroup>
    </SettingsItemGroup>

    <SettingsItemGroup
      :title="$t('settings.topbar_style_settings')"
      :desc="$t('settings.topbar_style_settings_desc')"
    >
      <SettingsItem :title="$t('settings.top_bar_style')" right-width="auto">
        <Select v-model="settings.topBarStyle" :options="topBarStyleOptions" w="220px" />
      </SettingsItem>
      <SettingsSwitch
        :title="$t('settings.show_top_bar_theme_color_gradient')"
        v-model="settings.showTopBarThemeColorGradient"
      />
      <SettingsItem :title="$t('settings.top_bar_logo_style')" right-width="auto">
        <div
          class="logo-style-picker bew-segment-control bew-segment-control--surface"
          :class="{ 'bew-segment-control--solid': !settings.enableFrostedGlass }"
          role="radiogroup"
          :aria-label="$t('settings.top_bar_logo_style')"
        >
          <SegmentIndicator :active-key="settings.topBarLogoStyle" />
          <button
            type="button"
            class="bew-segment-control__item bew-segment-control__item--icon"
            data-segment-item
            :data-active="settings.topBarLogoStyle === 'icon'"
            role="radio"
            :aria-checked="settings.topBarLogoStyle === 'icon'"
            :title="$t('settings.top_bar_logo_style_opt.icon')"
            @click="settings.topBarLogoStyle = 'icon'"
          >
            <span
              class="logo-style-picker__icon bew-segment-control__icon i-tabler:brand-bilibili"
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            class="logo-style-picker__brand-option bew-segment-control__item"
            data-segment-item
            :data-active="settings.topBarLogoStyle === 'brand'"
            role="radio"
            :aria-checked="settings.topBarLogoStyle === 'brand'"
            :title="$t('settings.top_bar_logo_style_opt.brand')"
            @click="settings.topBarLogoStyle = 'brand'"
          >
            <span
              class="logo-style-picker__brand"
              :style="{
                maskImage: `url(${bilibiliBrandLogoUrl})`,
                WebkitMaskImage: `url(${bilibiliBrandLogoUrl})`,
              }"
              aria-hidden="true"
            />
          </button>
        </div>
      </SettingsItem>
      <SettingsSwitch
        v-if="settings.touchScreenOptimization"
        :title="$t('settings.show_home_button_in_touch_mode')"
        :desc="$t('settings.show_home_button_in_touch_mode_desc')"
        v-model="settings.showHomeButtonInTouchMode"
      />
      <SettingsSwitch
        :title="$t('settings.show_bewly_or_bili_page_switcher')"
        :desc="$t('settings.show_bewly_or_bili_page_switcher_desc')"
        v-model="settings.showBewlyOrBiliPageSwitcher"
      />
      <SettingsSwitch
        :title="$t('settings.show_bewly_or_bili_page_switcher_on_more_pages')"
        :desc="$t('settings.show_bewly_or_bili_page_switcher_on_more_pages_desc')"
        v-model="settings.showBewlyOrBiliPageSwitcherOnMorePages"
      />
    </SettingsItemGroup>

    <SettingsItemGroup
      :title="$t('settings.topbar_actions')"
      :desc="$t('settings.topbar_actions_desc')"
    >
      <template #action>
        <Button size="small" type="secondary" @click="resetTopBarComponents">
          <template #left>
            <div i-mingcute:back-line />
          </template>
          {{ $t('common.operation.reset') }}
        </Button>
      </template>

      <SettingsControlList
        :title="$t('settings.topbar_action_icon')"
        :field-title="$t('settings.badge_type')"
        :switch-title="$t('settings.visibility')"
      >
        <SettingsControlRow
          v-for="component in topBarComponents"
          :key="component.key"
          :icon="component.icon"
          :title="$t(component.i18nKey)"
          :field-title="$t('settings.badge_type')"
          :switch-title="$t('settings.visibility')"
          :model-value="getComponentConfig(component.key)?.visible ?? true"
          @update:model-value="setComponentVisibility(component.key, $event)"
        >
          <template v-if="component.supportsBadge" #default>
            <Select
              :aria-label="$t(component.i18nKey) + ' ' + $t('settings.badge_type')"
              :model-value="getComponentConfig(component.key)?.badgeType ?? 'number'"
              :options="badgeOptions"
              :disabled="!getComponentConfig(component.key)?.visible"
              @update:model-value="setComponentBadgeType(component.key, $event as BadgeType)"
            />
          </template>
        </SettingsControlRow>
      </SettingsControlList>

      <SettingsItemSubgroup
        :title="$t('settings.notification_badge_types')"
        :desc="$t('settings.notification_badge_types_desc')"
      >
        <SettingsGrid>
          <SettingsSwitch
            v-for="type in notificationTypes"
            :key="type.key"
            :title="$t(type.title)"
            v-model="settings[type.key]"
          />
        </SettingsGrid>
      </SettingsItemSubgroup>

      <SettingsSwitch
        :title="$t('settings.filter_articles_in_moments')"
        :desc="$t('settings.filter_articles_in_moments_desc')"
        v-model="settings.filterArticlesInMoments"
      />

      <SettingsSwitch
        :title="$t('settings.show_lv6_last_login_location_in_top_bar_user_pop')"
        :desc="$t('settings.show_lv6_last_login_location_in_top_bar_user_pop_desc')"
        v-model="settings.showTopBarUserPanelLv6LastLoginLocation"
      />
    </SettingsItemGroup>

    <SettingsItemGroup
      :title="$t('settings.group_topbar_pinned_channels')"
      :desc="$t('settings.topbar_pinned_channels_desc')"
      icon="i-tabler:pin-filled"
    >
      <PinnedChannelsManager />
    </SettingsItemGroup>
  </div>
</template>

<style lang="scss" scoped>
.topbar-settings-groups {
  min-width: 0;
}

.logo-style-picker {
  --bew-segment-item-active-bg: var(--bew-theme-color-20);
  --bew-segment-item-active-color: var(--bew-theme-color);
  --bew-segment-item-active-shadow: inset 0 0 0 1px var(--bew-theme-color-30);

  &__brand-option {
    padding-inline: var(--bew-space-3);
  }

  &__icon {
    width: var(--bew-icon-size-md);
    height: var(--bew-icon-size-md);
    font-size: var(--bew-icon-size-md);
  }

  &__brand {
    display: block;
    width: calc(var(--bew-control-icon-size) * 4);
    height: var(--bew-control-icon-size);
    flex: none;
    background: currentColor;
    mask-position: center;
    mask-repeat: no-repeat;
    mask-size: contain;
    -webkit-mask-position: center;
    -webkit-mask-repeat: no-repeat;
    -webkit-mask-size: contain;
  }
}
</style>
