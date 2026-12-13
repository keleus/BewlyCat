<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Icon from '~/components/Icon.vue'
import type { QuickSettingsMenuItem } from '~/components/QuickSettingsMenu.vue'
import QuickSettingsMenu from '~/components/QuickSettingsMenu.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { useDark } from '~/composables/useDark'
import { useDelayedHover } from '~/composables/useDelayedHover'
import { useLayoutEditMode } from '~/composables/useLayoutEditMode'
import { settings } from '~/logic'

import Tooltip from '../Tooltip.vue'
import type { HoveringDockItem } from './types'

const { isDark, toggleDark } = useDark()
const { t } = useI18n()
const { openSettings } = useBewlyApp()
const { isLayoutEditing, toggleLayoutEditMode } = useLayoutEditMode()

const hideSidebar = ref<boolean>(false)
const sideBarContentHover = ref<boolean>(false)
const isQuickSettingsOpen = ref<boolean>(false)
const sideBarContentRef = useDelayedHover({
  enterDelay: 100,
  leaveDelay: 600,
  enter: () => {
    sideBarContentHover.value = true
    toggleHideSidebar(false)
  },
  leave: () => {
    sideBarContentHover.value = false
    toggleHideSidebar(true)
  },
})

const hoveringDockItem = reactive<HoveringDockItem>({
  themeMode: false,
})

watch(
  () => settings.value.autoHideSidebar,
  (newValue) => {
    if (newValue) hideSidebar.value = !isQuickSettingsOpen.value
    else hideSidebar.value = false
  },
  {
    immediate: true,
  },
)

function toggleHideSidebar(hide: boolean) {
  if (isLayoutEditing.value || isQuickSettingsOpen.value) {
    hideSidebar.value = false
    return
  }
  if (settings.value.autoHideSidebar) hideSidebar.value = hide
  else hideSidebar.value = false
}

function handleQuickSettingsOpen() {
  isQuickSettingsOpen.value = true
  hideSidebar.value = false
}

function handleQuickSettingsClose() {
  isQuickSettingsOpen.value = false
  if (!sideBarContentHover.value) toggleHideSidebar(true)
}

// 右键快捷菜单直接读写原设置字段。
const quickSettingsMenuRef = ref<InstanceType<typeof QuickSettingsMenu> | null>(null)
const sidebarQuickSettingsItems = computed((): QuickSettingsMenuItem[] => [
  ...(['left', 'right'] as const).map((position, index) => ({
    key: `position-${position}`,
    label: t(`common.position.${position}`),
    icon: position === 'left' ? 'i-tabler-layout-sidebar' : 'i-tabler-layout-sidebar-right',
    type: 'radio' as const,
    checked: settings.value.sidebarPosition === position,
    group: index === 0 ? t('settings.sidebar_position') : undefined,
    select: () => {
      settings.value.sidebarPosition = position
    },
  })),
  {
    key: 'auto-hide',
    label: t('settings.auto_hide_sidebar'),
    icon: 'i-tabler-eye-off',
    checked: settings.value.autoHideSidebar,
    divider: true,
    select: () => {
      settings.value.autoHideSidebar = !settings.value.autoHideSidebar
    },
  },
  {
    key: 'layout-edit-button',
    label: t('settings.show_layout_edit_button'),
    icon: 'i-tabler-pencil',
    checked: settings.value.showLayoutEditButton,
    select: () => {
      settings.value.showLayoutEditButton = !settings.value.showLayoutEditButton
    },
  },
])
</script>

<template>
  <div
    :class="{
      'left-side': settings.sidebarPosition === 'left',
      'right-side': settings.sidebarPosition === 'right',
      hide: hideSidebar && !isLayoutEditing,
    }"
    pos="fixed top-0"
    h-full
    flex
    items-center
    px-6px
    z-10
    pointer-events-none
  >
    <!-- Edge Div -->
    <div
      v-if="settings.autoHideSidebar && hideSidebar && !isLayoutEditing"
      class="sidebar-edge"
      :class="`sidebar-edge-${settings.sidebarPosition}`"
      pointer-events-auto
      @mouseenter="toggleHideSidebar(false)"
      @mouseleave="toggleHideSidebar(true)"
    />

    <div
      ref="sideBarContentRef"
      class="sidebar-content"
      data-layout-edit-target="sidebar"
      data-layout-edit-direct
      data-layout-settings-menu="BewlyComponents"
      data-layout-settings-page="dock"
      data-layout-settings-title-key="settings.group_sidebar"
      :class="{
        hover: sideBarContentHover || isQuickSettingsOpen,
        editing: isLayoutEditing,
      }"
      flex="~ gap-2 col justify-center items-center"
      pointer-events-auto
      duration-300
      @contextmenu="quickSettingsMenuRef?.open($event)"
    >
      <Tooltip :content="isDark ? $t('dock.dark_mode') : $t('dock.light_mode')" placement="left">
        <Button
          class="ctrl-btn"
          data-layout-edit-target="sidebar-theme"
          data-layout-settings-menu="BewlyComponents"
          data-layout-settings-page="dock"
          data-layout-settings-title-key="settings.group_sidebar"
          style="backdrop-filter: var(--bew-filter-glass-1)"
          center
          size="small"
          round
          @click="toggleDark"
          @mouseenter="hoveringDockItem.themeMode = true"
          @mouseleave="hoveringDockItem.themeMode = false"
        >
          <Transition name="fade">
            <div v-show="hoveringDockItem.themeMode" absolute flex>
              <Icon v-if="isDark" icon="line-md:sunny-outline-to-moon-loop-transition" />
              <Icon v-else icon="line-md:moon-alt-to-sunny-outline-loop-transition" />
            </div>
          </Transition>
          <Transition name="fade">
            <div v-show="!hoveringDockItem.themeMode" absolute flex>
              <Icon v-if="isDark" icon="line-md:sunny-outline-to-moon-transition" />
              <Icon v-else icon="line-md:moon-to-sunny-outline-transition" />
            </div>
          </Transition>
        </Button>
      </Tooltip>
      <Tooltip :content="$t('dock.settings')" placement="left">
        <Button
          class="ctrl-btn group"
          data-layout-edit-target="sidebar-settings"
          data-layout-settings-menu="BewlyComponents"
          data-layout-settings-page="dock"
          data-layout-settings-title-key="settings.group_sidebar"
          style="backdrop-filter: var(--bew-filter-glass-1)"
          center
          size="small"
          round
          @click="openSettings()"
        >
          <div mt--2px>
            <i
              i-mingcute:settings-3-line
              w-20px
              h-20px
              group-hover:rotate-180
              transition="transform duration-400 ease-out"
            />
          </div>
        </Button>
      </Tooltip>
      <Tooltip
        v-if="settings.showLayoutEditButton || isLayoutEditing"
        :content="$t(isLayoutEditing ? 'layout_editor.finish' : 'layout_editor.edit_sidebar')"
        placement="left"
      >
        <Button
          class="ctrl-btn sidebar-edit-button"
          data-layout-edit-control
          :class="{ active: isLayoutEditing }"
          :aria-pressed="isLayoutEditing"
          style="backdrop-filter: var(--bew-filter-glass-1)"
          center
          size="small"
          round
          @click="toggleLayoutEditMode('sidebar')"
        >
          <Icon :icon="isLayoutEditing ? 'mingcute:check-line' : 'mingcute:edit-3-line'" />
        </Button>
      </Tooltip>
    </div>

    <QuickSettingsMenu
      ref="quickSettingsMenuRef"
      :items="sidebarQuickSettingsItems"
      :settings-target="{
        menu: 'BewlyComponents',
        secondaryPage: 'dock',
        targetTitleKey: 'settings.group_sidebar',
      }"
      @open="handleQuickSettingsOpen"
      @close="handleQuickSettingsClose"
    />
  </div>
</template>

<style lang="scss" scoped>
.ctrl-btn {
  --b-button-width: 40px;
  --b-button-height: 40px;
  --b-button-border-width: 1px;
  --b-button-color: var(--bew-elevated);
  --b-button-color-hover: var(--bew-elevated-hover);
  --b-button-shadow: var(--bew-shadow-1);
  --b-button-shadow-hover: var(--bew-shadow-2);
  --b-button-shadow-active: var(--bew-shadow-1);

  :deep(.bew-local-icon) {
    --uno: 'w-20px h-20px shrink-0';
  }

  &::after {
    // safety area
    --uno: 'content-empty absolute w-[calc(100%+12px)] h-[calc(100%+12px)] left--6px right--6px z--1';
  }
}

.sidebar-edit-button.active {
  // 与首页 Dock 的完成态一致，并保持悬停时的高亮。
  --uno: 'important-bg-$bew-theme-color text-white !dark:bg-white !dark:text-black';
}

.left-side {
  --uno: 'left-0';
}

.right-side {
  // 与右侧 Dock 一致，让出首页滚动条槽位。
  right: var(--bew-page-scrollbar-gutter, 0px);
}

.sidebar-edge {
  --uno: 'absolute top-0 h-full duration-300';
  width: var(--bew-edge-hit-area);

  &:hover {
    width: var(--bew-edge-hover-area);
  }

  &-left {
    --uno: 'left-0';
  }

  &-right {
    --uno: 'right-0';
  }
}

.left-side .sidebar-content {
  --uno: 'translate-x-[calc(-50%-6px)] opacity-60';
}

.left-side .sidebar-content.hover {
  --uno: 'translate-x-0 opacity-100';
}

.hide.left-side .sidebar-content {
  --uno: 'translate-x--100% opacity-0 pointer-events-none';
}

.right-side .sidebar-content {
  --uno: 'translate-x-[calc(50%+6px)] opacity-60';
}

.right-side .sidebar-content.hover {
  --uno: 'translate-x-0 opacity-100';
}

.left-side .sidebar-content.editing,
.right-side .sidebar-content.editing {
  --uno: 'translate-x-0 opacity-100';
}

.hide.right-side .sidebar-content {
  --uno: 'translate-x-100% opacity-0 pointer-events-none';
}
</style>
