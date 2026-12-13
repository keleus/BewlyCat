<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import RecommendationNumericFilter from '~/components/RecommendationNumericFilter.vue'
import type { NumericFilterField } from '~/utils/recommendationFilters'

import { useSettingsSearchNode } from '../../../composables/useSettingsSearchFilter'

const props = defineProps<{ field: NumericFilterField }>()
const { t } = useI18n()
const title = computed(() => t(props.field.titleKey))
const { visible, selfMatch } = useSettingsSearchNode(() => title.value)
</script>

<template>
  <RecommendationNumericFilter
    v-show="visible"
    :field="field"
    show-mode-hint
    :class="{ 'settings-search-match': selfMatch }"
    :data-settings-title="title"
  />
</template>
