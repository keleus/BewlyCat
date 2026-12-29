<script lang="ts" setup>
import { computed, inject, ref } from 'vue'

import {
  settingsSearchFilterKey,
  useSettingsSearchNode,
} from '../composables/useSettingsSearchFilter'

const props = defineProps<{
  /** 折叠栏显示标题。 */
  title: string
  /** 折叠区自身作为独立可搜索设置项时可覆盖搜索标题；未传时默认按 title 参与搜索。 */
  searchTitle?: string
  icon?: string
}>()

const expanded = ref(false)
const searchFilter = inject(settingsSearchFilterKey, null)
const isSearchActive = computed(() => Boolean(searchFilter?.active.value))
const { visible, selfMatch } = useSettingsSearchNode(() => props.searchTitle ?? props.title)

// 非搜索态默认折叠不挂载；搜索态挂载子项以参与匹配，未命中时整块由 visible 自动隐藏。
const showBody = computed(() => expanded.value || selfMatch.value || isSearchActive.value)
</script>

<template>
  <div
    v-show="visible"
    class="settings-collapsible"
    :class="{ 'settings-search-match': selfMatch, 'settings-search-hidden': !visible }"
    :data-settings-title="searchTitle ?? title"
  >
    <button
      type="button"
      class="settings-collapsible__trigger"
      :aria-expanded="showBody"
      @click="expanded = !expanded"
    >
      <span class="settings-collapsible__label">
        <i v-if="icon" class="bew-control-icon" :class="icon" aria-hidden="true" />
        <span>{{ title }}</span>
      </span>
      <i
        class="bew-control-icon"
        :class="showBody ? 'i-tabler-chevron-up' : 'i-tabler-chevron-down'"
        aria-hidden="true"
      />
    </button>

    <div v-if="showBody" class="settings-collapsible__body">
      <slot />
    </div>
  </div>
</template>

<style lang="scss" scoped>
:where(:not(.settings-search-hidden)) ~ .settings-collapsible {
  border-top: 1px solid var(--bew-border-color);
}

.settings-collapsible__trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  min-height: 44px;
  padding: var(--bew-space-3) 0;
  border: 0;
  background: transparent;
  color: var(--bew-text-2);
  font: inherit;
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-control);
  cursor: pointer;
  transition: color var(--bew-duration-fast) var(--bew-ease-standard);

  &:hover {
    color: var(--bew-text-1);
  }

  &[aria-expanded='true'] {
    color: var(--bew-theme-color);
  }
}

.settings-collapsible__label {
  display: inline-flex;
  align-items: center;
  gap: var(--bew-space-2);
}

.settings-collapsible__body {
  border-top: 1px solid color-mix(in oklab, var(--bew-border-color), transparent 35%);
}
</style>
