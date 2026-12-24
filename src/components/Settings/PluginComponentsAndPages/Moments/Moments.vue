<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Select from '~/components/Select.vue'
import Slider from '~/components/Slider.vue'
import { useConfirmDialog } from '~/composables/useConfirmDialog'
import { settings } from '~/logic'
import type { MomentsGridColumns, TabsPosition } from '~/logic/storage'
import { momentsPresets, momentsSizeLimits } from '~/utils/momentsLayout'

import SettingsItem from '../../components/SettingsItem.vue'
import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsItemSubgroup from '../../components/SettingsItemSubgroup.vue'
import SettingsSearchContainer from '../../components/SettingsSearchContainer.vue'
import SettingsSelectRow from '../../components/SettingsSelectRow.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'
import SettingsToggleTag from '../../components/SettingsToggleTag.vue'
import VideoPreviewOptions from '../../components/VideoPreviewOptions.vue'
import MomentFilterSettings from './MomentFilterSettings.vue'
import PinnedGroupsManager from './PinnedGroupsManager.vue'
import PinnedUsersManager from './PinnedUsersManager.vue'

const props = withDefaults(
  defineProps<{
    /** all: 完整动态设置页；bewly: 仅 Bewly 动态页与过滤；original: 仅原版动态页与过滤。 */
    scope?: 'all' | 'bewly' | 'original'
  }>(),
  {
    scope: 'all',
  },
)

const { t } = useI18n()
const { confirm: showConfirmDialog } = useConfirmDialog()

const showBewlySections = computed(
  () => props.scope !== 'original' && !settings.value.useOriginalBilibiliHomepage,
)
const showOriginalSections = computed(() => props.scope !== 'bewly')

const pluginComponentOptions = [
  {
    setting: 'momentsSidebarShowUserCard',
    labelKey: 'settings.moments_show_user_card',
    icon: 'i-tabler-user-square-rounded',
  },
  {
    setting: 'momentsSidebarShowPublish',
    labelKey: 'settings.moments_show_publish',
    icon: 'i-tabler-edit',
  },
  {
    setting: 'momentsSidebarShowLive',
    labelKey: 'settings.moments_show_live',
    icon: 'i-tabler-live-photo',
  },
  {
    setting: 'momentsSidebarShowHotSearch',
    labelKey: 'settings.moments_show_hot_search',
    icon: 'i-tabler-flame',
  },
  {
    setting: 'momentsShowUpList',
    labelKey: 'settings.moments_show_up_list',
    icon: 'i-tabler-users',
  },
  {
    setting: 'momentsShowPinnedUsers',
    labelKey: 'settings.moments_show_pinned_users',
    icon: 'i-tabler-pin',
  },
  {
    setting: 'momentsShowPinnedGroups',
    labelKey: 'settings.moments_show_pinned_groups',
    icon: 'i-tabler-folder',
  },
] as const

const originalComponentOptions = computed(() => [
  {
    setting: 'originalMomentsShowUserCard' as const,
    label: t('settings.original_moments_show_user_card'),
    labelKey: 'settings.original_moments_show_user_card',
    icon: 'i-tabler-user-square-rounded',
  },
  {
    setting: 'originalMomentsShowLiveList' as const,
    label: t('settings.original_moments_show_live_list'),
    labelKey: undefined,
    icon: 'i-tabler-live-photo',
  },
  {
    setting: 'originalMomentsShowCommunityCenter' as const,
    label: t('settings.original_moments_show_community_center'),
    labelKey: undefined,
    icon: 'i-tabler-layout-dashboard',
  },
  {
    setting: 'originalMomentsShowHotSearch' as const,
    label: t('settings.original_moments_show_hot_search'),
    labelKey: 'settings.original_moments_show_hot_search',
    icon: 'i-tabler-flame',
  },
  {
    setting: 'originalMomentsShowUpList' as const,
    label: t('settings.original_moments_show_up_list'),
    labelKey: undefined,
    icon: 'i-tabler-users',
  },
])

const presetOptions = computed(() =>
  momentsPresets.map((value) => ({
    value,
    label: t(`settings.moments_preset_${value}`),
  })),
)
const sizeOptions = computed(
  () =>
    [
      { key: 'sidebarWidth', label: t('settings.moments_sidebar_width') },
      { key: 'pageMaxWidth', label: t('settings.moments_page_max_width') },
    ] as const,
)
const spacingOptions = computed(
  () =>
    [
      { key: 'sectionGap', label: t('settings.moments_section_gap') },
      { key: 'cardColumnGap', label: t('settings.moments_card_column_gap') },
      { key: 'cardRowGap', label: t('settings.moments_card_row_gap') },
    ] as const,
)

const cardWidthOptions = computed(() => {
  const { min, max } = momentsSizeLimits.cardMaxWidth
  const step = 40
  const values = new Set(Array.from({ length: (max - min) / step + 1 }, (_, i) => min + i * step))
  const current = settings.value.momentsLayout.cardMaxWidth
  if (current) values.add(current)
  return [
    { label: t('settings.moments_size_auto'), value: 0 },
    ...Array.from(values)
      .sort((a, b) => a - b)
      .map((value) => ({ label: `${value} px`, value })),
  ]
})

const openModeOptions = computed(() => [
  {
    label: t('settings.moments_card_open_mode_opt.dialog'),
    value: 'dialog',
  },
  {
    label: t('settings.moments_card_open_mode_opt.new_tab'),
    value: 'newTab',
  },
  {
    label: t('settings.moments_card_open_mode_opt.background'),
    value: 'background',
  },
])

const videoCardOpenModeOptions = computed(() => [
  {
    label: t('settings.moments_video_card_open_mode_opt.inherit'),
    value: 'inherit',
  },
  {
    label: t('settings.link_opening_behavior_opt.current_tab'),
    value: 'currentTab',
  },
  {
    label: t('settings.moments_card_open_mode_opt.dialog'),
    value: 'dialog',
  },
  {
    label: t('settings.link_opening_behavior_opt.background'),
    value: 'background',
  },
  {
    label: t('settings.link_opening_behavior_opt.new_tab'),
    value: 'newTab',
  },
])

// 3、4 列未做适配，需确认后才展开
const moreGridColumnsUnlocked = ref(
  settings.value.momentsGridColumns === '3' || settings.value.momentsGridColumns === '4',
)

const gridColumnOptions = computed<{ label: string; value: MomentsGridColumns | 'more' }[]>(() => [
  { label: t('settings.moments_grid_columns_option', { count: 2 }), value: '2' },
  { label: t('settings.moments_grid_columns_option', { count: 1 }), value: '1' },
  ...(moreGridColumnsUnlocked.value
    ? [
        { label: t('settings.moments_grid_columns_option', { count: 3 }), value: '3' as const },
        { label: t('settings.moments_grid_columns_option', { count: 4 }), value: '4' as const },
      ]
    : [{ label: t('settings.moments_grid_columns_more'), value: 'more' as const }]),
])

async function selectGridColumns(value: MomentsGridColumns | 'more') {
  if (value !== 'more') {
    settings.value.momentsGridColumns = value
    return
  }
  if (
    await showConfirmDialog(t('settings.moments_grid_columns_more_confirm'), {
      title: t('settings.moments_grid_columns'),
    })
  )
    moreGridColumnsUnlocked.value = true
}

const momentsTabsPositionOptions = computed<{ label: string; value: TabsPosition }[]>(() => [
  { label: t('common.position.left'), value: 'left' },
  { label: t('common.position.center'), value: 'center' },
])
</script>

<template>
  <div>
    <template v-if="showBewlySections">
      <SettingsItemGroup
        :title="$t('settings.group_new_moments_page')"
        :desc="$t('settings.group_new_moments_page_desc')"
        warning-desc
      >
        <SettingsItem
          :title="$t('settings.moments_layout_preset')"
          :desc="$t('settings.moments_layout_preset_desc')"
          right-width="auto"
        >
          <Select
            v-model="settings.momentsLayout.preset"
            :aria-label="$t('settings.moments_layout_preset')"
            :options="presetOptions"
            w="180px"
          />
        </SettingsItem>
        <SettingsItem
          :title="$t('settings.moments_visible_components')"
          :desc="$t('settings.moments_visible_components_plugin_desc')"
        >
          <template #bottom>
            <SettingsSearchContainer
              class="moment-setting-tags"
              role="group"
              :aria-label="$t('settings.moments_visible_components')"
            >
              <SettingsToggleTag
                v-for="option in pluginComponentOptions"
                :key="option.setting"
                :model-value="settings[option.setting] ?? settings.momentsShowUpList"
                @update:model-value="settings[option.setting] = $event"
                :label="t(option.labelKey)"
                :icon="option.icon"
                :data-settings-key="option.labelKey"
                :search-key="option.labelKey"
                searchable
              />
            </SettingsSearchContainer>
          </template>
        </SettingsItem>
        <SettingsItem
          :title="$t('settings.moments_grid_columns')"
          :desc="$t('settings.moments_grid_columns_desc')"
          right-width="auto"
        >
          <Select
            :model-value="settings.momentsGridColumns"
            :aria-label="$t('settings.moments_grid_columns')"
            :options="gridColumnOptions"
            w="160px"
            @update:model-value="selectGridColumns"
          />
        </SettingsItem>
        <SettingsItem v-for="item in sizeOptions" :key="item.key" :title="item.label">
          <Slider
            v-model="settings.momentsLayout[item.key]"
            v-bind="momentsSizeLimits[item.key]"
            :aria-label="item.label"
            editable
            unit="px"
          />
        </SettingsItem>
        <SettingsItem :title="$t('settings.moments_card_max_width')" right-width="auto">
          <Select
            v-model="settings.momentsLayout.cardMaxWidth"
            :aria-label="$t('settings.moments_card_max_width')"
            :options="cardWidthOptions"
            w="160px"
          />
        </SettingsItem>
        <SettingsItemSubgroup
          :title="$t('settings.moments_layout_gap')"
          :desc="$t('settings.moments_layout_gap_desc')"
        >
          <SettingsItem v-for="item in spacingOptions" :key="item.key" :title="item.label">
            <Slider
              v-model="settings.momentsLayout[item.key]"
              v-bind="momentsSizeLimits[item.key]"
              :aria-label="item.label"
              editable
              unit="px"
            />
          </SettingsItem>
        </SettingsItemSubgroup>
        <SettingsItem :title="$t('settings.moments_tabs_position')" right-width="auto">
          <Select
            v-model="settings.momentsTabsPosition"
            :aria-label="$t('settings.moments_tabs_position')"
            :options="momentsTabsPositionOptions"
            w="160px"
          />
        </SettingsItem>
        <SettingsSwitch
          :title="$t('settings.moments_start_from_last_seen')"
          :desc="$t('settings.moments_start_from_last_seen_desc')"
          v-model="settings.momentsStartFromLastSeen"
        />
        <SettingsSwitch
          :title="$t('settings.moments_enable_live_preview')"
          v-model="settings.momentsEnableLivePreview"
        />
        <VideoPreviewOptions
          v-model="settings.momentsEnableVideoPreview"
          :title="$t('settings.moments_enable_video_preview')"
          :desc="$t('settings.moments_enable_video_preview_desc')"
          v-model:controls="settings.momentsEnableVideoControls"
          v-model:delayed="settings.momentsVideoPreviewDelayed"
          v-model:cover-only="settings.momentsOnlyCoverVideoPreview"
          v-model:swipe-seek="settings.momentsEnableVideoPreviewSwipeSeek"
        />
      </SettingsItemGroup>

      <SettingsItemGroup :title="$t('settings.moments_card_opening')">
        <SettingsSelectRow
          v-model="settings.momentsCardOpenMode"
          :title="$t('settings.moments_card_open_mode')"
          :label="$t('settings.moments_card_open_mode_label')"
          :desc="$t('settings.moments_card_open_mode_desc')"
          :options="openModeOptions"
        />
        <SettingsSelectRow
          v-model="settings.momentsVideoCardOpenMode"
          :title="$t('settings.moments_video_card_open_mode')"
          :label="$t('settings.moments_video_card_open_mode_label')"
          :desc="$t('settings.moments_video_card_open_mode_desc')"
          :options="videoCardOpenModeOptions"
        />
      </SettingsItemGroup>
    </template>

    <SettingsItemGroup
      v-if="showOriginalSections"
      :title="$t('settings.group_original_moments_page')"
    >
      <SettingsItem
        :title="$t('settings.moments_visible_components')"
        :desc="$t('settings.moments_visible_components_original_desc')"
      >
        <template #bottom>
          <SettingsSearchContainer
            class="moment-setting-tags"
            role="group"
            :aria-label="$t('settings.moments_visible_components')"
          >
            <SettingsToggleTag
              v-for="option in originalComponentOptions"
              :key="option.setting"
              v-model="settings[option.setting]"
              :label="option.label"
              :icon="option.icon"
              :data-settings-key="option.labelKey"
              :search-key="option.labelKey"
              searchable
            />
          </SettingsSearchContainer>
        </template>
      </SettingsItem>
      <SettingsSwitch
        :title="$t('settings.original_moments_show_fold_comments_button')"
        :desc="$t('settings.original_moments_show_fold_comments_button_desc')"
        v-model="settings.originalMomentsShowFoldCommentsButton"
      />
      <SettingsSwitch
        :title="$t('settings.original_moments_click_blank_to_fold_comments')"
        :desc="$t('settings.original_moments_click_blank_to_fold_comments_desc')"
        v-model="settings.originalMomentsClickBlankToFoldComments"
      />
    </SettingsItemGroup>

    <MomentFilterSettings>
      <SettingsSwitch
        v-if="showBewlySections"
        :title="$t('settings.moments_show_filter_entry')"
        :desc="$t('settings.moments_show_filter_entry_desc')"
        v-model="settings.momentsShowFilterEntry"
      />
      <SettingsSwitch
        v-if="showOriginalSections"
        :title="$t('settings.original_moments_use_bewly_filters')"
        :desc="$t('settings.original_moments_use_bewly_filters_desc')"
        v-model="settings.originalMomentsUseBewlyFilters"
      />
    </MomentFilterSettings>

    <template v-if="showBewlySections">
      <SettingsItemGroup
        :title="$t('settings.group_moments_pinned_groups')"
        :desc="$t('settings.group_moments_pinned_groups_desc')"
        icon="i-tabler-folders"
      >
        <SettingsItem :title="$t('settings.moments_pinned_groups')">
          <template #bottom>
            <PinnedGroupsManager />
          </template>
        </SettingsItem>
      </SettingsItemGroup>

      <SettingsItemGroup
        :title="$t('settings.group_moments_pinned_users')"
        :desc="$t('settings.group_moments_pinned_users_desc')"
        icon="i-tabler-pin-filled"
      >
        <SettingsItem :title="$t('settings.moments_pinned_users')">
          <template #bottom>
            <PinnedUsersManager />
          </template>
        </SettingsItem>
      </SettingsItemGroup>
    </template>
  </div>
</template>

<style scoped lang="scss">
.moment-setting-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-2);
}
</style>
