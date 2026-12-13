<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import type { MomentTypeFilterOption } from '~/constants/momentFilters'

import SettingsToggleTag from './Settings/components/SettingsToggleTag.vue'

defineProps<{
  option: MomentTypeFilterOption
  searchable?: boolean
}>()

const hidden = defineModel<boolean>({ required: true })
const { t } = useI18n()
const status = computed(() =>
  t(hidden.value ? 'settings.moments_type_hidden' : 'settings.moments_type_visible'),
)
</script>

<template>
  <SettingsToggleTag
    v-model="hidden"
    :label="t(option.labelKey)"
    :icon="option.icon"
    :description="status"
    :searchable="searchable"
    inverted
    state-icon="visibility"
  />
</template>
