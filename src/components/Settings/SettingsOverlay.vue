<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { useI18n } from 'vue-i18n'

import type { SettingsOverlayTarget } from '~/contentScripts/features/settingsOverlay'
import { settings } from '~/logic'
import { openSettingsPage } from '~/utils/settingsPage'
import { createTransformer } from '~/utils/transformer'

import SettingsCategoryLayout from './components/SettingsCategoryLayout.vue'
import SettingsRelatedLinks from './components/SettingsRelatedLinks.vue'
import SettingsSearchResults from './components/SettingsSearchResults.vue'
import {
  createPinnedChannelHistory,
  pinnedChannelHistoryKey,
} from './composables/usePinnedChannelHistory'
import { useSettingsNavigation } from './composables/useSettingsNavigation'
import { useSettingsSearch } from './composables/useSettingsSearch'
import { provideSettingsSearchFilter } from './composables/useSettingsSearchFilter'
import { useSettingsSearchNavigation } from './composables/useSettingsSearchNavigation'
import { useSettingsSearchResults } from './composables/useSettingsSearchResults'
import { settingsMenus } from './settingsMenus'
import type { MenuType } from './types'

const CurrentPageSettings = defineAsyncComponent(() => import('./CurrentPageSettings.vue'))

const props = defineProps<{
  pageUrl: string
  pendingNavigation?: SettingsOverlayTarget
}>()

const emit = defineEmits<{
  close: []
  'update:pendingNavigation': [value: SettingsOverlayTarget | undefined]
}>()

const pinnedChannelHistory = createPinnedChannelHistory(
  computed({
    get: () => settings.value.topBarPinnedChannels,
    set: (keys) => (settings.value.topBarPinnedChannels = keys),
  }),
)
provide(pinnedChannelHistoryKey, pinnedChannelHistory)

// Settings is cached by KeepAlive; closing it does not dispose its scope.
const overlayActive = ref(true)
onActivated(() => {
  overlayActive.value = true
  pinnedChannelHistory.reset()
  nextTick(() => {
    settingsWindowTransformer.applyPosition()
  })
})

const { t } = useI18n()

const navigation = useSettingsNavigation()
const {
  activatedMenuItem,
  activeMenu,
  activeSecondaryPage,
  settingsMenuItems,
  visibleMenus,
  activateSettingsTarget,
  setActiveSecondaryPage,
} = navigation
const activeMenuDef = activeMenu
const visibleSecondaryPages = computed(() => activeMenu.value.pages ?? [])
// 本页相关仅属于浮层，不写入独立设置页共用的菜单和搜索目录。
const currentPageMenu = {
  value: 'current-page',
  titleKey: 'settings.menu_current_page',
  icon: 'i-mingcute:aiming-2-line',
  iconActivated: 'i-mingcute:aiming-2-fill',
  sectionStart: false,
} as const
const overlayMenus = computed(() => [
  currentPageMenu,
  ...settingsMenuItems.value.map((item, index) =>
    index === 0 ? { ...item, sectionStart: true } : item,
  ),
])
const showCurrentPage = ref(true)
const selectedMenuId = computed(() =>
  showCurrentPage.value ? currentPageMenu.value : activeMenu.value.value,
)
const title = computed(() =>
  t(showCurrentPage.value ? currentPageMenu.titleKey : activeMenu.value.titleKey),
)

const search = useSettingsSearch({ visibleMenus })
const {
  getSearchEntrySecondaryPage,
  getSearchEntryTitle,
  isSearching,
  matchedSearchKeys,
  matchedSearchTitles,
  searchQuery,
  searchResults,
  searchResultsSummary,
} = search

provideSettingsSearchFilter(isSearching, matchedSearchTitles, matchedSearchKeys)
const { searchResultMenuShortcuts, searchResultSections } = useSettingsSearchResults({
  visibleMenus,
  isSearching,
  searchQuery,
  searchResults,
  getSearchEntrySecondaryPage,
})

const settingsWindow = ref<HTMLDivElement>()
const searchInputRef = ref<HTMLInputElement>()
const scrollViewportRef = ref<HTMLElement>()
const menuListRef = ref<HTMLElement>()
const settingsContentReady = ref(false)
let settingsContentFrame: number | undefined

const searchNavigation = useSettingsSearchNavigation({
  scrollViewportRef,
  searchQuery,
  getSearchEntryTitle,
  getSearchEntrySecondaryPage,
  activateSettingsTarget,
})

onDeactivated(() => {
  overlayActive.value = false
  pinnedChannelHistory.reset()
  searchNavigation.cancelSearchNavigation()
})

const breadcrumbDetail = ref<string>()
provide('setSettingsBreadcrumb', (detail?: string) => {
  breadcrumbDetail.value = detail
})

const settingsWindowTransformer = createTransformer(settingsWindow, {
  x: '50%',
  y: '50%',
  notrigger: true,
  centerTarget: {
    x: true,
    y: true,
  },
})

onMounted(() => {
  nextTick(() => {
    settingsWindowTransformer.applyPosition()
  })
  // 先让设置外壳完成首帧绘制，再挂载异步设置页，避免点击反馈被重组件初始化阻塞。
  settingsContentFrame = requestAnimationFrame(() => {
    settingsContentFrame = requestAnimationFrame(() => {
      settingsContentFrame = undefined
      settingsContentReady.value = true
    })
  })
})

function focusSettingsSearch() {
  searchInputRef.value?.focus({ preventScroll: true })
}
provide('focusSettingsSearch', focusSettingsSearch)

useEventListener(window, 'resize', () => {
  settingsWindowTransformer.applyPosition()
})

provide('scrollSettingsContentToTop', () => {
  searchNavigation.cancelSearchNavigation()
  scrollViewportRef.value?.scrollTo({ top: 0 })
})

watch(selectedMenuId, () => {
  breadcrumbDetail.value = undefined
  scrollViewportRef.value?.scrollTo({ top: 0 })
})

watch(isSearching, () => {
  scrollViewportRef.value?.scrollTo({ top: 0 })
})

watch(
  () => props.pendingNavigation,
  (request) => {
    if (!request) return
    emit('update:pendingNavigation', undefined)
    if (request === 'current-page') {
      changeMenuItem(request)
      nextTick(() => {
        menuListRef.value?.scrollTo({ top: 0 })
        scrollViewportRef.value?.scrollTo({ top: 0 })
      })
      return
    }

    showCurrentPage.value = false

    // 二级页定位键直接取自 settingsMenus 的 storageKey，避免另建菜单映射表。
    const secondaryStorageKey = settingsMenus.find(
      (menu) => menu.value === request.menu,
    )?.storageKey
    searchNavigation.navigateToSearchResult({
      menu: request.menu as MenuType,
      targetTitleKey: request.targetTitleKey,
      storageValues:
        request.secondaryPage && secondaryStorageKey
          ? [{ key: secondaryStorageKey, value: request.secondaryPage }]
          : undefined,
    })
  },
  { immediate: true },
)

function handleClose() {
  emit('close')
}

function openSettingsPageInNewTab() {
  openSettingsPage(
    showCurrentPage.value
      ? undefined
      : {
          menu: activeMenu.value.value,
          secondaryPage: activeSecondaryPage.value?.value,
        },
  )
  handleClose()
}

function handleSecondaryPageChange(page: string) {
  setActiveSecondaryPage(activatedMenuItem.value, page)
}

// KeepAlive 关闭后组件仍保持挂载，仅在浮层激活时响应 ESC。
useEventListener(window, 'keydown', (e: KeyboardEvent) => {
  if (
    !overlayActive.value ||
    e.key !== 'Escape' ||
    e.defaultPrevented ||
    e.isComposing ||
    e.keyCode === 229 ||
    e.repeat
  )
    return
  // 子弹窗可 Teleport 到设置窗口以外，窗口监听的注册次序也不保证由内到外。
  const root = settingsWindow.value?.getRootNode()
  if (root instanceof ShadowRoot && root.querySelector('.dialog, .bew-confirm-dialog')) return
  e.preventDefault()
  if (searchQuery.value) {
    searchQuery.value = ''
    return
  }
  handleClose()
})

function changeMenuItem(menuItem: MenuType | 'current-page') {
  searchNavigation.cancelSearchNavigation()
  searchQuery.value = ''
  showCurrentPage.value = menuItem === 'current-page'
  if (menuItem !== 'current-page') activatedMenuItem.value = menuItem
}

function navigateToMenuTarget(target: { menu: MenuType; secondaryPage?: string }) {
  searchNavigation.cancelSearchNavigation()
  searchQuery.value = ''
  showCurrentPage.value = false
  activateSettingsTarget({
    menu: target.menu,
    secondaryPage: target.secondaryPage,
  })
  nextTick(() => {
    scrollViewportRef.value?.scrollTo({ top: 0 })
  })
}

onBeforeUnmount(() => {
  if (settingsContentFrame !== undefined) cancelAnimationFrame(settingsContentFrame)
})
</script>

<template>
  <div
    class="settings-overlay fixed w-full h-full top-0 left-0"
    :class="{ 'settings-overlay--frosted': settings.enableFrostedGlass }"
    data-layout-edit-control
  >
    <div class="fixed w-full h-full top-0 left-0" @click="handleClose" />
    <div
      id="settings-window"
      ref="settingsWindow"
      pos="fixed top-1/2 left-1/2"
      w="90%"
      h="90%"
      max-w-1000px
      max-h-900px
      transform="~ translate-x--1/2 translate-y--1/2 gpu"
      flex="~ justify-between items-center"
    >
      <aside
        class="settings-primary-navigation group"
        shrink-0
        p="x-4"
        pos="absolute xl:left--84px left--44px"
        z-2
      >
        <ul
          ref="menuListRef"
          class="settings-primary-navigation__list"
          relative
          bg="$bew-content-alt group-hover:$bew-elevated dark:$bew-elevated dark-group-hover:$bew-elevated"
          antialiased
        >
          <!-- frosted glass background -->
          <!-- https://github.com/BewlyBewly/BewlyBewly/issues/1162 -->
          <div
            class="settings-primary-navigation__surface"
            z--1
            pointer-events-none
            rounded-inherit
          />

          <li
            v-for="menuItem in overlayMenus"
            :key="menuItem.value"
            :class="{ 'menu-section-start': menuItem.sectionStart }"
          >
            <button
              type="button"
              class="settings-primary-navigation__item"
              :aria-label="$t(menuItem.titleKey)"
              cursor-pointer
              :class="{ 'menu-item-activated': menuItem.value === selectedMenuId }"
              :aria-current="menuItem.value === selectedMenuId ? 'page' : undefined"
              @click="changeMenuItem(menuItem.value)"
            >
              <span
                class="settings-primary-navigation__icon"
                :class="menuItem.value === selectedMenuId ? menuItem.iconActivated : menuItem.icon"
                aria-hidden="true"
              />
              <span class="settings-primary-navigation__label" shrink-0>
                {{ $t(menuItem.titleKey) }}
              </span>
            </button>
          </li>
        </ul>
      </aside>

      <div
        class="settings-content"
        relative
        overflow-hidden
        flex-1
        min-w-0
        h-full
        rounded="$bew-modal-radius"
      >
        <header
          class="settings-header"
          flex
          justify-between
          items-center
          w-full
          h-92px
          pos="absolute top-0 left-0"
          p="x-11"
          box-border
          gap-4
          z-1
          rounded="t-$bew-modal-radius"
          style="
            text-shadow:
              0 0 10px var(--bew-elevated-solid),
              0 0 15px var(--bew-elevated-solid);
          "
        >
          <!-- Mask -->
          <div
            pos="absolute top-0 left-0"
            w-inherit
            h-inherit
            pointer-events-none
            :style="{
              maskImage: settings.enableFrostedGlass
                ? 'linear-gradient(to bottom, black 0%, black 60%, transparent 100%)'
                : 'none',
              WebkitMaskImage: settings.enableFrostedGlass
                ? 'linear-gradient(to bottom, black 0%, black 60%, transparent 100%)'
                : 'none',
              backgroundColor: settings.enableFrostedGlass
                ? 'transparent'
                : 'var(--bew-elevated-alt-solid)',
              backdropFilter: settings.enableFrostedGlass ? 'blur(3px) saturate(180%)' : 'none',
              WebkitBackdropFilter: settings.enableFrostedGlass
                ? 'blur(3px) saturate(180%)'
                : 'none',
            }"
            z--1
            rounded-inherit
          />
          <nav class="settings-breadcrumb" :aria-label="$t('settings.breadcrumb')">
            <span>{{ $t('settings.title') }}</span>
            <i class="bew-control-icon i-tabler-chevron-right" aria-hidden="true" />
            <strong>{{ isSearching ? $t('settings.search.results_title') : title }}</strong>
            <template v-if="!isSearching && !showCurrentPage && breadcrumbDetail">
              <i class="bew-control-icon i-tabler-chevron-right" aria-hidden="true" />
              <strong>{{ breadcrumbDetail }}</strong>
            </template>
          </nav>
          <div
            class="settings-search"
            :class="{ 'has-query': Boolean(searchQuery) }"
            :style="{
              backgroundColor: settings.enableFrostedGlass
                ? 'var(--bew-content)'
                : 'var(--bew-content-solid)',
            }"
            @click="focusSettingsSearch"
          >
            <i class="bew-control-icon i-tabler-search" aria-hidden="true" />
            <input
              ref="searchInputRef"
              v-model="searchQuery"
              type="search"
              :placeholder="$t('settings.search.placeholder')"
              :aria-label="$t('settings.search.placeholder')"
              :aria-describedby="isSearching ? 'settings-search-status' : undefined"
            />
          </div>
          <div class="settings-header-actions">
            <button
              type="button"
              class="bew-modal-icon-button settings-open-in-new-tab"
              :class="{ 'bew-modal-icon-button--no-glass': !settings.enableFrostedGlass }"
              :aria-label="$t('settings.open_in_new_tab')"
              :title="$t('settings.open_in_new_tab')"
              @click="openSettingsPageInNewTab"
            >
              <div class="bew-control-icon i-tabler-external-link" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="bew-modal-icon-button settings-close-button"
              :class="{ 'bew-modal-icon-button--no-glass': !settings.enableFrostedGlass }"
              :aria-label="$t('common.operation.close')"
              :title="$t('common.operation.close')"
              @click="handleClose"
            >
              <div class="bew-control-icon i-tabler-x" aria-hidden="true" />
            </button>
          </div>
        </header>
        <div
          ref="scrollViewportRef"
          :style="{
            maskImage: settings.enableFrostedGlass
              ? 'linear-gradient(to bottom, transparent 0%, black 92px 30%)'
              : 'linear-gradient(to bottom, transparent 0%, black 55px, black 100%)',
            WebkitMaskImage: settings.enableFrostedGlass
              ? 'linear-gradient(to bottom, transparent 0%, black 92px 30%)'
              : 'linear-gradient(to bottom, transparent 0%, black 55px, black 100%)',
            scrollbarGutter: 'stable',
            overflowAnchor: 'none',
            overscrollBehavior: 'contain',
            // 隔离内容控件的层叠上下文（如 .bew-segment-control__item 的 z-1），
            // 避免毛玻璃关闭时与同 z-index 的 .settings-header 落入同一上下文、
            // 因 DOM 顺序靠后而绘制到头部之上。
            isolation: 'isolate',
          }"
          h-inherit
          of-y-auto
          of-x-hidden
          style="padding-top: 92px"
        >
          <main w-full min-h="[calc(100%-92px)]" p="x-12 b-10">
            <!-- <div h-80px mt--8 /> -->

            <template v-if="isSearching">
              <SettingsSearchResults
                :sections="searchResultSections"
                :menu-shortcuts="searchResultMenuShortcuts"
                :summary="searchResultsSummary"
                @navigate="navigateToMenuTarget"
              />
            </template>
            <Transition v-else name="page-fade">
              <CurrentPageSettings
                v-if="settingsContentReady && showCurrentPage"
                :page-url="pageUrl"
              />
              <SettingsCategoryLayout
                v-else-if="settingsContentReady && activeMenuDef.pages?.length"
                :key="`layout-${activatedMenuItem}`"
                :pages="visibleSecondaryPages"
                :storage-key="activeMenuDef.storageKey!"
                :active-page="activeSecondaryPage?.value"
                @update:active-page="handleSecondaryPageChange"
              />
              <div
                v-else-if="settingsContentReady && activeMenuDef.component"
                :key="`page-${activatedMenuItem}`"
              >
                <Component :is="activeMenuDef.component" />
                <SettingsRelatedLinks :items="activeMenuDef.related?.()" class="mt-$bew-space-6" />
              </div>
            </Transition>
          </main>
        </div>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.menu-item-activated {
  color: var(--bew-theme-color);
  background: var(--bew-theme-color-20);
  font-weight: var(--bew-font-weight-semibold);
}

.settings-primary-navigation__icon {
  flex: none;
  width: var(--bew-icon-size-md);
  height: var(--bew-icon-size-md);
  margin-inline: calc((var(--settings-primary-nav-item-size) - var(--bew-icon-size-md)) / 2);
  font-size: var(--bew-icon-size-md);
}

// Animate from the capsule's real geometric radius instead of `radius-full`.
// Interpolating from 9999px stays visually clamped until the final frames and
// makes the corners appear to snap when the rail expands.
.settings-primary-navigation__list {
  --settings-primary-nav-inset: var(--bew-space-2);
  --settings-primary-nav-item-size: 40px;
  --settings-primary-nav-expanded-item-width: 190px;

  display: flex;
  box-sizing: border-box;
  width: calc(
    var(--settings-primary-nav-item-size) + var(--settings-primary-nav-inset) +
      var(--settings-primary-nav-inset)
  );
  overflow-x: hidden;
  max-height: calc(90vh - var(--bew-space-4));
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
  padding: var(--settings-primary-nav-inset);
  flex-direction: column;
  align-items: stretch;
  gap: var(--bew-space-2);
  border-radius: 28px; // 40px item + 8px padding on each side, divided by two.
  box-shadow: var(--bew-shadow-4);
  transition:
    width var(--bew-duration-moderate) var(--bew-ease-standard),
    border-radius var(--bew-duration-moderate) var(--bew-ease-standard),
    background-color var(--bew-duration-moderate) var(--bew-ease-standard),
    transform var(--bew-duration-moderate) var(--bew-ease-standard);

  > li {
    width: 100%;
    flex: 0 0 auto;
  }
}

.settings-primary-navigation__surface {
  position: absolute;
  inset: 0;
  box-sizing: border-box;
  border: 1px solid var(--bew-border-color);
  box-shadow: var(--bew-shadow-edge-glow-2);
  backdrop-filter: none;
}

.settings-content {
  background-color: var(--bew-elevated-alt);
  border: 1px solid var(--bew-border-color);
  box-shadow: var(--bew-shadow-4), var(--bew-shadow-edge-glow-2);
  backdrop-filter: none;
}

// 毛玻璃开启时，不得在含 backdrop-filter 的元素或其祖先上做 opacity < 1 过渡，
// 否则 Chromium 在过渡全程跳过模糊并在末帧/首帧突变闪现。
// 保持外壳不透明，改由毛玻璃壳层属性与内部前景内容分别过渡。
.settings-overlay--frosted {
  .settings-primary-navigation__surface {
    // 对齐 1.6.9：侧栏固定用 dialog 级 glass-2
    backdrop-filter: var(--bew-filter-glass-2);
  }

  .settings-content {
    // 毛玻璃使面板成为 fixed 拖拽预览的定位容器。SortableJS 只识别 transform，
    // 用不产生位移的变换让它按面板边界换算坐标，避免重复叠加窗口偏移。
    transform: translate(0);
    backdrop-filter: var(--bew-filter-glass-1);
  }

  &.modal-enter-from,
  &.modal-leave-to {
    opacity: 1;

    .settings-content {
      backdrop-filter: blur(0px) saturate(100%);
      background-color: transparent;
      border-color: transparent;
      box-shadow: none;
    }

    .settings-content > * {
      opacity: 0;
    }

    #settings-window .settings-primary-navigation__list {
      background-color: transparent;
      box-shadow: none;
    }

    .settings-primary-navigation__surface {
      backdrop-filter: blur(0px) saturate(100%);
      border-color: transparent;
      box-shadow: none;
    }

    .settings-primary-navigation__list > li {
      opacity: 0;
    }
  }

  &.modal-enter-active,
  &.modal-leave-active {
    .settings-content {
      transition:
        backdrop-filter var(--bew-duration-moderate, 300ms) var(--bew-ease-standard, ease),
        background-color var(--bew-duration-moderate, 300ms) var(--bew-ease-standard, ease),
        border-color var(--bew-duration-moderate, 300ms) var(--bew-ease-standard, ease),
        box-shadow var(--bew-duration-moderate, 300ms) var(--bew-ease-standard, ease);
    }

    .settings-content > * {
      transition: opacity var(--bew-duration-moderate, 300ms) var(--bew-ease-standard, ease);
    }

    .settings-primary-navigation__list {
      transition:
        width var(--bew-duration-moderate) var(--bew-ease-standard),
        border-radius var(--bew-duration-moderate) var(--bew-ease-standard),
        background-color var(--bew-duration-moderate, 300ms) var(--bew-ease-standard, ease),
        box-shadow var(--bew-duration-moderate, 300ms) var(--bew-ease-standard, ease),
        transform var(--bew-duration-moderate) var(--bew-ease-standard);
    }

    .settings-primary-navigation__surface {
      transition:
        backdrop-filter var(--bew-duration-moderate, 300ms) var(--bew-ease-standard, ease),
        border-color var(--bew-duration-moderate, 300ms) var(--bew-ease-standard, ease),
        box-shadow var(--bew-duration-moderate, 300ms) var(--bew-ease-standard, ease);
    }

    .settings-primary-navigation__list > li {
      transition: opacity var(--bew-duration-moderate, 300ms) var(--bew-ease-standard, ease);
    }
  }
}

@media (prefers-reduced-motion: reduce) {
  .settings-overlay--frosted {
    &.modal-enter-active,
    &.modal-leave-active {
      .settings-content,
      .settings-content > *,
      .settings-primary-navigation__list,
      .settings-primary-navigation__surface,
      .settings-primary-navigation__list > li {
        transition: none;
      }
    }
  }
}

.settings-primary-navigation__item {
  position: relative;
  z-index: 1;
  display: flex;
  width: 100%;
  height: var(--settings-primary-nav-item-size);
  align-items: center;
  overflow: clip;
  border-radius: var(--bew-space-5); // Half of the collapsed 40px item.
  transition:
    border-radius var(--bew-duration-moderate) var(--bew-ease-standard),
    color var(--bew-duration-normal) var(--bew-ease-standard),
    background-color var(--bew-duration-normal) var(--bew-ease-standard);

  &:hover:not(.menu-item-activated) {
    background: var(--bew-theme-color-10);
  }

  &:focus-visible {
    outline: 2px solid var(--bew-theme-color-40);
    outline-offset: -2px;
  }
}

// 收起态按钮与图标外边距同宽（40px），标签紧贴裁切边缘；
// 默认隐藏绘制，避免缩放、亚像素或字形左溢在收起态右缘露出文字残影。
.settings-primary-navigation__label {
  white-space: nowrap;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition:
    opacity var(--bew-duration-fast) var(--bew-ease-standard),
    visibility 0s linear var(--bew-duration-fast);
}

.settings-primary-navigation:hover {
  .settings-primary-navigation__list {
    width: calc(
      var(--settings-primary-nav-expanded-item-width) + var(--settings-primary-nav-inset) +
        var(--settings-primary-nav-inset)
    );
    border-radius: var(--bew-radius-2xl);
    transform: scale(1.05);
  }

  .settings-primary-navigation__label {
    opacity: 1;
    visibility: visible;
    transition:
      opacity var(--bew-duration-normal) var(--bew-ease-standard),
      visibility 0s linear 0s;
  }
}

.settings-breadcrumb {
  position: relative;
  z-index: 1;
  display: flex;
  overflow: hidden;
  gap: var(--bew-space-2);
  align-items: center;
  flex: 1 1 auto;
  min-width: 0;
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-body);
  font-weight: var(--bew-font-weight-regular);
  line-height: var(--bew-line-height-body);

  strong {
    min-width: 0;
    flex: 0 1 auto;
    overflow: hidden;
    color: var(--bew-text-1);
    font-size: var(--bew-font-size-heading);
    font-weight: var(--bew-font-weight-semibold);
    line-height: var(--bew-line-height-heading);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  strong:last-child {
    flex: 1 1 auto;
  }
}

.settings-header-actions {
  position: relative;
  z-index: 1;
  display: flex;
  flex: 0 0 auto;
  gap: var(--bew-space-2);
  align-items: center;
}

.settings-search {
  position: relative;
  display: flex;
  box-sizing: border-box;
  align-items: center;
  flex: 0 1 auto;
  width: min(320px, 38%);
  min-width: 42px;
  height: var(--bew-control-height);
  padding: 0 var(--bew-space-3);
  color: var(--bew-text-1);
  background: var(--bew-content);
  border: 1px solid var(--bew-border-color);
  border-radius: calc(var(--bew-control-height) / 2);
  box-shadow: var(--bew-shadow-edge-glow-1);
  transition:
    width var(--bew-duration-moderate) var(--bew-ease-standard),
    border-radius var(--bew-duration-moderate) var(--bew-ease-standard),
    border-color var(--bew-duration-normal) var(--bew-ease-standard),
    box-shadow var(--bew-duration-normal) var(--bew-ease-standard),
    background-color var(--bew-duration-normal) var(--bew-ease-standard);

  &:hover {
    border-color: var(--bew-theme-color-40);
  }

  &:focus-within {
    border-color: var(--bew-theme-color);
    border-radius: var(--bew-radius);
    box-shadow:
      var(--bew-shadow-edge-glow-1),
      0 0 0 2px var(--bew-theme-color);
  }

  > i {
    color: var(--bew-text-2);
    pointer-events: none;
  }

  input {
    width: 100%;
    min-width: 0;
    margin-left: var(--bew-space-2);
    color: var(--bew-text-1);
    background: transparent;
    border: 0;
    outline: 0;
    font-size: var(--bew-font-size-body);
    font-weight: var(--bew-font-weight-regular);
    line-height: var(--bew-line-height-body);

    &:focus-visible {
      outline: 0;
    }
  }
}

@media (max-width: 1279px) {
  #settings-window {
    /* 侧栏进入布局后先维持 1000px 内容宽度，空间不足时再连续收缩。 */
    width: min(calc(1000px + 72px), calc(100% - var(--bew-space-6)));
    max-width: none;
    margin-left: calc(-1 * var(--bew-space-1));
  }

  .settings-primary-navigation {
    /* xl 以下外侧空间不足：让折叠导航占据布局宽度，展开时仍可覆盖 content。 */
    position: relative;
    left: auto !important;
    width: 72px;
    box-sizing: border-box;
    padding-inline: var(--bew-space-2);
  }
}

@media (max-width: 760px) {
  .settings-header {
    gap: var(--bew-space-2);
    padding-inline: var(--bew-space-4);
  }

  .settings-primary-navigation {
    /* 触屏窄屏不依赖 hover，保持常驻图标列。 */
    li {
      width: 100%;
    }

    button {
      justify-content: center;
    }

    .settings-primary-navigation__label {
      display: none;
    }

    &:hover {
      .settings-primary-navigation__list {
        width: calc(
          var(--settings-primary-nav-item-size) + var(--settings-primary-nav-inset) +
            var(--settings-primary-nav-inset)
        );
        border-radius: 28px;
      }

      .settings-primary-navigation__item {
        border-radius: var(--bew-space-5);
      }
    }
  }

  .settings-search {
    width: 42px;
    flex: 0 0 42px;
    cursor: pointer;

    input {
      width: 0;
      margin-left: 0;
      opacity: 0;
      pointer-events: none;
      transition:
        width var(--bew-duration-moderate) var(--bew-ease-standard),
        margin-left var(--bew-duration-moderate) var(--bew-ease-standard),
        opacity var(--bew-duration-normal) var(--bew-ease-standard);
    }

    &:focus-within,
    &.has-query {
      position: absolute;
      right: calc(var(--bew-space-4) + 32px + var(--bew-space-2));
      left: var(--bew-space-4);
      z-index: 3;
      width: auto;

      input {
        width: 100%;
        margin-left: var(--bew-space-2);
        opacity: 1;
        pointer-events: auto;
      }
    }
  }
}

.menu-section-start {
  position: relative;
  padding-top: calc(var(--bew-space-2) + 1px);

  &::before {
    position: absolute;
    top: 0;
    right: 8px;
    left: 8px;
    height: 1px;
    background: var(--bew-border-color);
    content: '';
  }
}
</style>
