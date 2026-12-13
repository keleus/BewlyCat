<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import HeaderFilterPopover from '~/components/HeaderFilterPopover.vue'
import Radio from '~/components/Radio.vue'
import RecommendationNumericFilter from '~/components/RecommendationNumericFilter.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { settings } from '~/logic'
import {
  getNumericFilters,
  getRecommendationFilters,
  ruleFilters,
} from '~/utils/recommendationFilters'

const { t } = useI18n()
const { openSettings, refreshCurrentPage } = useBewlyApp()

let signatureOnOpen = ''

// 竖屏过滤只对 App 推荐有效，点赞数与发布时间只对 Web 推荐有效；面板只列出当前模式可用的条件。
const isAppMode = computed(() => settings.value.recommendationMode === 'app')
const numericFilters = computed(() => getNumericFilters(settings.value.recommendationMode))
const activeFilters = computed(() => getRecommendationFilters(settings.value))

const triggerLabel = computed(() =>
  activeFilters.value.count
    ? t('home.recommendation_filter.entry_active', { count: activeFilters.value.count })
    : t('home.recommendation_filter.entry'),
)

function handleOpen() {
  signatureOnOpen = activeFilters.value.signature
}

// 过滤只作用于新请求的推荐，条件变化后按新条件重新加载。
function handleClose() {
  if (activeFilters.value.signature !== signatureOnOpen) refreshCurrentPage()
}

function openFilterSettings(close: () => void, targetTitleKey: string) {
  close()
  openSettings({
    menu: 'BewlyPages',
    secondaryPage: 'home',
    targetTitleKey,
  })
}
</script>

<template>
  <HeaderFilterPopover
    :label="triggerLabel"
    :title="t('home.recommendation_filter.title')"
    :active="activeFilters.count > 0"
    @open="handleOpen"
    @close="handleClose"
  >
    <template #actions="{ close }">
      <button
        type="button"
        class="header-filter-link"
        @click="openFilterSettings(close, 'settings.group_recommendation_filters')"
      >
        {{ t('home.recommendation_filter.more_settings') }}
      </button>
    </template>

    <template #default="{ close }">
      <div class="header-filter-section">
        <Radio
          v-if="isAppMode"
          v-model="settings.filterOutVerticalVideos"
          class="header-filter-switch"
          :label="t('home.recommendation_filter.vertical_videos')"
        />
        <RecommendationNumericFilter
          v-for="field in numericFilters"
          :key="field.enabledKey"
          :field="field"
        />
      </div>

      <div class="header-filter-section">
        <div v-for="rule in ruleFilters" :key="rule.enabledKey" class="rec-filter-row">
          <div class="rec-filter-row__meta">
            <span class="rec-filter-row__label">{{ t(rule.titleKey) }}</span>
            <span class="rec-filter-row__count">
              {{
                t('home.recommendation_filter.rule_count', {
                  count: settings[rule.listKey].length,
                })
              }}
            </span>
          </div>
          <div class="rec-filter-row__controls">
            <button
              type="button"
              class="header-filter-link"
              @click="openFilterSettings(close, rule.titleKey)"
            >
              {{ t('home.recommendation_filter.manage') }}
            </button>
            <Radio
              :model-value="!!settings[rule.listKey].length && settings[rule.enabledKey]"
              :disabled="!settings[rule.listKey].length"
              @update:model-value="settings[rule.enabledKey] = $event"
              class="rec-filter-row__switch"
              :aria-label="t(rule.titleKey)"
            />
          </div>
        </div>
      </div>

      <div class="header-filter-section">
        <Radio
          v-model="settings.disableFilterForFollowedUser"
          class="header-filter-switch"
          :label="t('settings.disable_filters_for_followed_users_label')"
        />
        <p class="header-filter-caption">
          {{ t('home.recommendation_filter.apply_hint') }}
        </p>
      </div>
    </template>
  </HeaderFilterPopover>
</template>

<style scoped lang="scss">
.rec-filter-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-2);
}

.rec-filter-row__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--bew-space-1) var(--bew-space-2);
  min-width: 0;
  flex: 1;
  overflow-wrap: anywhere;
}

.rec-filter-row__label {
  font-weight: var(--bew-font-weight-regular);
  min-width: 0;
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
}

.rec-filter-row__count {
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.rec-filter-row__controls {
  display: inline-flex;
  align-items: center;
  gap: var(--bew-space-2);
  flex-shrink: 0;
}

.rec-filter-row__switch {
  gap: 0;
}
</style>
