<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import { settings } from '~/logic'
import { shouldShowBewlyTopBar } from '~/utils/bilibiliTopBar'

import SettingsItemGroup from '../components/SettingsItemGroup.vue'
import SettingsSelectRow from '../components/SettingsSelectRow.vue'

const { t } = useI18n()

type LinkOpeningItem = 'top-bar' | 'video-card' | 'search-bar'

const props = defineProps<{
  items?: readonly LinkOpeningItem[]
}>()

function showItem(item: LinkOpeningItem) {
  return !props.items || props.items.includes(item)
}

const isBewlyTopBarEnabled = computed(() =>
  shouldShowBewlyTopBar(
    settings.value.enableTopBarModule,
    settings.value.enableTopBar,
    settings.value.useOriginalBilibiliTopBar,
  ),
)

const openModeOptions = computed(() => {
  return [
    {
      label: t('settings.link_opening_behavior_opt.current_tab'),
      value: 'currentTab',
    },
    {
      label: t('settings.link_opening_behavior_opt.current_tab_if_not_homepage'),
      value: 'currentTabIfNotHomepage',
    },
    {
      label: t('settings.link_opening_behavior_opt.current_tab_if_homepage'),
      value: 'currentTabIfHomepage',
    },
    {
      label: t('settings.link_opening_behavior_opt.background'),
      value: 'background',
    },
    {
      label: t('settings.link_opening_behavior_opt.new_tab'),
      value: 'newTab',
    },
  ]
})

const searchBarOpenModeOptions = computed(() => {
  return [
    {
      label: t('settings.link_opening_behavior_opt.current_tab'),
      value: 'currentTab',
    },
    {
      label: t('settings.link_opening_behavior_opt.current_tab_if_not_homepage'),
      value: 'currentTabIfNotHomepage',
    },
    {
      label: t('settings.link_opening_behavior_opt.current_tab_if_homepage'),
      value: 'currentTabIfHomepage',
    },
    {
      label: t('settings.link_opening_behavior_opt.current_tab_if_not_video_page'),
      value: 'currentTabIfNotVideoPage',
    },
    {
      label: t('settings.link_opening_behavior_opt.background'),
      value: 'background',
    },
    {
      label: t('settings.link_opening_behavior_opt.new_tab'),
      value: 'newTab',
    },
  ]
})

const videoCardOpenModeOptions = computed(() => {
  return [
    {
      label: t('settings.link_opening_behavior_opt.current_tab'),
      value: 'currentTab',
    },
    {
      label: t('settings.link_opening_behavior_opt.drawer'),
      value: 'drawer',
    },
    {
      label: t('settings.link_opening_behavior_opt.dialog'),
      value: 'dialog',
    },
    {
      label: t('settings.link_opening_behavior_opt.background'),
      value: 'background',
    },
    {
      label: t('settings.link_opening_behavior_opt.new_tab'),
      value: 'newTab',
    },
  ]
})
</script>

<template>
  <SettingsItemGroup
    :title="$t('settings.group_link_opening_behavior')"
    :desc="
      showItem('search-bar') || (showItem('top-bar') && isBewlyTopBarEnabled)
        ? $t('settings.link_opening_behavior_desc')
        : undefined
    "
  >
    <SettingsSelectRow
      v-if="showItem('top-bar') && isBewlyTopBarEnabled"
      v-model="settings.topBarLinkOpenMode"
      :title="$t('settings.top_bar_link_opening_behavior')"
      :label="$t('settings.top_bar_link_opening_behavior_label')"
      :options="openModeOptions"
    />
    <SettingsSelectRow
      v-if="showItem('video-card') && !settings.useOriginalBilibiliHomepage"
      v-model="settings.videoCardLinkOpenMode"
      :title="$t('settings.video_card_link_opening_behavior')"
      :label="$t('settings.video_card_link_opening_behavior_label')"
      :desc="$t('settings.video_card_link_opening_behavior_desc')"
      :options="videoCardOpenModeOptions"
    />
    <SettingsSelectRow
      v-if="showItem('search-bar')"
      v-model="settings.searchBarLinkOpenMode"
      :title="$t('settings.search_bar_link_opening_behavior')"
      :label="$t('settings.search_bar_link_opening_behavior_label')"
      :options="searchBarOpenModeOptions"
    />
  </SettingsItemGroup>
</template>
