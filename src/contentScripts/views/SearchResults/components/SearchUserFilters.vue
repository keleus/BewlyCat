<script lang="ts" setup>
import { ref } from 'vue'

import SearchFilterOptions from './SearchFilterOptions.vue'

interface UserFilterOption {
  value: string | number
  label: string
}

const props = defineProps<{
  orderOptions: ReadonlyArray<UserFilterOption>
  userTypeOptions: ReadonlyArray<UserFilterOption>
}>()

const emit = defineEmits<{
  'update:order': [value: string]
  'update:userType': [value: number]
}>()

const userOrder = defineModel<string>('order', { default: '' })
const userType = defineModel<number>('userType', { default: 0 })

// 更多筛选的展开状态
const isMoreFiltersExpanded = ref(false)

function handleOrderChange(value: string) {
  userOrder.value = value
  emit('update:order', value)
}

function handleUserTypeSelect(value: number) {
  userType.value = value
  emit('update:userType', value)
}
</script>

<template>
  <div class="filter-bar" mb-4 flex="~ col" gap-3>
    <!-- 排序 + 更多筛选按钮 -->
    <div flex items-center gap-2>
      <span text="sm $bew-text-2" min-w-12>{{ $t('search.sort') }}</span>
      <div flex items-center gap-2 flex-wrap flex-1>
        <SearchFilterOptions
          :options="props.orderOptions"
          :selected="userOrder"
          @select="handleOrderChange($event as string)"
        />
      </div>
      <button
        class="more-filters-btn"
        flex
        items-center
        gap-1
        type="button"
        @click="isMoreFiltersExpanded = !isMoreFiltersExpanded"
      >
        <span text="sm $bew-text-2">{{ $t('search.more_filters') }}</span>
        <div class="toggle-icon" :class="{ expanded: isMoreFiltersExpanded }">
          <div class="i-tabler:chevron-down" text="sm $bew-text-3" />
        </div>
      </button>
    </div>

    <!-- 更多筛选内容 -->
    <div v-show="isMoreFiltersExpanded" flex="~ col" gap-3>
      <!-- 用户类型 -->
      <div flex items-center gap-2>
        <span text="sm $bew-text-2" min-w-12>{{ $t('search.user_type') }}</span>
        <div flex items-center gap-2 flex-wrap>
          <SearchFilterOptions
            :options="props.userTypeOptions"
            :selected="userType"
            @select="handleUserTypeSelect($event as number)"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.more-filters-btn {
  background: transparent;
  border: none;
  cursor: pointer;
  padding: 0.35rem 0.75rem;
  user-select: none;
  white-space: nowrap;
  transition:
    background-color 0.2s ease,
    color 0.2s ease,
    border-color 0.2s ease,
    box-shadow 0.2s ease,
    transform 0.2s ease;

  &:hover {
    span {
      color: var(--bew-text-1);
    }
  }
}

.toggle-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.2s ease;

  &.expanded {
    transform: rotate(180deg);
  }
}
</style>
