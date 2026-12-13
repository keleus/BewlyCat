<script setup lang="ts">
import Slider from '~/components/Slider.vue'

import SettingsItem from './SettingsItem.vue'

defineProps<{
  title: string
  desc?: string
  min?: number
  max?: number
  unit: string
  editable?: boolean
}>()

const value = defineModel<number>({ required: true })
</script>

<template>
  <SettingsItem class="settings-slider" :title="title">
    <template #bottom>
      <Slider
        v-model="value"
        :min="min"
        :max="max"
        :label="value + unit"
        :aria-label="title"
        :editable="editable"
        :unit="unit"
      />
      <p v-if="desc" class="settings-slider__desc">{{ desc }}</p>
    </template>
  </SettingsItem>
</template>

<style scoped lang="scss">
.settings-slider {
  container-type: inline-size;
  align-self: start;

  :deep(.settings-item-bottom) {
    margin-top: var(--bew-space-2);
  }

  :deep(.b-slider) {
    min-width: 0;
    font-size: var(--bew-font-size-control);
    line-height: var(--bew-line-height-control);
  }

  :deep(input[type='range']) {
    min-width: 0;
    flex: 1;
  }
}

.settings-slider__desc {
  margin-top: var(--bew-space-2);
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
  overflow-wrap: anywhere;
}

@container (width < 220px) {
  .settings-slider :deep(.b-slider) {
    flex-direction: column;
    align-items: flex-end;

    input[type='range'] {
      flex: none;
    }
  }
}
</style>
