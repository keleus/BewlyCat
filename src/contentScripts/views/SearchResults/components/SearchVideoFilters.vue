<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import DatePicker from './DatePicker.vue'
import SearchFilterOptions from './SearchFilterOptions.vue'

const props = defineProps<{
  orderOptions: ReadonlyArray<{ value: string; label: string }>
  durationOptions: ReadonlyArray<{ value: number; label: string }>
  timeRangeOptions: ReadonlyArray<{ value: string; label: string }>
}>()

const videoOrder = defineModel<string>('videoOrder', { default: '' })
const duration = defineModel<number>('duration', { default: 0 })
const timeRange = defineModel<string>('timeRange', { default: 'all' })
const customStartDate = defineModel<string>('customStartDate', { default: '' })
const customEndDate = defineModel<string>('customEndDate', { default: '' })

const customStartInput = ref('')
const customEndInput = ref('')

// 更多筛选的展开状态
const isMoreFiltersExpanded = ref(false)

// 监听父组件的日期变化，同步到本地输入
watch(
  [customStartDate, customEndDate],
  ([start, end]) => {
    if (customStartInput.value !== start) customStartInput.value = start || ''
    if (customEndInput.value !== end) customEndInput.value = end || ''
  },
  { immediate: true },
)

// 监听自定义日期输入，只有两个日期都选择后才触发筛选
watch([customStartInput, customEndInput], ([start, end]) => {
  // 两个日期都选择后才触发
  if (start && end) {
    timeRange.value = 'custom'
    customStartDate.value = start
    customEndDate.value = end
  }
  // 如果清空了所有日期
  else if (!start && !end && timeRange.value === 'custom') {
    timeRange.value = 'all'
    customStartDate.value = ''
    customEndDate.value = ''
  }
})

function handleTimeRangeSelect(value: string) {
  // 选择预设选项时，切换模式并清空自定义日期
  timeRange.value = value
  customStartInput.value = ''
  customEndInput.value = ''
  customStartDate.value = ''
  customEndDate.value = ''
}

// 格式化日期为 YYYY-MM-DD
function formatDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

// 获取今天的日期，用于限制日期选择器的最大日期
const maxDate = computed(() => formatDate(new Date()))
</script>

<template>
  <div class="filter-bar" mb-4 flex="~ col" gap-3>
    <!-- 排序 + 更多筛选按钮 -->
    <div flex items-center gap-2>
      <span text="sm $bew-text-2" min-w-12>{{ $t('search.sort') }}</span>
      <div flex items-center gap-2 flex-wrap flex-1>
        <SearchFilterOptions
          :options="props.orderOptions"
          :selected="videoOrder"
          @select="videoOrder = $event"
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
      <!-- 时长 -->
      <div flex items-center gap-2>
        <span text="sm $bew-text-2" min-w-12>{{ $t('search.duration') }}</span>
        <div flex items-center gap-2 flex-wrap>
          <SearchFilterOptions
            :options="props.durationOptions"
            :selected="duration"
            @select="duration = $event"
          />
        </div>
      </div>

      <!-- 日期 -->
      <div flex items-center gap-2>
        <span text="sm $bew-text-2" min-w-12>{{ $t('search.date') }}</span>
        <div flex items-center gap-2 flex-wrap>
          <SearchFilterOptions
            :options="props.timeRangeOptions"
            :selected="timeRange"
            @select="handleTimeRangeSelect"
          />
          <DatePicker
            v-model="customStartInput"
            :max="maxDate"
            :placeholder="$t('search.start_date')"
          />
          <span text="sm $bew-text-3">{{ $t('search.to') }}</span>
          <DatePicker
            v-model="customEndInput"
            :max="maxDate"
            :placeholder="$t('search.end_date')"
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
