<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import SearchFilterOptions from './SearchFilterOptions.vue'

export type LiveSubCategory = 'all' | 'live_room' | 'live_user'

interface LiveSubCategoryOption {
  value: LiveSubCategory
  label: string
}

const props = defineProps<{
  subCategory: LiveSubCategory
}>()

const emit = defineEmits<{
  'update:subCategory': [value: LiveSubCategory]
}>()

const { t } = useI18n()
const subCategories = computed<LiveSubCategoryOption[]>(() => [
  { value: 'all', label: t('search.all') },
  { value: 'live_room', label: t('search.live_rooms') },
  { value: 'live_user', label: t('search.streamers') },
])

function handleSubCategoryChange(value: LiveSubCategory) {
  emit('update:subCategory', value)
}
</script>

<template>
  <div class="search-live-filters" mb-4>
    <!-- 子分类切换 -->
    <div flex items-center gap-2 flex-wrap>
      <SearchFilterOptions
        :options="subCategories"
        :selected="props.subCategory"
        live
        @select="handleSubCategoryChange"
      />
    </div>
  </div>
</template>
