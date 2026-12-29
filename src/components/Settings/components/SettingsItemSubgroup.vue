<script setup lang="ts">
import { useSettingsSearchNode } from '../composables/useSettingsSearchFilter'

const props = defineProps<{
  title: string
  desc?: string
}>()

const { visible, selfMatch } = useSettingsSearchNode(() => props.title)
</script>

<template>
  <section
    v-show="visible"
    class="settings-item-subgroup"
    :class="{ 'settings-search-match': selfMatch, 'settings-search-hidden': !visible }"
    :data-settings-title="title"
  >
    <header class="subgroup-heading">
      <div class="subgroup-heading-main">
        <div class="subgroup-title">
          {{ title }}
        </div>
        <div v-if="desc" class="subgroup-desc">
          {{ desc }}
        </div>
      </div>
      <div v-if="$slots.action" class="subgroup-heading-action">
        <slot name="action" />
      </div>
    </header>

    <div class="subgroup-content">
      <slot />
    </div>
  </section>
</template>

<style lang="scss" scoped>
.settings-item-subgroup {
  display: block;
  width: 100%;
  min-width: 0;
  padding: var(--bew-space-3) 0;
}

:where(:not(.settings-search-hidden)) ~ .settings-item-subgroup {
  border-top: 1px solid var(--bew-border-color);
}

.subgroup-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-4);
  width: 100%;
  min-width: 0;
  padding: var(--bew-space-0-5) 0 var(--bew-space-2);
}

.subgroup-heading-main {
  flex: 1;
  min-width: 0;
}

.subgroup-heading-action {
  flex-shrink: 0;
}

.subgroup-title {
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-title);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-title);
}

.subgroup-desc {
  margin-top: var(--bew-space-1);
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
}

.subgroup-content {
  margin-top: var(--bew-space-1);
}
</style>
