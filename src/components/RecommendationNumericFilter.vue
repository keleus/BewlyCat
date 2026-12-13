<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Input from '~/components/Input.vue'
import { settings } from '~/logic'
import type { NumericFilterField } from '~/utils/recommendationFilters'
import { normalizeFilterValue } from '~/utils/recommendationFilters'

const props = defineProps<{ field: NumericFilterField; showModeHint?: boolean }>()
const { t } = useI18n()
const input = ref<InstanceType<typeof Input>>()
const label = computed(() => t(props.field.labelKey))
const unit = computed(() => t(props.field.unitKey))
const hint = computed(() => {
  const { webOnly, min, max } = props.field
  const parts = []
  if (props.showModeHint && webOnly) parts.push(t('settings.filter_web_only'))
  if (min > 1) parts.push(String(min) + '–' + max + ' ' + unit.value)
  return parts.join(' · ')
})

const threshold = computed(() => {
  const field = props.field
  return settings.value[field.enabledKey]
    ? normalizeFilterValue(field, settings.value[field.valueKey])
    : undefined
})

// 保留尚未输完的数字（如输入 14 天时的首位 1），配置始终保存有效整数。
const draft = ref<string>()
function handleInput(value: string | number | undefined) {
  draft.value = String(value ?? '')
  const field = props.field
  const next = normalizeFilterValue(field, value)
  if (next !== undefined) settings.value[field.valueKey] = next
  settings.value[field.enabledKey] = next !== undefined
}

function handleClear() {
  settings.value[props.field.enabledKey] = false
  draft.value = undefined
  input.value?.focus()
}
</script>

<template>
  <div
    class="numeric-filter-cell bew-numeric-filter"
    :class="{ 'is-active': threshold !== undefined }"
  >
    <div class="numeric-filter-cell__head bew-numeric-filter__label" :title="t(field.descKey)">
      <span>{{ label }}</span>
      <span v-if="hint" class="numeric-filter-cell__hint">
        {{ hint }}
      </span>
    </div>
    <Input
      ref="input"
      class="numeric-filter-cell__input bew-numeric-filter__input"
      :model-value="draft ?? threshold ?? ''"
      size="small"
      type="number"
      :min="field.min"
      :max="field.max"
      :placeholder="$t('settings.filter_no_limit')"
      :aria-label="`${label} (${unit}) ${hint}`.trim()"
      @update:model-value="handleInput"
      @blur="draft = undefined"
      @enter="draft = undefined"
    >
      <template #suffix>
        <div class="bew-numeric-filter__suffix">
          <span class="bew-numeric-filter__unit">{{ unit }}</span>
          <button
            v-if="threshold !== undefined"
            type="button"
            class="bew-filter-clear"
            :aria-label="`${$t('settings.filter_clear')} ${t(field.titleKey)}`"
            :title="$t('settings.filter_clear')"
            @mousedown.prevent
            @click="handleClear"
          >
            <i class="bew-control-icon i-tabler-x" aria-hidden="true" />
          </button>
        </div>
      </template>
    </Input>
  </div>
</template>

<style lang="scss" scoped>
.numeric-filter-cell {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-2);
  min-width: 0;
}

.numeric-filter-cell__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--bew-space-1) var(--bew-space-2);
  min-width: 0;
  overflow-wrap: anywhere;
}

.numeric-filter-cell__hint {
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-regular);
  line-height: var(--bew-line-height-caption);
}

.numeric-filter-cell__input {
  box-sizing: border-box;
  flex: 0 0 148px;
  min-width: 0;
}

@container (max-width: 279px) {
  .numeric-filter-cell {
    flex-direction: column;
    align-items: stretch;
  }

  .numeric-filter-cell__input {
    flex: none;
  }
}
</style>
