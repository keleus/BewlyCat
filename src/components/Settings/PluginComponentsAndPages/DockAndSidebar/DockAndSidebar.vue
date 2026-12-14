<script lang="ts" setup>
import { useI18n } from 'vue-i18n'
import draggable from 'vuedraggable'

import Button from '~/components/Button.vue'
import Radio from '~/components/Radio.vue'
import Select from '~/components/Select.vue'
import { settings } from '~/logic'
import { isFlatFrostedGlass, visualSettings } from '~/logic/appearance'
import type { DockItem } from '~/stores/mainStore'
import { useMainStore } from '~/stores/mainStore'
import type { DockDisplayMode } from '~/utils/dockDisplayMode'
import { getDockDisplayMode, setDockDisplayMode } from '~/utils/dockDisplayMode'

import SettingsGrid from '../../components/SettingsGrid.vue'
import SettingsItem from '../../components/SettingsItem.vue'
import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'

const { t } = useI18n()
const mainStore = useMainStore()

const dockPositions = computed(() => {
  return [
    {
      label: t('common.position.left'),
      value: 'left',
    },
    {
      label: t('common.position.right'),
      value: 'right',
    },
    {
      label: t('common.position.bottom'),
      value: 'bottom',
    },
  ]
})

const pageOptions = computed((): { label: string; icon: string; value: string }[] => {
  return mainStore.dockItems.map((e: any) => {
    return {
      label: t(e.i18nKey),
      icon: e.icon,
      value: e.page,
    }
  })
})

const sidebarPositions = computed(() => {
  return [
    {
      label: t('common.position.left'),
      value: 'left',
    },
    {
      label: t('common.position.right'),
      value: 'right',
    },
  ]
})

// 常驻 / 半隐藏 / 自动隐藏三选一，底层仍读写 autoHideDock 与 halfHideDock 两个字段。
const dockDisplayMode = computed<DockDisplayMode>({
  get: () => getDockDisplayMode(settings.value),
  set: (mode) => setDockDisplayMode(settings.value, mode),
})

const dockDisplayModeOptions = computed((): { label: string; value: DockDisplayMode }[] => [
  { label: t('settings.dock_display_mode_opt.always'), value: 'always' },
  { label: t('settings.dock_display_mode_opt.half_hide'), value: 'halfHide' },
  { label: t('settings.dock_display_mode_opt.auto_hide'), value: 'autoHide' },
])

// 关闭侧栏时保留 autoHideSidebar 原值，重新开启时由用户明确选择常驻或自动隐藏。
type SidebarDisplayMode = 'off' | 'always' | 'autoHide'
const sidebarDisplayMode = computed<SidebarDisplayMode>({
  get: () => {
    if (!settings.value.enableSideBar) return 'off'
    return settings.value.autoHideSidebar ? 'autoHide' : 'always'
  },
  set: (mode) => {
    settings.value.enableSideBar = mode !== 'off'
    if (mode !== 'off') settings.value.autoHideSidebar = mode === 'autoHide'
  },
})

const sidebarDisplayModeOptions = computed((): { label: string; value: SidebarDisplayMode }[] => [
  { label: t('settings.module_sidebar_opt.disabled'), value: 'off' },
  { label: t('settings.module_sidebar_opt.always'), value: 'always' },
  { label: t('settings.module_sidebar_opt.auto_hide'), value: 'autoHide' },
])

function resetDockContent() {
  settings.value.dockItemsConfig = mainStore.dockItems.map((e: DockItem) => {
    return {
      page: e.page,
      visible: true,
      openInNewTab: false,
      useOriginalBiliPage: e.useOriginalBiliPage,
    }
  })
}

function handleToggleDockItem(dockItem: any) {
  // Prevent disabling all dock items if there is only one
  if (settings.value.dockItemsConfig.filter((dockItem) => dockItem.visible === true).length > 1)
    dockItem.visible = !dockItem.visible
  else dockItem.visible = true
}

function updateDockItemPageMode(dockItem: DockItem, useOriginalBiliPage: boolean) {
  dockItem.useOriginalBiliPage = useOriginalBiliPage
}
</script>

<template>
  <div>
    <SettingsItemGroup :title="$t('settings.group_dock')">
      <SettingsItem :title="$t('settings.dock_position')" right-width="auto">
        <Select v-model="settings.dockPosition" :options="dockPositions" w="160px" />
      </SettingsItem>
      <SettingsSwitch
        v-if="!settings.useOriginalBilibiliHomepage"
        :title="$t('settings.always_use_dock')"
        :desc="$t('settings.always_use_dock_desc')"
        v-model="settings.alwaysUseDock"
      />
      <SettingsItem
        :title="$t('settings.dock_display_mode')"
        :desc="$t('settings.dock_display_mode_desc')"
        right-width="auto"
      >
        <Select
          v-model="dockDisplayMode"
          :aria-label="$t('settings.dock_display_mode')"
          :options="dockDisplayModeOptions"
          w="160px"
        />
      </SettingsItem>
      <SettingsSwitch
        v-if="dockDisplayMode === 'autoHide'"
        :title="$t('settings.always_show_dock_actions_when_auto_hide')"
        v-model="settings.alwaysShowDockActionsWhenAutoHide"
      />
      <SettingsItem
        :title="$t('settings.dock_content_adjustment')"
        :desc="$t('settings.dock_content_adjustment_desc')"
      >
        <template #title>
          <div flex="~ gap-4 items-center">
            {{ $t('settings.dock_content_adjustment') }}
            <Button size="small" type="secondary" @click="resetDockContent">
              <template #left>
                <div i-mingcute:back-line />
              </template>
              {{ $t('common.operation.reset') }}
            </Button>
          </div>
        </template>

        <template #bottom>
          <draggable
            :fallback-tolerance="4"
            v-model="settings.dockItemsConfig"
            item-key="page"
            :component-data="{
              style: 'display: flex; gap: 0.5rem; flex-wrap: wrap; flex-direction: column;',
            }"
          >
            <template #item="{ element }">
              <div
                class="bew-settings-option--lift"
                :data-settings-title="
                  pageOptions.find((option) => option.value === element.page)?.label
                "
                flex="~ gap-2 justify-between items-center wrap"
                p="x-4 y-2"
                bg="$bew-fill-1"
                rounded="$bew-radius"
                cursor-all-scroll
                duration-300
                :style="{
                  background: element.visible ? 'var(--bew-theme-color-20)' : 'var(--bew-fill-1)',
                  color: element.visible ? 'var(--bew-theme-color)' : 'var(--bew-text-1)',
                }"
                @click="handleToggleDockItem(element)"
              >
                <div flex="~ gap-2 items-center">
                  <div
                    :class="
                      pageOptions.find((page: any) => page.value === element.page)?.icon as string
                    "
                  />
                  <div w-80px text-ellipsis>
                    {{ pageOptions.find((option) => option.value === element.page)?.label }}
                  </div>
                </div>
                <div flex="~ gap-4 items-center justify-between wrap" @click.stop>
                  <div v-if="!settings.useOriginalBilibiliHomepage" flex="~ items-center">
                    {{ $t('settings.dock_item_use_original_bili_web_page') }}
                    <Radio
                      :model-value="element.useOriginalBiliPage"
                      @update:model-value="updateDockItemPageMode(element, $event as boolean)"
                    />
                  </div>
                  <div flex="~ items-center">
                    {{ $t('settings.dock_item_open_in_new_tab') }}
                    <Radio v-model="element.openInNewTab" />
                  </div>
                </div>
              </div>
            </template>
          </draggable>
        </template>
      </SettingsItem>
      <SettingsGrid :label="$t('settings.group_visual_effects')" :columns="3">
        <SettingsSwitch
          :title="
            $t(
              isFlatFrostedGlass
                ? 'settings.dock_active_shadow'
                : 'settings.enable_dock_glowing_effect',
            )
          "
          :label="
            $t(
              isFlatFrostedGlass
                ? 'settings.dock_active_shadow_label'
                : 'settings.enable_dock_glowing_effect_label',
            )
          "
          :disabled="isFlatFrostedGlass && !visualSettings.enableShadow"
          :hint="
            isFlatFrostedGlass && !visualSettings.enableShadow
              ? $t('settings.dock_shadow_disabled')
              : undefined
          "
          v-model="visualSettings.enableDockGlowingEffect"
        />
        <SettingsSwitch
          :title="$t('settings.enable_dock_icon_animation')"
          :label="$t('settings.enable_dock_icon_animation_label')"
          :help="$t('settings.enable_dock_icon_animation_desc')"
          v-model="settings.enableDockIconAnimation"
        />
      </SettingsGrid>
      <SettingsGrid :label="$t('settings.dock_shortcut_buttons')" :columns="3">
        <SettingsSwitch
          :title="$t('settings.show_layout_edit_button')"
          :label="$t('settings.show_layout_edit_button_label')"
          :help="$t('settings.show_layout_edit_button_desc')"
          v-model="settings.showLayoutEditButton"
        />
        <SettingsSwitch
          :title="$t('settings.enable_light_dark_mode_switcher')"
          :label="$t('settings.enable_light_dark_mode_switcher_label')"
          v-model="settings.enableLightDarkModeSwitcherOnDock"
        />
        <SettingsSwitch
          v-if="!settings.useOriginalBilibiliHomepage"
          :title="$t('settings.enable_undo_refresh_button')"
          :label="$t('settings.enable_undo_refresh_button_label')"
          :help="$t('settings.enable_undo_refresh_button_desc')"
          v-model="settings.enableUndoRefreshButton"
        />
      </SettingsGrid>
      <SettingsGrid :label="$t('settings.dock_scroll_refresh')" :columns="3">
        <SettingsSwitch
          :title="$t('settings.enable_back_to_top_button_on_dock')"
          :label="$t('settings.enable_back_to_top_button_on_dock_label')"
          v-model="settings.enableBackToTopButtonOnDock"
        />
        <SettingsSwitch
          :title="$t('settings.enable_refresh_button_on_dock')"
          :label="$t('settings.enable_refresh_button_on_dock_label')"
          v-model="settings.enableRefreshButtonOnDock"
        />
        <SettingsSwitch
          :title="$t('settings.back_to_top_and_refresh_buttons_are_separated')"
          :label="$t('settings.back_to_top_and_refresh_buttons_are_separated_label')"
          v-model="settings.backToTopAndRefreshButtonsAreSeparated"
        />
      </SettingsGrid>
    </SettingsItemGroup>

    <SettingsItemGroup
      :title="$t('settings.group_sidebar')"
      :desc="$t('settings.group_sidebar_desc')"
    >
      <SettingsItem
        :title="$t('settings.module_sidebar')"
        :desc="$t('settings.module_sidebar_desc')"
        right-width="auto"
      >
        <Select
          v-model="sidebarDisplayMode"
          :aria-label="$t('settings.module_sidebar')"
          :options="sidebarDisplayModeOptions"
          w="160px"
        />
      </SettingsItem>
      <SettingsItem
        v-if="settings.enableSideBar"
        :title="$t('settings.sidebar_position')"
        right-width="auto"
      >
        <Select v-model="settings.sidebarPosition" :options="sidebarPositions" w="160px" />
      </SettingsItem>
    </SettingsItemGroup>
  </div>
</template>

<style lang="scss" scoped></style>
