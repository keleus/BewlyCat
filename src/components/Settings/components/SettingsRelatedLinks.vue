<script setup lang="ts">
import Button from '~/components/Button.vue'
import { useBewlyApp } from '~/composables/useAppProvider'

import type { CurrentPageTarget, RelatedSetting } from '../CurrentPage/types'
import { settingsMenus } from '../settingsMenus'

const props = defineProps<{ items?: RelatedSetting[] }>()
const { openSettings } = useBewlyApp()

function isTargetAvailable(target: CurrentPageTarget): boolean {
  const menu = settingsMenus.find((item) => item.value === target.menu)
  if (!menu || (menu.available && !menu.available())) return false
  if (!target.secondaryPage) return true
  const page = menu.pages?.find((item) => item.value === target.secondaryPage)
  return Boolean(page && (!page.available || page.available()))
}

const visibleItems = computed(() => {
  if (!props.items?.length) return []
  const seen = new Set<string>()
  return props.items.filter((item) => {
    if (!isTargetAvailable(item.target)) return false
    const key = `${item.titleKey}|${item.target.menu}|${item.target.secondaryPage ?? ''}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
})
</script>

<template>
  <nav
    v-if="visibleItems.length"
    class="settings-related"
    :aria-label="$t('settings.current_page_related')"
  >
    <h3>{{ $t('settings.current_page_related') }}</h3>
    <div class="settings-related__links">
      <Button
        v-for="item in visibleItems"
        :key="`${item.titleKey}-${item.target.menu}-${item.target.secondaryPage ?? ''}`"
        type="secondary"
        class="settings-related__link"
        :title="item.descKey ? $t(item.descKey) : undefined"
        @click="openSettings(item.target)"
      >
        <span>{{ $t(item.titleKey) }}</span>
        <template #right>
          <i class="bew-control-icon i-tabler-chevron-right" aria-hidden="true" />
        </template>
      </Button>
    </div>
  </nav>
</template>

<style scoped lang="scss">
.settings-related {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--bew-space-2) var(--bew-space-4);

  &:not(:first-child) {
    border-top: 1px solid var(--bew-border-color);
    padding-top: var(--bew-space-4);
  }

  h3 {
    color: var(--bew-text-2);
    font-size: var(--bew-font-size-control);
    font-weight: var(--bew-font-weight-medium);
    line-height: var(--bew-line-height-control);
  }
}

.settings-related__links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-2);
  min-width: 0;
}

.settings-related__links .settings-related__link {
  --b-button-font-weight: var(--bew-font-weight-medium);
  min-height: var(--bew-control-height);
  height: auto;
  max-width: 100%;
  padding-block: var(--bew-space-2);
  overflow-wrap: anywhere;
}
</style>
