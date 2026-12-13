<script setup lang="ts">
import MomentKeywordFilter from '~/components/MomentKeywordFilter.vue'
import MomentTypeToggle from '~/components/MomentTypeToggle.vue'
import { MOMENT_TYPE_FILTER_OPTIONS } from '~/constants/momentFilters'
import { settings } from '~/logic'

import SettingsItem from '../../components/SettingsItem.vue'
import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsSearchContainer from '../../components/SettingsSearchContainer.vue'
import BlockedUsersManager from './BlockedUsersManager.vue'
</script>

<template>
  <!-- Bewly 动态页与原版动态页共用同一组过滤规则；默认插槽放各自的入口/启用开关。 -->
  <SettingsItemGroup
    :title="$t('settings.group_moments_filters')"
    :desc="$t('settings.group_moments_filters_desc')"
  >
    <slot />
    <SettingsItem
      :title="$t('settings.moments_filtered_types')"
      :desc="$t('settings.moments_filtered_types_desc')"
    >
      <template #bottom>
        <SettingsSearchContainer
          class="moment-filter-tags"
          role="group"
          :aria-label="$t('settings.moments_filtered_types')"
        >
          <MomentTypeToggle
            v-for="option in MOMENT_TYPE_FILTER_OPTIONS"
            :key="option.setting"
            v-model="settings[option.setting]"
            :option="option"
            searchable
          />
        </SettingsSearchContainer>
      </template>
    </SettingsItem>
    <SettingsItem
      :title="$t('settings.moments_keyword_filter')"
      :desc="$t('settings.moments_keyword_filter_desc')"
    >
      <template #bottom>
        <MomentKeywordFilter
          v-model:enabled="settings.momentsEnableKeywordFilter"
          v-model:keywords="settings.momentsBlockedKeywords"
        />
      </template>
    </SettingsItem>
    <SettingsItem
      :title="$t('settings.moments_blocked_users')"
      :desc="$t('settings.moments_blocked_users_desc')"
    >
      <template #bottom>
        <BlockedUsersManager />
      </template>
    </SettingsItem>
  </SettingsItemGroup>
</template>

<style scoped lang="scss">
.moment-filter-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-2);
}
</style>
