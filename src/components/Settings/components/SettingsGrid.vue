<script setup lang="ts">
// 仅用于同一功能的一组同类选项。独立设置按单行排列，保持标题和控件对齐。
import SettingsSearchContainer from './SettingsSearchContainer.vue'

defineProps<{
  /** 为同类短开关提供行标题，保留各项完整的搜索标题。 */
  label?: string
  columns?: 2 | 3
}>()
</script>

<template>
  <SettingsSearchContainer class="settings-grid">
    <div
      :class="{ 'settings-grid__row': label }"
      :role="label ? 'group' : undefined"
      :aria-label="label"
    >
      <span v-if="label" class="settings-grid__label">{{ label }}</span>
      <div class="settings-grid__items" :class="{ 'settings-grid__items--three': columns === 3 }">
        <slot />
      </div>
    </div>
  </SettingsSearchContainer>
</template>

<style scoped lang="scss">
.settings-grid {
  container-type: inline-size;
  padding-block: var(--bew-space-3);
}

:where(.b-settings-item:not(.settings-search-hidden), .settings-grid:not(.settings-search-hidden))
  ~ .settings-grid {
  border-top: 1px solid var(--bew-border-color);
}

.settings-grid__items {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: center;
  gap: var(--bew-space-3) var(--bew-space-8);

  > :deep(.b-settings-item) {
    padding: 0;
    border: 0;
  }

  :deep(.settings-item-title) {
    font-size: var(--bew-font-size-control);
    line-height: var(--bew-line-height-control);
  }

  :deep(.settings-item-desc) {
    font-size: var(--bew-font-size-caption);
    line-height: var(--bew-line-height-caption);
  }

  // 条件开关可能只剩一项，搜索命中的行也保持与普通列表右侧对齐。
  > :deep(:only-child),
  > :deep(.settings-search-match) {
    grid-column: 1 / -1;
  }
}

@container (max-width: 599px) {
  .settings-grid__items {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--bew-space-2);
  }
}

.settings-grid__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: baseline;
  gap: var(--bew-space-2) var(--bew-space-4);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);

  .settings-grid__items {
    gap: var(--bew-space-2) var(--bew-space-6);
  }

  :deep(.settings-item-content) {
    column-gap: var(--bew-space-2);
  }
}

.settings-grid__label {
  color: var(--bew-text-2);
  font-weight: var(--bew-font-weight-medium);
  overflow-wrap: anywhere;
}

// 短开关先将行标题移到上方，再按可用宽度减少列数。
@container (360px <= width < 600px) {
  .settings-grid__row .settings-grid__items {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@container (360px <= width < 528px) {
  .settings-grid__items--three > :deep(:nth-child(3):last-child) {
    grid-column: 1 / -1;
  }
}

@container (width >= 528px) {
  .settings-grid__row .settings-grid__items--three {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@container (width >= 656px) {
  .settings-grid__row {
    grid-template-columns: 7em minmax(0, 1fr);
  }
}
</style>
