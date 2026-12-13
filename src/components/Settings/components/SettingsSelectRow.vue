<script setup lang="ts">
import Select from '~/components/Select.vue'

import SettingsItem from './SettingsItem.vue'

defineProps<{
  title: string
  label?: string
  desc?: string
  options: readonly { label: string; value: string }[]
}>()

const model = defineModel<string>({ required: true })
</script>

<template>
  <SettingsItem class="settings-select-row" :title="title" :desc="desc" right-width="auto">
    <template #title>{{ label ?? title }}</template>
    <Select
      v-model="model"
      :aria-label="title"
      :options="options"
      class="settings-select-row__field"
    />
  </SettingsItem>
</template>

<style scoped lang="scss">
.settings-select-row {
  container-type: inline-size;
  padding-block: var(--bew-space-2);
}

.settings-select-row__field {
  width: 208px;
  max-width: 100%;
}

@container (width < 400px) {
  .settings-select-row :deep(.right-content),
  .settings-select-row__field {
    width: 100%;
  }
}
</style>
