<script setup lang="ts">
import { useSettingsSearchNode } from '../composables/useSettingsSearchFilter'

const props = withDefaults(
  defineProps<{
    label: string
    shortLabel?: string
    description?: string
    icon?: string
    inverted?: boolean
    stateIcon?: 'visibility' | 'check'
    sortable?: boolean
    searchable?: boolean
    searchKey?: string
  }>(),
  {
    searchable: false,
    stateIcon: 'visibility',
  },
)

const model = defineModel<boolean>({ required: true })
const active = computed(() => (props.inverted ? !model.value : model.value))
const { visible, selfMatch } = useSettingsSearchNode(() => props.label, {
  searchable: props.searchable,
  searchKey: () => props.searchKey,
})

function toggle() {
  model.value = !model.value
}
</script>

<template>
  <button
    v-show="visible"
    type="button"
    class="settings-toggle-tag"
    :class="{ 'is-active': active, 'is-sortable': sortable, 'settings-search-match': selfMatch }"
    :data-settings-title="label"
    :aria-pressed="active"
    :aria-label="description ? `${label}：${description}` : label"
    :title="description ?? (shortLabel ? label : undefined)"
    @click="toggle"
  >
    <span v-if="icon" class="bew-control-icon" :class="icon" aria-hidden="true" />
    <span class="settings-toggle-tag__label">{{ shortLabel ?? label }}</span>
    <span
      aria-hidden="true"
      class="bew-control-icon settings-toggle-tag__state"
      :class="
        stateIcon === 'check'
          ? active
            ? 'i-tabler-square-check'
            : 'i-tabler-square'
          : active
            ? 'i-tabler-eye'
            : 'i-tabler-eye-off'
      "
    />
  </button>
</template>

<style scoped lang="scss">
.settings-toggle-tag {
  display: inline-flex;
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  min-height: var(--bew-control-height);
  align-items: center;
  gap: var(--bew-control-gap);
  padding: var(--bew-control-padding) var(--bew-control-item-padding-x);
  border: 1px solid color-mix(in oklab, var(--bew-border-color), transparent 32%);
  border-radius: var(--bew-flat-tag-radius, var(--bew-badge-radius));
  color: var(--bew-text-2);
  background: var(--bew-fill-1);
  font: inherit;
  user-select: none;
  font-size: var(--bew-control-label-size);
  font-weight: var(--bew-font-weight-medium);
  line-height: var(--bew-control-label-line-height);
  cursor: pointer;
  transition:
    color 0.18s ease,
    border-color 0.18s ease,
    background-color 0.18s ease;
}

.settings-toggle-tag__label {
  min-width: 0;
  overflow-wrap: anywhere;
  white-space: normal;
}

.settings-toggle-tag:hover {
  color: var(--bew-text-1);
  background: var(--bew-fill-2);
}

.settings-toggle-tag:focus-visible {
  box-shadow: inset 0 0 0 1px currentColor;
  outline: 0;
}

.settings-toggle-tag.is-active {
  border-color: var(--bew-flat-tag-border, var(--bew-theme-color-30));
  color: var(--bew-flat-selection-color, var(--bew-theme-color));
  background: var(
    --bew-flat-selection-bg,
    color-mix(in oklab, var(--bew-theme-color-20), transparent 28%)
  );
}

.settings-toggle-tag.is-active:hover {
  border-color: var(--bew-flat-tag-border, var(--bew-theme-color));
  background: var(
    --bew-flat-tag-hover,
    color-mix(in oklab, var(--bew-theme-color-20), transparent 10%)
  );
}

.settings-toggle-tag.is-sortable {
  cursor: grab;
  touch-action: none;

  .settings-toggle-tag__state {
    margin-inline-start: var(--bew-space-0-5);
  }

  &:not(.is-active, :hover) .settings-toggle-tag__state {
    color: var(--bew-text-3);
  }

  &:active {
    cursor: grabbing;
  }

  // 拖动副本会经过其他标签，使用实色底避免下层文字透出。
  &.sortable-fallback {
    background: var(--bew-elevated-solid);
    box-shadow: var(--bew-shadow-1);

    &.is-active {
      background: color-mix(in oklab, var(--bew-theme-color) 10%, var(--bew-elevated-solid));
    }
  }
}
</style>
