<script lang="ts" setup>
import { useI18n } from 'vue-i18n'

import Select from '~/components/Select.vue'
import { settings } from '~/logic'

import SettingsItem from '../../components/SettingsItem.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'

const { t } = useI18n()
const isBewlyPagesEnabled = computed(() => !settings.value.useOriginalBilibiliHomepage)
const paginationModeOptions = computed(() => [
  { label: t('settings.search_results_pagination_mode_opt.scroll'), value: 'scroll' as const },
  {
    label: t('settings.search_results_pagination_mode_opt.pagination'),
    value: 'pagination' as const,
  },
])
</script>

<template>
  <SettingsSwitch
    v-if="isBewlyPagesEnabled"
    :title="$t('settings.use_plugin_search_results_page')"
    v-model="settings.usePluginSearchResultsPage"
    :desc="$t('settings.use_plugin_search_results_page_desc')"
  />

  <SettingsSwitch
    :title="$t('settings.depersonalize_search_results')"
    :desc="$t('settings.depersonalize_search_results_desc')"
    v-model="settings.depersonalizeSearchResults"
  />

  <SettingsSwitch
    v-if="isBewlyPagesEnabled"
    :title="$t('settings.show_search_identity_switcher')"
    :desc="$t('settings.show_search_identity_switcher_desc')"
    v-model="settings.showSearchIdentitySwitcher"
  />

  <SettingsItem
    v-if="isBewlyPagesEnabled"
    :title="$t('settings.search_results_pagination_mode')"
    right-width="auto"
  >
    <Select
      v-model="settings.searchResultsPaginationMode"
      :aria-label="$t('settings.search_results_pagination_mode')"
      :options="paginationModeOptions"
      w="160px"
    />
  </SettingsItem>
</template>
