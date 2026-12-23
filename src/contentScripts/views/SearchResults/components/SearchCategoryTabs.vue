<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import SegmentIndicator from '~/components/SegmentIndicator.vue'
import { settings } from '~/logic'

import type { SearchCategory, SearchCategoryOption } from '../types'

const props = defineProps<{
  categories: ReadonlyArray<SearchCategoryOption>
  currentCategory: SearchCategory
  categoryCounts: Record<SearchCategory, number>
}>()

const emit = defineEmits<{
  (event: 'select', category: SearchCategory): void
}>()

const { locale } = useI18n()

function handleSelect(category: SearchCategory) {
  emit('select', category)
}

function formatCount(count: number): string {
  if (!count) return ''
  if (count > 99) return '99+'
  if (count >= 10000)
    return new Intl.NumberFormat(locale.value, {
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(count)
  return `${count}`
}
</script>

<template>
  <div class="search-categories" mb-4>
    <div
      class="search-category-control bew-segment-control bew-segment-control--surface"
      :class="{ 'bew-segment-control--solid': !settings.enableFrostedGlass }"
      data-layout-edit-target="search-category-tabs"
      data-layout-settings-menu="BewlyPages"
      data-layout-settings-page="search"
      data-layout-settings-title-key="settings.group_search_results"
    >
      <div class="search-category-scroll">
        <div class="search-category-inside">
          <SegmentIndicator :active-key="props.currentCategory" />
          <button
            v-for="category in props.categories"
            :key="category.value"
            class="category-tab bew-segment-control__item bew-segment-control__item--wide"
            :class="{ active: props.currentCategory === category.value }"
            data-segment-item
            :data-active="props.currentCategory === category.value ? 'true' : undefined"
            type="button"
            @click="handleSelect(category.value)"
          >
            <div :class="category.icon" class="bew-segment-control__icon" />
            <span>{{ category.label }}</span>
            <span
              v-if="category.value !== 'all' && props.categoryCounts[category.value] > 0"
              class="category-tab__count"
            >
              ({{ formatCount(props.categoryCounts[category.value]) }})
            </span>
          </button>
        </div>
      </div>
    </div>

    <div v-if="$slots.actions" class="search-categories__actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<style scoped lang="scss">
.search-categories {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--bew-space-4);
}

.search-categories__actions {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--bew-space-4);
}

.search-category-control {
  max-width: 100%;
}

.search-category-scroll {
  height: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.search-category-inside {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--bew-control-gap);
  width: max-content;
  height: 100%;
  box-sizing: border-box;
}

@media (max-width: 600px) {
  .search-categories {
    flex-direction: column;
  }
}

.category-tab__count {
  margin-left: var(--bew-space-1);
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}
</style>
