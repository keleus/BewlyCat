<script setup lang="ts" generic="T extends string | number">
import { isFlatFrostedGlass } from '~/logic/appearance'

defineProps<{
  options: ReadonlyArray<{ value: T; label: string }>
  selected: T
  live?: boolean
}>()

defineEmits<{ select: [value: T] }>()
</script>

<template>
  <div
    :class="
      isFlatFrostedGlass
        ? 'bew-segment-control bew-segment-control--surface bew-segment-control--static bew-segment-control--wrap'
        : 'classic-options'
    "
  >
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      :class="
        isFlatFrostedGlass
          ? 'bew-segment-control__item'
          : [live ? 'sub-category-tab' : 'filter-btn', { active: selected === option.value }]
      "
      :data-active="selected === option.value"
      :aria-pressed="selected === option.value"
      @click="$emit('select', option.value)"
    >
      {{ option.label }}
    </button>
  </div>
</template>

<style scoped lang="scss">
.classic-options {
  display: contents;
}

.filter-btn {
  padding: 0.35rem 0.75rem;
  border-radius: var(--bew-radius-half);
  background: var(--bew-fill-1);
  color: var(--bew-text-2);
  font-size: var(--bew-base-font-size);
  border: 1px solid transparent;
  cursor: pointer;
  transition:
    background-color 0.2s ease,
    color 0.2s ease,
    border-color 0.2s ease,
    box-shadow 0.2s ease,
    transform 0.2s ease;
  white-space: nowrap;
  user-select: none;

  &:hover {
    background: var(--bew-fill-2);
  }

  &.active {
    background: var(--bew-theme-color);
    color: white;
    border-color: var(--bew-theme-color);
  }

  &:active {
    transform: scale(0.98);
  }
}

.sub-category-tab {
  --uno: 'px-4 py-2 rounded-$bew-radius-half transition-colors duration-200 hover:bg-$bew-fill-1 text-sm font-medium';

  &.active {
    --uno: 'bg-$bew-theme-color-20 text-$bew-theme-color';
  }
}
</style>
