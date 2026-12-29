<script setup lang="ts">
import { useSettingsSearchNode } from '../composables/useSettingsSearchFilter'

type RightWidth = 'default' | 'auto'

const props = withDefaults(
  defineProps<{
    title?: string
    desc?: string
    rightWidth?: RightWidth
    badge?: string
    badgeTitle?: string
    excludeFromSearch?: boolean
    searchKey?: string
  }>(),
  {
    rightWidth: 'default',
    excludeFromSearch: false,
  },
)

const { visible, selfMatch } = useSettingsSearchNode(() => props.title, {
  excludeFromSearch: props.excludeFromSearch,
  searchKey: () => props.searchKey,
})
</script>

<template>
  <div
    v-show="visible"
    class="b-settings-item"
    :class="{ 'settings-search-match': selfMatch, 'settings-search-hidden': !visible }"
    :data-settings-title="title"
  >
    <div class="b-settings-item-row settings-item-content" :class="`right-width-${rightWidth}`">
      <div class="left-content">
        <div v-if="$slots.title || title || badge" class="settings-item-title">
          <slot name="title">{{ title }}</slot>
          <span v-if="badge" class="bew-warning-badge" :title="badgeTitle">{{ badge }}</span>
        </div>
        <div v-if="$slots.desc || desc" class="settings-item-desc">
          <slot name="desc">{{ desc }}</slot>
        </div>
      </div>
      <div v-if="$slots.default" class="right-content">
        <slot />
      </div>
    </div>
    <div v-if="$slots.bottom" class="settings-item-bottom">
      <slot name="bottom" />
    </div>
  </div>
</template>

<style lang="scss" scoped>
.b-settings-item {
  min-width: 0;
  padding-block: var(--bew-space-3);
}

.settings-item-content {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--bew-space-2) var(--bew-space-4);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
}

.left-content {
  flex: 1 1 160px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.settings-item-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--bew-space-2);
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-body);
  font-weight: var(--bew-font-weight-regular);
  line-height: var(--bew-line-height-body);
}

.settings-item-desc {
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
}

.settings-item-title + .settings-item-desc {
  margin-top: var(--bew-space-1);
}

.right-content {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  max-width: 100%;
  min-width: 0;
  margin-inline-start: auto;
  gap: var(--bew-space-1);

  > :deep(*) {
    max-width: 100%;
  }
}

.settings-item-bottom {
  margin-top: var(--bew-space-3);
}

:where(.b-settings-item:not(.settings-search-hidden), .settings-grid:not(.settings-search-hidden))
  ~ .b-settings-item {
  border-top: 1px solid var(--bew-border-color);
}
</style>
