<script lang="ts" setup>
import { settings } from '~/logic'

import SettingsGrid from '../components/SettingsGrid.vue'
import SettingsItemGroup from '../components/SettingsItemGroup.vue'
import SettingsSwitch from '../components/SettingsSwitch.vue'
</script>

<template>
  <div>
    <SettingsItemGroup :title="$t('settings.group_ad_blocking')">
      <SettingsSwitch :title="$t('settings.block_ads')" v-model="settings.blockAds" />
      <SettingsSwitch
        :title="$t('settings.block_top_search_page_ads')"
        :desc="$t('settings.block_top_search_page_ads_desc')"
        v-model="settings.blockTopSearchPageAds"
      />
      <SettingsSwitch
        :title="$t('settings.clean_url_argument')"
        v-model="settings.cleanUrlArgument"
      />
    </SettingsItemGroup>

    <SettingsItemGroup :title="$t('settings.group_clean_share_link')">
      <SettingsSwitch
        :title="$t('settings.enable_clean_share_link')"
        :desc="$t('settings.enable_clean_share_link_desc')"
        v-model="settings.enableCleanShareLink"
      />
      <SettingsGrid
        v-if="settings.enableCleanShareLink"
        role="group"
        :aria-label="$t('settings.group_clean_share_link')"
      >
        <SettingsSwitch
          :title="$t('settings.clean_share_link_include_title')"
          :help="$t('settings.clean_share_link_include_title_desc')"
          v-model="settings.cleanShareLinkIncludeTitle"
        />
        <SettingsSwitch
          :title="$t('settings.clean_share_link_include_cover')"
          :help="$t('settings.clean_share_link_include_cover_desc')"
          v-model="settings.cleanShareLinkIncludeCover"
        />
        <SettingsSwitch
          :title="$t('settings.clean_share_link_remove_tracking_params')"
          :help="$t('settings.clean_share_link_remove_tracking_params_desc')"
          v-model="settings.cleanShareLinkRemoveTrackingParams"
        />
      </SettingsGrid>
    </SettingsItemGroup>
  </div>
</template>
