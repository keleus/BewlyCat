<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Button from '~/components/Button.vue'
import LiquidSegmentIndicator from '~/components/LiquidSegmentIndicator.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { settings } from '~/logic'
import { useMainStore } from '~/stores/mainStore'

import SettingsItemGroup from './components/SettingsItemGroup.vue'
import SettingsRelatedLinks from './components/SettingsRelatedLinks.vue'
import SettingsSectionHeading from './components/SettingsSectionHeading.vue'
import SettingsSwitch from './components/SettingsSwitch.vue'
import type { CurrentPageBlock, CurrentPageGroup } from './CurrentPage'
import {
  currentPageComponents,
  currentPageInlineControls,
  detectCurrentPage,
  getCurrentPageLabelKeys,
  resolveCurrentPageView,
} from './CurrentPage'
import CurrentPageBewlyPagesControl from './CurrentPage/CurrentPageBewlyPagesControl.vue'
import CurrentPageDockItemControls from './CurrentPage/CurrentPageDockItemControls.vue'
import CurrentPageTopBarItemControls from './CurrentPage/CurrentPageTopBarItemControls.vue'
import SearchResultControls from './PluginComponentsAndPages/SearchPage/SearchResultControls.vue'

const props = defineProps<{ pageUrl: string }>()

const { t } = useI18n()
const {
  activatedPage,
  homeActivatedPage,
  isCurrentPageUsingOriginalBiliPage,
  isCurrentPageTopBarView,
  openSettings,
} = useBewlyApp()
const mainStore = useMainStore()
const focusSettingsSearch = inject<(() => void) | undefined>('focusSettingsSearch', undefined)

const pageContext = computed(() =>
  detectCurrentPage({
    pageUrl: props.pageUrl,
    activatedPage: activatedPage.value,
    homeActivatedPage: homeActivatedPage.value,
    usingOriginalPage: isCurrentPageUsingOriginalBiliPage.value,
    isTopBarView: isCurrentPageTopBarView.value,
    useOriginalBilibiliHomepage: settings.value.useOriginalBilibiliHomepage,
    hasBewlyPage: (page) => Boolean(mainStore.getDockItemByPage(page)?.hasBewlyPage),
  }),
)

const pageIdentity = computed(() =>
  [
    pageContext.value.kind,
    pageContext.value.bewly ? 'bewly' : 'original',
    pageContext.value.topBarPage ? 'topbar' : 'default',
    pageContext.value.homeSubPage ?? '',
    pageContext.value.playback ?? '',
  ].join(':'),
)

const currentPageTitle = computed(() =>
  getCurrentPageLabelKeys(
    pageContext.value,
    (subPage) => mainStore.homeTabs.find((tab) => tab.page === subPage)?.i18nKey,
  )
    .map((key) => t(key))
    .join(' · '),
)

const view = computed(() =>
  resolveCurrentPageView(pageContext.value, {
    getDockItemTitleKey: (page) => mainStore.getDockItemByPage(page)?.i18nKey,
  }),
)

const selectedTabId = ref<string>()
const tabIndicatorRef = ref<InstanceType<typeof LiquidSegmentIndicator> | null>(null)

const activeTab = computed(() => {
  if (!view.value.tabs.length) return undefined
  return view.value.tabs.find((item) => item.id === selectedTabId.value) ?? view.value.tabs[0]
})

watch(pageIdentity, () => {
  selectedTabId.value = view.value.tabs[0]?.id
})

watch(
  () => view.value.tabs.map((item) => item.id).join(','),
  () => {
    if (view.value.tabs.length && !view.value.tabs.some((item) => item.id === selectedTabId.value))
      selectedTabId.value = view.value.tabs[0]?.id
    nextTick(() => tabIndicatorRef.value?.updateIndicator(true))
  },
)

const displayedBlocks = computed<CurrentPageBlock[]>(() => [
  ...(activeTab.value?.blocks ?? []),
  ...view.value.blocks,
])

const hasBlocks = computed(() => displayedBlocks.value.length > 0)
const hasContent = computed(() => hasBlocks.value || view.value.related.length > 0)

function selectTab(id: string) {
  selectedTabId.value = id
}

function getGroupTitle(currentGroup: CurrentPageGroup): string {
  const title = t(currentGroup.titleKey)
  return currentGroup.titlePrefixKey ? [t(currentGroup.titlePrefixKey), title].join(' · ') : title
}

function openGeneralModules() {
  openSettings({
    menu: 'General',
    targetTitleKey: 'settings.group_modules_interface',
  })
}
</script>

<template>
  <div class="current-page-settings">
    <SettingsSectionHeading
      :title="currentPageTitle"
      :desc="hasContent ? $t('settings.current_page_desc') : undefined"
      :icon="hasContent ? 'i-mingcute:aiming-2-fill' : 'i-mingcute:aiming-2-line'"
    />

    <div v-if="!hasBlocks" class="current-page-empty">
      <div class="current-page-empty__icon i-mingcute:aiming-2-line" aria-hidden="true" />
      <p class="current-page-empty__title">{{ $t('settings.current_page_empty_title') }}</p>
      <p class="current-page-empty__desc">{{ $t('settings.current_page_empty') }}</p>
      <div class="current-page-empty__actions">
        <Button v-if="focusSettingsSearch" type="primary" size="small" @click="focusSettingsSearch">
          <template #left
            ><i class="bew-control-icon i-tabler-search" aria-hidden="true"
          /></template>
          {{ $t('settings.current_page_empty_search') }}
        </Button>
        <Button type="secondary" size="small" @click="openGeneralModules">
          <template #left><i i-mingcute:settings-3-line /></template>
          {{ $t('settings.current_page_empty_modules') }}
        </Button>
      </div>
    </div>

    <template v-else>
      <div v-if="view.tabs.length > 1" class="current-page-tabs-scroll">
        <div
          class="bew-segment-control bew-segment-control--surface current-page-tabs"
          :class="{
            'bew-segment-control--static': !settings.enableLiquidSegmentIndicator,
            'bew-segment-control--solid': !settings.enableFrostedGlass,
          }"
          role="tablist"
          :aria-label="$t('settings.category_navigation')"
        >
          <LiquidSegmentIndicator
            v-if="settings.enableLiquidSegmentIndicator"
            ref="tabIndicatorRef"
            :active-key="activeTab?.id"
          />
          <button
            v-for="tab in view.tabs"
            :key="tab.id"
            type="button"
            class="bew-segment-control__item"
            data-segment-item
            :data-active="tab.id === activeTab?.id"
            role="tab"
            :aria-selected="tab.id === activeTab?.id"
            @click="selectTab(tab.id)"
          >
            <span
              class="bew-segment-control__icon"
              :class="tab.id === activeTab?.id ? tab.iconActivated : tab.icon"
              aria-hidden="true"
            />
            <span>{{ $t(tab.titleKey) }}</span>
          </button>
        </div>
      </div>

      <div class="current-page-blocks">
        <div
          v-for="block in displayedBlocks"
          :key="block.type === 'component' ? block.id : block.group.id"
          class="current-page-block"
        >
          <Component
            :is="currentPageComponents[block.component]"
            v-if="block.type === 'component'"
            v-bind="block.props"
          />

          <SettingsItemGroup
            v-else
            :title="getGroupTitle(block.group)"
            :desc="block.group.descKey ? $t(block.group.descKey) : undefined"
          >
            <template v-if="block.group.target" #action>
              <Button
                size="small"
                type="secondary"
                :aria-label="
                  [getGroupTitle(block.group), $t('settings.current_page_more')].join(' · ')
                "
                @click="openSettings(block.group.target)"
              >
                {{ $t('settings.current_page_more') }}
                <template #right
                  ><i class="bew-control-icon i-tabler-chevron-right" aria-hidden="true"
                /></template>
              </Button>
            </template>

            <template
              v-for="(item, index) in block.group.items"
              :key="`${block.group.id}-${index}`"
            >
              <SearchResultControls v-if="item.type === 'search-results'" />
              <CurrentPageDockItemControls
                v-else-if="item.type === 'dock-item'"
                :page="item.page"
              />
              <CurrentPageTopBarItemControls
                v-else-if="item.type === 'topbar-page'"
                :page="item.page"
              />
              <CurrentPageBewlyPagesControl v-else-if="item.type === 'bewly-pages-toggle'" />
              <Component
                :is="currentPageInlineControls[item.control]"
                v-else-if="item.type === 'inline-control'"
              />

              <SettingsSwitch
                v-else
                :title="$t(item.titleKey)"
                :desc="item.descKey ? $t(item.descKey) : undefined"
                v-model="settings[item.key]"
              />
            </template>
          </SettingsItemGroup>
        </div>
      </div>
    </template>

    <SettingsRelatedLinks :items="view.related" class="mt-$bew-space-6" />
  </div>
</template>

<style lang="scss" scoped>
.current-page-settings {
  min-width: 0;
}

.current-page-tabs-scroll {
  max-width: 100%;
  margin-bottom: var(--bew-space-6);
  overflow-x: auto;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.current-page-tabs {
  flex-shrink: 0;
}

.current-page-blocks {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-6);
  min-width: 0;
}

.current-page-block {
  min-width: 0;
}

.current-page-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--bew-space-2);
  padding: var(--bew-space-10) var(--bew-space-6);
  background: var(--bew-fill-alt);
  border-radius: var(--bew-radius);
  box-shadow: var(--bew-shadow-edge-glow-1), var(--bew-shadow-1);
  color: var(--bew-text-2);
  text-align: center;
}

.current-page-empty__icon {
  color: var(--bew-text-3);
  font-size: var(--bew-icon-size-xl);
}

.current-page-empty__title {
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-title);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-title);
}

.current-page-empty__desc {
  max-width: 460px;
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-body);
  line-height: var(--bew-line-height-body);
}

.current-page-empty__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--bew-space-3);
  margin-top: var(--bew-space-2);
}
</style>
