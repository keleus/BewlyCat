<script setup lang="ts">
import Radio from '~/components/Radio.vue'

import SettingsItem from './SettingsItem.vue'

defineProps<{
  title: string
  desc?: string
  /** 仅用于显示的短标签，标题仍用于设置搜索和定位。 */
  label?: string
  hint?: string
  help?: string
  badge?: string
  performanceImpact?: boolean
  icon?: string
  warning?: boolean
  disabled?: boolean
  excludeFromSearch?: boolean
  searchKey?: string
}>()

const model = defineModel<boolean>({ required: true })
const inputId = useId()
</script>

<template>
  <SettingsItem
    :class="{ 'switch-only': !$slots.actions }"
    :title="title"
    :desc="desc"
    :badge="performanceImpact ? $t('settings.badge_performance_impact') : badge"
    :badge-title="performanceImpact ? $t('common.performance_impact_warn') : undefined"
    :exclude-from-search="excludeFromSearch"
    :search-key="searchKey"
    right-width="auto"
  >
    <template #title>
      <label
        class="switch-label"
        :class="{ disabled }"
        :for="inputId"
        :title="help ?? (label ? title : undefined)"
      >
        <i v-if="icon" class="bew-control-icon" :class="[icon, { warning }]" aria-hidden="true" />
        <span><slot name="title">{{ label ?? title }}</slot></span>
        <span v-if="hint" class="switch-hint">{{ hint }}</span>
      </label>
    </template>
    <template v-if="$slots.desc || (warning && desc)" #desc>
      <slot name="desc"><span class="bew-warning-text">{{ desc }}</span></slot>
    </template>
    <div class="switch-actions">
      <slot name="actions" />
      <Radio v-model="model" :input-id="inputId" :disabled="disabled" :aria-description="help" />
    </div>
    <template v-if="$slots.bottom" #bottom>
      <slot name="bottom" />
    </template>
  </SettingsItem>
</template>

<style scoped lang="scss">
// 单一开关始终与文字同行。带额外操作的设置保留整组换行的空间。
.switch-only > :deep(.settings-item-content) {
  flex-wrap: nowrap;

  .right-content {
    flex-shrink: 0;
  }
}

.switch-label,
.switch-actions {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: var(--bew-space-2);
}

.switch-label {
  min-height: 24px;
  flex-wrap: wrap;
  row-gap: var(--bew-space-1);
  cursor: pointer;

  &.disabled {
    cursor: not-allowed;
    color: var(--bew-text-2);
  }

  i:not(.warning) {
    color: var(--bew-text-2);
  }

  i.warning {
    color: var(--bew-warning-text-color);
  }
}

.switch-actions {
  flex-wrap: wrap;
  justify-content: flex-end;

  > label {
    flex-shrink: 0;
    gap: 0;
  }
}

.switch-hint {
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-regular);
  line-height: var(--bew-line-height-caption);
}
</style>
