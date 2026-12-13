<script lang="ts" setup>
import { usePreferredReducedMotion } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import Draggable from 'vuedraggable'

import Button from '~/components/Button.vue'
import Radio from '~/components/Radio.vue'
import Select from '~/components/Select.vue'
import { settings } from '~/logic'
import type {
  BewlyWidescreenSidebarPriority,
  BewlyWidescreenTabPriorityItem,
} from '~/logic/storage'
import {
  DEFAULT_BEWLY_WIDESCREEN_TAB_PRIORITY,
  normalizeBewlyWidescreenDisabledTabs,
  normalizeBewlyWidescreenTabPriority,
} from '~/logic/storage'

import SettingsItem from '../../components/SettingsItem.vue'
import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'

// 独立子页由设置壳显示标题，嵌入「本页相关」时才显示分组标题。
defineProps<{ embedded?: boolean }>()

const { t } = useI18n()

const bewlyWidescreenSidebarPositionOptions = computed(() => {
  return [
    {
      label: t('settings.video_player_mode.bewly_widescreen_sidebar_position_left'),
      value: 'left',
    },
    {
      label: t('settings.video_player_mode.bewly_widescreen_sidebar_position_right'),
      value: 'right',
    },
  ]
})

const bewlyWidescreenVideoAlignmentOptions = computed(() => {
  return [
    {
      label: t('settings.video_player_mode.bewly_widescreen_video_alignment_sidebar'),
      value: 'sidebar',
    },
    {
      label: t('settings.video_player_mode.bewly_widescreen_video_alignment_viewport'),
      value: 'viewport',
    },
  ]
})

const bewlyWidescreenSidebarDisplayModeOptions = computed<
  { label: string; value: BewlyWidescreenSidebarPriority }[]
>(() => [
  {
    label: t('settings.video_player_mode.bewly_widescreen_sidebar_display_mode_auto'),
    value: 'video',
  },
  {
    label: t('settings.video_player_mode.bewly_widescreen_sidebar_display_mode_always'),
    value: 'sidebar',
  },
  {
    label: t('settings.video_player_mode.bewly_widescreen_sidebar_display_mode_hidden'),
    value: 'hidden',
  },
])

// 沿用原设置值以兼容已有配置：video 表示自动收起，sidebar 表示始终显示，hidden 表示始终隐藏（悬停显示）。
const bewlyWidescreenSidebarDisplayMode = computed<BewlyWidescreenSidebarPriority>({
  get: () => settings.value.bewlyWidescreenSidebarPriority,
  set: (mode) => {
    settings.value = {
      ...settings.value,
      bewlyWidescreenSidebarPriority: mode,
      enableBewlyWidescreenSidebarResize:
        mode === 'sidebar' ? settings.value.enableBewlyWidescreenSidebarResize : false,
    }
  },
})

const bewlyWidescreenSidebarResize = computed({
  get: () => settings.value.enableBewlyWidescreenSidebarResize,
  set: (enabled: boolean) => {
    settings.value = {
      ...settings.value,
      enableBewlyWidescreenSidebarResize: enabled,
      bewlyWidescreenSidebarPriority: enabled
        ? 'sidebar'
        : settings.value.bewlyWidescreenSidebarPriority,
    }
  },
})

// 沿用原布尔值：false 为侧栏外区域，true 为整个浏览器窗口。
const bewlyWidescreenVideoAlignment = computed({
  get: () => (settings.value.bewlyWidescreenCenterVerticalVideo ? 'viewport' : 'sidebar'),
  set: (value) => (settings.value.bewlyWidescreenCenterVerticalVideo = value === 'viewport'),
})

const reducedMotion = usePreferredReducedMotion()

interface BewlyWidescreenTabPriorityOption {
  value: BewlyWidescreenTabPriorityItem
  label: string
  hint?: string
  enabled: boolean
}

const bewlyWidescreenTabPriorityMeta = computed<
  Record<BewlyWidescreenTabPriorityItem, { label: string; hint?: string }>
>(() => ({
  cheesePlaylist: {
    label: t('settings.video_player_mode.bewly_widescreen_tab_cheese_playlist'),
  },
  bangumiPlaylist: {
    label: t('settings.video_player_mode.bewly_widescreen_tab_bangumi_playlist'),
  },
  comment: {
    label: t('settings.video_player_mode.bewly_widescreen_tab_comment'),
  },
  danmaku: {
    label: t('settings.video_player_mode.bewly_widescreen_tab_danmaku'),
  },
  playlist: {
    label: t('settings.video_player_mode.bewly_widescreen_tab_playlist'),
    hint: t('settings.video_player_mode.bewly_widescreen_tab_playlist_hint'),
  },
  recommend: {
    label: t('settings.video_player_mode.bewly_widescreen_tab_recommend'),
    hint: t('settings.video_player_mode.bewly_widescreen_tab_recommend_hint'),
  },
}))

const bewlyWidescreenDisabledTabSet = computed(
  () => new Set(normalizeBewlyWidescreenDisabledTabs(settings.value.bewlyWidescreenDisabledTabs)),
)

const bewlyWidescreenTabPriorityList = computed<BewlyWidescreenTabPriorityOption[]>({
  get: () =>
    normalizeBewlyWidescreenTabPriority(settings.value.bewlyWidescreenTabPriority).map((value) => ({
      value,
      ...bewlyWidescreenTabPriorityMeta.value[value],
      enabled: !bewlyWidescreenDisabledTabSet.value.has(value),
    })),
  set: (items) => {
    settings.value.bewlyWidescreenTabPriority = normalizeBewlyWidescreenTabPriority(
      items.map((item) => item.value),
    )
  },
})

const isDefaultWidescreenTabPriority = computed(() => {
  if (bewlyWidescreenDisabledTabSet.value.size > 0) return false
  const current = normalizeBewlyWidescreenTabPriority(settings.value.bewlyWidescreenTabPriority)
  return current.every((item, index) => item === DEFAULT_BEWLY_WIDESCREEN_TAB_PRIORITY[index])
})

function setWidescreenTabEnabled(tab: BewlyWidescreenTabPriorityItem, enabled: boolean) {
  const nextDisabled = new Set(bewlyWidescreenDisabledTabSet.value)
  if (enabled) nextDisabled.delete(tab)
  else nextDisabled.add(tab)
  settings.value.bewlyWidescreenDisabledTabs = normalizeBewlyWidescreenDisabledTabs([
    ...nextDisabled,
  ])
}

function toggleWidescreenTabEnabled(tab: BewlyWidescreenTabPriorityItem) {
  setWidescreenTabEnabled(tab, bewlyWidescreenDisabledTabSet.value.has(tab))
}

function moveWidescreenTabPriority(index: number, offset: number) {
  const next = normalizeBewlyWidescreenTabPriority(settings.value.bewlyWidescreenTabPriority)
  const target = index + offset
  if (target < 0 || target >= next.length) return
  const [moved] = next.splice(index, 1)
  next.splice(target, 0, moved)
  settings.value.bewlyWidescreenTabPriority = next
}

function resetWidescreenTabPriority() {
  settings.value.bewlyWidescreenTabPriority = [...DEFAULT_BEWLY_WIDESCREEN_TAB_PRIORITY]
  settings.value.bewlyWidescreenDisabledTabs = []
}
</script>

<template>
  <SettingsItemGroup
    :title="embedded ? t('settings.group_bewly_widescreen') : undefined"
    :desc="embedded ? t('settings.group_bewly_widescreen_desc') : undefined"
  >
    <SettingsSwitch
      :title="t('settings.show_bewly_widescreen_button')"
      :desc="t('settings.show_bewly_widescreen_button_desc')"
      v-model="settings.showBewlyWidescreenButton"
    />

    <SettingsItem
      :title="t('settings.video_player_mode.bewly_widescreen_sidebar_position')"
      right-width="auto"
    >
      <Select
        v-model="settings.bewlyWidescreenSidebarPosition"
        :options="bewlyWidescreenSidebarPositionOptions"
        w="160px"
      />
    </SettingsItem>

    <SettingsItem
      :title="t('settings.video_player_mode.bewly_widescreen_sidebar_display_mode')"
      :desc="t('settings.video_player_mode.bewly_widescreen_sidebar_display_mode_desc')"
      right-width="auto"
    >
      <Select
        v-model="bewlyWidescreenSidebarDisplayMode"
        :options="bewlyWidescreenSidebarDisplayModeOptions"
        w="200px"
      />
    </SettingsItem>

    <SettingsItem
      :title="t('settings.video_player_mode.bewly_widescreen_video_alignment')"
      :desc="t('settings.video_player_mode.bewly_widescreen_video_alignment_desc')"
      right-width="auto"
    >
      <Select
        v-model="bewlyWidescreenVideoAlignment"
        :options="bewlyWidescreenVideoAlignmentOptions"
        w="200px"
      />
    </SettingsItem>

    <SettingsSwitch
      :title="t('settings.video_player_mode.enable_bewly_widescreen_sidebar_resize')"
      :desc="t('settings.video_player_mode.enable_bewly_widescreen_sidebar_resize_desc')"
      v-model="bewlyWidescreenSidebarResize"
    />

    <SettingsItem
      :title="t('settings.video_player_mode.bewly_widescreen_tab_priority')"
      :desc="t('settings.video_player_mode.bewly_widescreen_tab_priority_desc')"
    >
      <template #title>
        <div class="widescreen-tab-priority__title">
          <span>{{ t('settings.video_player_mode.bewly_widescreen_tab_priority') }}</span>
          <Button
            size="small"
            type="secondary"
            :disabled="isDefaultWidescreenTabPriority"
            @click="resetWidescreenTabPriority"
          >
            <template #left>
              <div i-mingcute:back-line />
            </template>
            {{ t('common.operation.reset') }}
          </Button>
        </div>
      </template>

      <template #bottom>
        <Draggable
          :fallback-tolerance="4"
          v-model="bewlyWidescreenTabPriorityList"
          item-key="value"
          class="widescreen-tab-priority__list"
          :animation="reducedMotion === 'reduce' ? 0 : 150"
        >
          <template #item="{ element, index }">
            <div
              class="widescreen-tab-priority__row bew-settings-option--lift"
              :class="{
                'is-enabled': element.enabled,
                'is-disabled': !element.enabled,
              }"
              @click="toggleWidescreenTabEnabled(element.value)"
            >
              <span class="widescreen-tab-priority__handle" aria-hidden="true">
                <i i-mingcute:dots-line />
              </span>
              <span class="widescreen-tab-priority__rank">{{ index + 1 }}</span>
              <div class="widescreen-tab-priority__label-wrap">
                <span class="widescreen-tab-priority__label">{{ element.label }}</span>
                <span v-if="element.hint" class="widescreen-tab-priority__hint">
                  {{ element.hint }}
                </span>
              </div>
              <div class="widescreen-tab-priority__actions" @click.stop>
                <Radio
                  :model-value="element.enabled"
                  :aria-label="
                    t('settings.video_player_mode.bewly_widescreen_tab_toggle', {
                      name: element.label,
                    })
                  "
                  @update:model-value="setWidescreenTabEnabled(element.value, Boolean($event))"
                />
                <button
                  type="button"
                  class="widescreen-tab-priority__move-btn"
                  :disabled="index === 0"
                  :aria-label="
                    t('settings.video_player_mode.bewly_widescreen_tab_move_up', {
                      name: element.label,
                    })
                  "
                  :title="
                    t('settings.video_player_mode.bewly_widescreen_tab_move_up', {
                      name: element.label,
                    })
                  "
                  @click="moveWidescreenTabPriority(index, -1)"
                >
                  <i class="bew-control-icon i-tabler-chevron-up" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="widescreen-tab-priority__move-btn"
                  :disabled="index === bewlyWidescreenTabPriorityList.length - 1"
                  :aria-label="
                    t('settings.video_player_mode.bewly_widescreen_tab_move_down', {
                      name: element.label,
                    })
                  "
                  :title="
                    t('settings.video_player_mode.bewly_widescreen_tab_move_down', {
                      name: element.label,
                    })
                  "
                  @click="moveWidescreenTabPriority(index, 1)"
                >
                  <i class="bew-control-icon i-tabler-chevron-down" aria-hidden="true" />
                </button>
              </div>
            </div>
          </template>
        </Draggable>
      </template>
    </SettingsItem>
  </SettingsItemGroup>
</template>

<style lang="scss" scoped>
.widescreen-tab-priority__title {
  display: inline-flex;
  align-items: center;
  gap: var(--bew-space-3);
}

.widescreen-tab-priority__list {
  display: grid;
  gap: var(--bew-space-2);
  padding-top: var(--bew-space-2);
}

.widescreen-tab-priority__row {
  display: flex;
  align-items: center;
  gap: var(--bew-space-2);
  min-height: 40px;
  padding: var(--bew-space-1) var(--bew-space-3);
  border-radius: var(--bew-radius);
  background: var(--bew-fill-1);
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
  cursor: pointer;
  transition:
    background-color var(--bew-duration-moderate) var(--bew-ease-standard),
    color var(--bew-duration-moderate) var(--bew-ease-standard),
    opacity var(--bew-duration-fast) var(--bew-ease-standard);

  &.is-enabled {
    background: var(--bew-theme-color-20);
    color: var(--bew-theme-color);
  }

  &.is-disabled {
    opacity: 0.72;
  }
}

.widescreen-tab-priority__handle {
  display: grid;
  place-items: center;
  flex: none;
  min-width: 24px;
  min-height: 24px;
  color: inherit;
  opacity: 0.72;
  cursor: grab;
  touch-action: none;

  &:active {
    cursor: grabbing;
  }
}

.widescreen-tab-priority__rank {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  min-width: 20px;
  height: 20px;
  padding: 0 var(--bew-space-1);
  border-radius: var(--bew-badge-radius);
  background: var(--bew-fill-2);
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-caption);
}

.widescreen-tab-priority__row.is-enabled .widescreen-tab-priority__rank {
  background: var(--bew-theme-color-30);
  color: var(--bew-theme-color);
}

.widescreen-tab-priority__label-wrap {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--bew-space-1) var(--bew-space-2);
  min-width: 0;
}

.widescreen-tab-priority__label {
  font-weight: var(--bew-font-weight-medium);
}

.widescreen-tab-priority__hint {
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.widescreen-tab-priority__actions {
  display: inline-flex;
  align-items: center;
  gap: var(--bew-space-2);
  flex: none;
}

.widescreen-tab-priority__move-btn {
  display: grid;
  place-items: center;
  min-width: 24px;
  min-height: 24px;
  padding: var(--bew-space-1);
  border: 0;
  border-radius: var(--bew-interactive-radius);
  background: transparent;
  color: inherit;
  opacity: 0.8;
  cursor: pointer;
  transition:
    background-color var(--bew-duration-fast) var(--bew-ease-standard),
    opacity var(--bew-duration-fast) var(--bew-ease-standard);

  &:hover:not(:disabled) {
    background: var(--bew-fill-2);
    opacity: 1;
  }

  &:active:not(:disabled) {
    background: var(--bew-fill-3);
    opacity: 1;
  }

  &:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }
}
</style>
