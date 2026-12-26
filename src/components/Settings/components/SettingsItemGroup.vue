<script setup lang="ts">
import { useSettingsSearchNode } from '../composables/useSettingsSearchFilter'

const props = defineProps<{
  title?: string
  desc?: string
  warningDesc?: boolean
  icon?: string
}>()

const { visible, selfMatch } = useSettingsSearchNode(() => props.title)
</script>

<template>
  <div
    v-show="visible"
    class="b-settings-item-group"
    :class="{ 'settings-search-match': selfMatch }"
    :data-settings-title="title"
  >
    <template v-if="title || desc || $slots.action">
      <div class="group-heading">
        <div class="group-heading-main">
          <p v-if="title" class="group-title" text="$bew-text-1">
            <i v-if="icon" :class="icon" aria-hidden="true" />
            {{ title }}
          </p>
          <p v-if="desc" class="group-desc" :class="{ 'bew-warning-text': warningDesc }">
            {{ desc }}
          </p>
        </div>
        <div v-if="$slots.action" class="group-heading-action">
          <slot name="action" />
        </div>
      </div>
    </template>

    <main
      style="box-shadow: var(--bew-shadow-edge-glow-1), var(--bew-shadow-1)"
      mt-2
      px-4
      mx--4
      rounded="$bew-radius"
      bg="$bew-fill-alt"
      shadow="$bew-shadow-edge-glow-1"
    >
      <slot />
    </main>
  </div>
</template>

<style lang="scss" scoped>
// 主操作保留主题色，叠在设置面板上时用同一套半透明底色和边缘。
.b-settings-item-group :deep(.b-button--type-primary) {
  --b-button-color: var(--bew-control-action-accent);
  --b-button-color-hover: var(--bew-control-action-accent-hover);
  --b-button-text-color: var(--bew-text-1);
  --b-button-shadow: var(--bew-control-action-edge);
}

.b-settings-item-group :deep(.b-button--type-secondary) {
  --b-button-color: var(--bew-elevated);
  --b-button-color-hover: var(--bew-control-action-hover);
  --b-button-shadow: var(--bew-control-action-edge);
}

.b-settings-item-group + .b-settings-item-group {
  --uno: 'mt-6';
}

// Sortable 逐帧用 transform 跟随指针，预览不能继承设置项的悬浮位移动画。
.b-settings-item-group :deep(.sortable-fallback) {
  transition: none;
}

.b-settings-item-group :deep(.sortable-ghost) {
  opacity: 0.35;
}

.group-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-4);
  width: 100%;
  min-width: 0;
}

.group-heading-main {
  flex: 1;
  min-width: 0;
}

.group-heading-action {
  flex-shrink: 0;
}

.group-title {
  display: flex;
  align-items: center;
  gap: var(--bew-space-2);
  font-size: var(--bew-font-size-title);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-title);
}

.group-title + .group-desc {
  margin-top: var(--bew-space-1);
}

.group-desc {
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
}

.group-title > i {
  flex-shrink: 0;
  width: var(--bew-icon-size-md);
  height: var(--bew-icon-size-md);
  color: var(--bew-theme-color);
  font-size: var(--bew-icon-size-md);
}

.group-desc:not(.bew-warning-text) {
  color: var(--bew-text-2);
}
</style>
