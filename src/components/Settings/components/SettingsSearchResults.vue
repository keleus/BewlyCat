<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import type {
  SearchResultMenuShortcut,
  SearchResultSection,
} from '../composables/useSettingsSearchResults'
import type { MenuType } from '../types'
import SettingsSectionHeading from './SettingsSectionHeading.vue'

const props = defineProps<{
  sections: SearchResultSection[]
  menuShortcuts: SearchResultMenuShortcut[]
  summary: string
}>()

const emit = defineEmits<{
  navigate: [target: { menu: MenuType; secondaryPage?: string }]
}>()

const { t } = useI18n()

const hasResults = computed(() => props.menuShortcuts.length > 0 || props.sections.length > 0)

const effectiveSummary = computed(() => {
  if (props.sections.length > 0) return props.summary
  if (props.menuShortcuts.length > 0)
    return t('settings.search.pages_count', { count: props.menuShortcuts.length })
  return props.summary
})
</script>

<template>
  <SettingsSectionHeading
    :title="$t('settings.search.results_title')"
    :desc="hasResults ? effectiveSummary : undefined"
    icon="i-mingcute:search-2-fill"
  />
  <div v-if="hasResults" class="settings-search-results">
    <section
      v-if="menuShortcuts.length"
      class="settings-search-shortcuts"
      :aria-label="$t('settings.search.quick_jump')"
    >
      <h3 class="settings-search-shortcuts__heading">
        {{ $t('settings.search.quick_jump') }}
      </h3>
      <div class="settings-search-shortcuts__list">
        <button
          v-for="item in menuShortcuts"
          :key="item.key"
          type="button"
          class="settings-search-shortcut"
          @click="emit('navigate', { menu: item.menu, secondaryPage: item.page?.value })"
        >
          <span class="settings-search-shortcut__icon" aria-hidden="true">
            <i :class="item.icon" />
          </span>
          <span class="settings-search-shortcut__content">
            <span class="settings-search-shortcut__title">
              {{ $t(item.page ? item.page.titleKey : item.menuTitleKey) }}
            </span>
            <span v-if="item.page" class="settings-search-shortcut__path">
              <span>{{ $t(item.menuTitleKey) }}</span>
              <i class="i-tabler-chevron-right" aria-hidden="true" />
              <span>{{ $t(item.page.titleKey) }}</span>
            </span>
          </span>
          <i class="settings-search-shortcut__arrow i-tabler-chevron-right" aria-hidden="true" />
        </button>
      </div>
    </section>

    <section v-for="section in sections" :key="section.key" class="settings-search-result-section">
      <header class="settings-search-result-source">
        <button
          type="button"
          class="settings-search-result-source__button"
          :title="$t('settings.search.go_to_page')"
          @click="emit('navigate', { menu: section.menu, secondaryPage: section.page?.value })"
        >
          <span class="settings-search-result-source__menu">{{ $t(section.menuTitleKey) }}</span>
          <template v-if="section.page">
            <i class="bew-control-icon i-tabler-chevron-right" aria-hidden="true" />
            <strong class="settings-search-result-source__page">{{
              $t(section.page.titleKey)
            }}</strong>
          </template>
          <i
            class="settings-search-result-source__go bew-control-icon i-tabler-arrow-right"
            aria-hidden="true"
          />
        </button>
      </header>
      <Component :is="section.component" />
    </section>
  </div>
  <div v-else class="settings-search-empty">
    <div class="settings-search-empty__icon" i-tabler-search />
    <p class="settings-search-empty__title">
      {{ $t('settings.search.no_results') }}
    </p>
  </div>
  <span
    id="settings-search-status"
    class="settings-search-status"
    role="status"
    aria-live="polite"
    >{{ effectiveSummary }}</span
  >
</template>

<style lang="scss" scoped>
.settings-search-status {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  white-space: nowrap;
  border: 0;
  clip: rect(0 0 0 0);
}

.settings-search-results {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-6);
}

.settings-search-shortcuts {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-2);
  min-width: 0;
}

.settings-search-shortcuts__heading {
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-control);
}

.settings-search-shortcuts__list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: var(--bew-space-2);
}

.settings-search-shortcut {
  display: flex;
  align-items: center;
  gap: var(--bew-space-3);
  min-width: 0;
  padding: var(--bew-space-3);
  color: var(--bew-text-1);
  background: var(--bew-fill-alt);
  border: 1px solid var(--bew-border-color);
  border-radius: var(--bew-radius);
  box-shadow: var(--bew-shadow-edge-glow-1), var(--bew-shadow-1);
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard),
    color var(--bew-duration-fast) var(--bew-ease-standard);

  &:hover {
    border-color: var(--bew-theme-color-40);
    background: color-mix(in oklab, var(--bew-theme-color-10), var(--bew-fill-alt) 55%);

    .settings-search-shortcut__title,
    .settings-search-shortcut__arrow {
      color: var(--bew-theme-color);
    }

    .settings-search-shortcut__arrow {
      transform: translateX(2px);
    }
  }

  &:focus-visible {
    outline: 2px solid var(--bew-theme-color);
    outline-offset: 2px;
  }
}

.settings-search-shortcut__icon {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 34px;
  height: 34px;
  color: var(--bew-theme-color);
  background: var(--bew-theme-color-10);
  border-radius: var(--bew-interactive-radius);

  > i {
    width: var(--bew-icon-size-md);
    height: var(--bew-icon-size-md);
    font-size: var(--bew-icon-size-md);
  }
}

.settings-search-shortcut__content {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1 1 auto;
  min-width: 0;
}

.settings-search-shortcut__title {
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-body);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-body);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color var(--bew-duration-fast) var(--bew-ease-standard);
}

.settings-search-shortcut__path {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);

  > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  > i {
    width: 12px;
    height: 12px;
    flex: 0 0 auto;
  }
}

.settings-search-shortcut__arrow {
  width: 16px;
  height: 16px;
  flex: 0 0 auto;
  color: var(--bew-text-3);
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    transform var(--bew-duration-fast) var(--bew-ease-standard);
}

// 结果页已经按来源页分组，隐藏各页面组件自带的标题，避免重复。
.settings-search-results :deep(.settings-section-heading) {
  display: none;
}

.settings-search-result-section {
  min-width: 0;
}

// 条件设置可能全部隐藏；没有任何可见命中项的分组不显示来源标题。
.settings-search-result-section:not(:has(.settings-search-match)) {
  display: none;
}

.settings-search-result-section + .settings-search-result-section,
.settings-search-shortcuts + .settings-search-result-section {
  padding-top: var(--bew-space-6);
  border-top: 1px solid var(--bew-border-color);
}

.settings-search-result-source {
  display: flex;
  align-items: center;
  margin-bottom: var(--bew-space-3);
}

.settings-search-result-source__button {
  display: inline-flex;
  gap: var(--bew-space-1);
  align-items: center;
  max-width: 100%;
  margin-inline-start: calc(-1 * var(--bew-space-2));
  padding: var(--bew-space-1) var(--bew-space-2);
  color: var(--bew-text-2);
  background: transparent;
  border: 0;
  border-radius: var(--bew-interactive-radius);
  font: inherit;
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-control);
  cursor: pointer;
  transition:
    background-color var(--bew-duration-fast) var(--bew-ease-standard),
    color var(--bew-duration-fast) var(--bew-ease-standard);

  > i {
    width: 14px;
    height: 14px;
    flex: 0 0 auto;
  }

  &:hover {
    background: var(--bew-theme-color-10);
    color: var(--bew-theme-color);

    .settings-search-result-source__menu,
    .settings-search-result-source__page,
    .settings-search-result-source__go {
      color: var(--bew-theme-color);
    }

    .settings-search-result-source__go {
      opacity: 1;
      transform: translateX(2px);
    }
  }

  &:focus-visible {
    outline: 2px solid var(--bew-theme-color);
    outline-offset: 2px;
  }
}

.settings-search-result-source__menu {
  color: var(--bew-text-2);
  transition: color var(--bew-duration-fast) var(--bew-ease-standard);
}

.settings-search-result-source__page {
  color: var(--bew-text-1);
  font-weight: var(--bew-font-weight-semibold);
  transition: color var(--bew-duration-fast) var(--bew-ease-standard);
}

.settings-search-result-source__go {
  margin-inline-start: var(--bew-space-0-5);
  color: var(--bew-text-3);
  opacity: 0.7;
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    opacity var(--bew-duration-fast) var(--bew-ease-standard),
    transform var(--bew-duration-fast) var(--bew-ease-standard);
}

.settings-search-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--bew-space-2);
  padding: var(--bew-space-12) var(--bew-space-4);
  color: var(--bew-text-2);
  text-align: center;
}

.settings-search-empty__icon {
  color: var(--bew-text-3);
  font-size: var(--bew-icon-size-xl);
}

.settings-search-empty__title {
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-heading);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-heading);
}

:deep(.settings-search-target) {
  position: relative;
  z-index: 2;
  isolation: isolate;
  border-radius: var(--bew-panel-radius);
}

:deep(.settings-search-target > *) {
  position: relative;
  z-index: 1;
}

:deep(.settings-search-target::before) {
  position: absolute;
  inset: 0 -12px;
  z-index: 0;
  background: var(--bew-theme-color);
  border-radius: var(--bew-panel-radius);
  content: '';
  opacity: 0;
  pointer-events: none;
  animation: settings-search-target-flash 2.4s ease-in-out;
}

:deep(.settings-search-target::after) {
  position: absolute;
  top: -13px;
  right: 12px;
  z-index: 3;
  padding: var(--bew-space-1) var(--bew-space-2);
  color: white;
  background: var(--bew-theme-color);
  border-radius: var(--bew-badge-radius);
  box-shadow: var(--bew-shadow-2);
  content: attr(data-settings-search-highlight);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-control);
  pointer-events: none;
  white-space: nowrap;
  animation: settings-search-target-label 2.4s ease-out;
}

@keyframes settings-search-target-flash {
  0%,
  100% {
    opacity: 0;
  }

  18%,
  48%,
  78% {
    opacity: 0.18;
  }

  33%,
  63% {
    opacity: 0;
  }
}

@keyframes settings-search-target-label {
  0% {
    opacity: 0;
    transform: translateY(5px);
  }

  14%,
  72% {
    opacity: 1;
    transform: translateY(0);
  }

  100% {
    opacity: 0;
    transform: translateY(-5px);
  }
}
</style>
