<script lang="ts" setup>
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'
import draggable from 'vuedraggable'

import AppAuthorizationDialog from '~/components/AppAuthorizationDialog.vue'
import Button from '~/components/Button.vue'
import Select from '~/components/Select.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { HomeSubPage } from '~/contentScripts/views/Home/types'
import { appAuthTokens, settings } from '~/logic'
import type { RecommendationModeOption, Settings, TabsPosition } from '~/logic/storage'
import { MIN_RECOMMENDATION_MODE_SWITCHER_OPTIONS } from '~/logic/storage'
import { useMainStore } from '~/stores/mainStore'
import { hasValidAppAuthTokens, revokeAccessKey } from '~/utils/authProvider'
import type { RuleFilter } from '~/utils/recommendationFilters'
import { numericFilterFields, ruleFilters } from '~/utils/recommendationFilters'
import {
  applyRecommendationModeOption,
  createRecommendationModeOptions,
  getRecommendationModeOption,
} from '~/utils/recommendationMode'

import SettingsGrid from '../../components/SettingsGrid.vue'
import SettingsItem from '../../components/SettingsItem.vue'
import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'
import SettingsToggleTag from '../../components/SettingsToggleTag.vue'
import FilterRuleEditor from './components/FilterRuleEditor.vue'
import NumericFilterCell from './components/NumericFilterCell.vue'
import type { HomeSettingsSection } from './sections'
import { resolveOrderedHomeSettingsSections } from './sections'

const mainStore = useMainStore()
const { t } = useI18n()
const toast = useToast()

const props = defineProps<{
  sections?: readonly HomeSettingsSection[]
}>()

const orderedSections = computed(() => resolveOrderedHomeSettingsSections(props.sections))

const recommendationModeOptions = computed(() => createRecommendationModeOptions(t))
const recommendationModeOption = computed({
  get: () => getRecommendationModeOption(),
  set: (option) => applyRecommendationModeOption(option),
})

const recommendationModeOptionIcons: Record<RecommendationModeOption, string> = {
  web: 'i-tabler-world',
  webNoCookie: 'i-tabler-spy',
  appSingle: 'i-tabler-layout-list',
  appDouble: 'i-tabler-layout-grid',
}

function getRecommendationModeLabel(mode: RecommendationModeOption) {
  return recommendationModeOptions.value.find((option) => option.value === mode)?.label ?? mode
}

function handleToggleRecommendationModeSwitcherOption(
  item: Settings['recommendationModeSwitcherOptions'][number],
  visible: boolean,
) {
  if (
    !visible &&
    settings.value.recommendationModeSwitcherOptions.filter((option) => option.visible).length <=
      MIN_RECOMMENDATION_MODE_SWITCHER_OPTIONS
  )
    return
  item.visible = visible
}

const followingUploaderSortOptions = computed<
  { label: string; value: Settings['followingUploaderSort'] }[]
>(() => [
  { label: t('settings.following_sort_updated'), value: 'updated' },
  { label: t('settings.following_sort_group'), value: 'group' },
  { label: t('settings.following_sort_group_aggregate'), value: 'groupAggregate' },
])

const homeTabsPositionOptions = computed<{ label: string; value: TabsPosition }[]>(() => [
  { label: t('common.position.left'), value: 'left' },
  { label: t('common.position.center'), value: 'center' },
])

const showQRCodeDialog = ref<boolean>(false)
const { openSettings } = useBewlyApp()

// 搜索页模式与搜索页共用同一组设置，跳到搜索页设置修改，不在这里再嵌一份。
function openSearchPageSettings() {
  openSettings({
    menu: 'BewlyPages',
    secondaryPage: 'search',
    targetTitleKey: 'settings.plugin.search',
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const appAccessToken = computed(() => appAuthTokens.value.accessToken)

function handleRecommendationModeChange(option: RecommendationModeOption) {
  if ((option === 'appSingle' || option === 'appDouble') && !hasValidAppAuthTokens())
    handleAuthorize()
}

function handleAuthorize() {
  showQRCodeDialog.value = true
}

function handleRevoke() {
  revokeAccessKey()
}

function handleCloseQRCodeDialog() {
  showQRCodeDialog.value = false
}

function handleExport(rule: RuleFilter) {
  const filters = settings.value[rule.listKey]
  const jsonString = JSON.stringify(filters, null, 2) // Pretty print JSON
  const blob = new Blob([jsonString], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `filter-by-${rule.type}.json`
  a.click()
  URL.revokeObjectURL(url)
}

function handleImport(rule: RuleFilter) {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.json'
  input.onchange = async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0]
    if (!file) return

    try {
      const fileContent = await file.text()
      const importedFilters: unknown = JSON.parse(fileContent)

      if (
        !Array.isArray(importedFilters) ||
        !importedFilters.every(
          (filter) =>
            isRecord(filter) &&
            typeof filter.keyword === 'string' &&
            typeof filter.remark === 'string' &&
            filter.keyword.trim() !== '',
        )
      ) {
        throw new Error('Invalid file format')
      }

      const normalized = importedFilters.map((filter) => ({
        keyword: filter.keyword.trim(),
        remark: filter.remark.trim(),
      }))

      if (new Set(normalized.map((item) => item.keyword)).size !== normalized.length) {
        toast.warning(t('settings.filter_item_already_exist'))
        return
      }
      if (!normalized.length || !settings.value[rule.listKey].length)
        settings.value[rule.enabledKey] = normalized.length > 0
      settings.value[rule.listKey] = normalized
    } catch {
      toast.error(t('settings.filter_import_failed'))
    } finally {
      input.remove()
    }
  }
  input.click()
}

const ruleExpanded = reactive({ title: false, user: false })
function resetHomeTabs() {
  settings.value.homePageTabVisibilityList = mainStore.homeTabs.map((tab) => {
    return {
      page: tab.page,
      visible: tab.page !== HomeSubPage.Precious,
    }
  })
}

function getHomeTabLabel(page: HomeSubPage) {
  return t(mainStore.homeTabs.find((tab) => tab.page === page)?.i18nKey ?? '')
}

function handleToggleHomeTab(tab: Settings['homePageTabVisibilityList'][number], visible: boolean) {
  // 至少保留一个可见标签
  if (
    !visible &&
    settings.value.homePageTabVisibilityList.filter((item) => item.visible).length <= 1
  )
    return
  tab.visible = visible
}
</script>

<template>
  <div>
    <template v-for="section in orderedSections" :key="section">
      <SettingsItemGroup
        v-if="section === 'search-page-mode'"
        :title="$t('settings.group_search_page_mode')"
      >
        <SettingsSwitch
          :title="$t('settings.use_search_page_mode')"
          v-model="settings.useSearchPageModeOnHomePage"
        />
        <template v-if="settings.useSearchPageModeOnHomePage">
          <SettingsItem
            :title="$t('settings.settings_shared_with_the_search_page')"
            right-width="auto"
          >
            <Button type="secondary" center @click="openSearchPageSettings">
              {{ $t('settings.btn.open_settings') }}
            </Button>
          </SettingsItem>

          <SettingsSwitch
            :title="$t('settings.search_page_mode_wallpaper_fixed')"
            v-model="settings.searchPageModeWallpaperFixed"
          />
        </template>
      </SettingsItemGroup>

      <SettingsItemGroup
        v-else-if="section === 'home-tabs'"
        :title="$t('settings.group_home_tabs')"
      >
        <SettingsItem
          :title="$t('settings.home_tabs_adjustment')"
          :desc="$t('settings.home_tabs_adjustment_desc')"
          right-width="auto"
        >
          <template #title>
            <div flex="~ wrap gap-x-4 gap-y-1 items-center">
              {{ $t('settings.home_tabs_adjustment') }}
              <Button size="small" type="secondary" @click="resetHomeTabs">
                <template #left>
                  <i class="bew-control-icon i-mingcute:back-line" aria-hidden="true" />
                </template>
                {{ $t('common.operation.reset') }}
              </Button>
            </div>
          </template>

          <template #bottom>
            <draggable
              :fallback-tolerance="4"
              v-model="settings.homePageTabVisibilityList"
              item-key="page"
              class="settings-draggable-tags"
              :force-fallback="true"
              role="group"
              :aria-label="$t('settings.home_tabs_adjustment')"
            >
              <template #item="{ element }">
                <SettingsToggleTag
                  sortable
                  :model-value="element.visible"
                  :label="getHomeTabLabel(element.page)"
                  @update:model-value="handleToggleHomeTab(element, $event)"
                />
              </template>
            </draggable>
          </template>
        </SettingsItem>
        <SettingsItem :title="$t('settings.home_tabs_position')" right-width="auto">
          <Select
            v-model="settings.homeTabsPosition"
            :aria-label="$t('settings.home_tabs_position')"
            :options="homeTabsPositionOptions"
            w="160px"
          />
        </SettingsItem>
        <SettingsSwitch
          :title="$t('settings.fixed_home_tabs_on_home_page')"
          v-model="settings.fixedHomeTabsOnHomePage"
        />
        <SettingsSwitch
          :title="$t('settings.enable_grid_layout_switcher')"
          v-model="settings.enableGridLayoutSwitcher"
        />
      </SettingsItemGroup>

      <SettingsItemGroup
        v-else-if="section === 'recommendation-mode'"
        :title="$t('settings.group_recommendation_mode')"
      >
        <SettingsItem :title="$t('settings.recommendation_mode')" right-width="auto">
          <template #desc>
            <p>{{ $t('settings.recommendation_mode_desc') }}</p>
          </template>
          <Select
            v-model="recommendationModeOption"
            :aria-label="$t('settings.recommendation_mode')"
            :options="recommendationModeOptions"
            w="160px"
            @change="handleRecommendationModeChange"
          />
        </SettingsItem>

        <SettingsSwitch
          :title="$t('settings.show_recommendation_mode_switcher')"
          :desc="$t('settings.show_recommendation_mode_switcher_desc')"
          v-model="settings.showRecommendationModeSwitcher"
        />

        <SettingsItem
          v-if="settings.showRecommendationModeSwitcher"
          :title="$t('settings.recommendation_mode_switcher_options')"
          :desc="$t('settings.recommendation_mode_switcher_options_desc')"
        >
          <template #bottom>
            <draggable
              :fallback-tolerance="4"
              v-model="settings.recommendationModeSwitcherOptions"
              item-key="mode"
              class="settings-draggable-tags"
              :force-fallback="true"
              role="group"
              :aria-label="$t('settings.recommendation_mode_switcher_options')"
            >
              <template #item="{ element }">
                <SettingsToggleTag
                  sortable
                  :model-value="element.visible"
                  :label="getRecommendationModeLabel(element.mode)"
                  :icon="recommendationModeOptionIcons[element.mode as RecommendationModeOption]"
                  @update:model-value="
                    handleToggleRecommendationModeSwitcherOption(element, $event)
                  "
                />
              </template>
            </draggable>
          </template>
        </SettingsItem>

        <SettingsSwitch
          v-if="settings.recommendationMode === 'webNoCookie'"
          :title="$t('settings.remember_no_cookie_recommendation_state')"
          :desc="$t('settings.remember_no_cookie_recommendation_state_desc')"
          v-model="settings.rememberNoCookieRecommendationState"
        />

        <SettingsItem
          v-if="settings.recommendationMode === 'app'"
          :title="$t('settings.authorize_app')"
          right-width="auto"
        >
          <template #desc>
            {{ $t('settings.authorize_app_desc') }}
            <br />
            <a
              href="https://github.com/indefined/UserScripts/tree/master/bilibiliHome#%E6%8E%88%E6%9D%83%E8%AF%B4%E6%98%8E"
              target="_blank"
              color="$bew-theme-color"
              >{{ $t('settings.authorize_app_more_info_access_key') }}</a
            >
          </template>

          <div w-full>
            <Button v-if="!appAccessToken" type="primary" center @click="handleAuthorize">
              {{ $t('settings.btn.authorize') }}...
            </Button>
            <Button
              v-else
              type="secondary"
              center
              style="--b-button-text-color: var(--bew-error-color)"
              @click="handleRevoke"
            >
              {{ $t('settings.btn.revoke') }}
            </Button>
          </div>
        </SettingsItem>

        <SettingsSwitch
          :title="$t('settings.auto_switch_recommendation_mode')"
          :desc="$t('settings.auto_switch_recommendation_mode_desc')"
          v-model="settings.autoSwitchRecommendationMode"
        />

        <SettingsSwitch
          :title="$t('settings.preserve_for_you_state')"
          :desc="$t('settings.preserve_for_you_state_desc')"
          v-model="settings.preserveForYouState"
        />
      </SettingsItemGroup>

      <SettingsItemGroup
        v-else-if="section === 'immersive-mode'"
        :title="$t('settings.group_immersive_mode')"
      >
        <SettingsSwitch
          :title="$t('settings.show_immersive_mode_entry')"
          :desc="$t('settings.show_immersive_mode_entry_desc')"
          v-model="settings.showImmersiveModeEntry"
        />

        <template v-if="settings.showImmersiveModeEntry">
          <SettingsGrid :label="$t('settings.immersive_navigation')">
            <SettingsSwitch
              :title="$t('settings.immersive_wheel_switch')"
              :help="$t('settings.immersive_wheel_switch_desc')"
              v-model="settings.immersiveWheelSwitch"
            />

            <SettingsSwitch
              :title="$t('settings.immersive_keyboard_switch')"
              :help="$t('settings.immersive_keyboard_switch_desc')"
              v-model="settings.immersiveKeyboardSwitch"
            />
          </SettingsGrid>

          <SettingsGrid :label="$t('settings.immersive_playback')">
            <SettingsSwitch
              :title="$t('settings.immersive_auto_play')"
              :help="$t('settings.immersive_auto_play_desc')"
              v-model="settings.immersiveAutoPlay"
            />

            <SettingsSwitch
              :title="$t('settings.immersive_auto_next')"
              :help="$t('settings.immersive_auto_next_desc')"
              v-model="settings.immersiveAutoNext"
            />
          </SettingsGrid>

          <SettingsSwitch
            :title="$t('settings.immersive_preload_next')"
            :desc="$t('settings.immersive_preload_next_desc')"
            v-model="settings.immersivePreloadNext"
          />
        </template>
      </SettingsItemGroup>

      <SettingsItemGroup
        v-else-if="section === 'recommendation-filters'"
        :title="$t('settings.group_recommendation_filters')"
        :desc="$t('settings.group_recommendation_filters_desc')"
      >
        <SettingsSwitch
          v-model="settings.showRecommendationFilterEntry"
          :title="$t('settings.show_recommendation_filter_entry')"
          :desc="$t('settings.show_recommendation_filter_entry_desc')"
        />

        <SettingsGrid>
          <SettingsSwitch
            v-model="settings.disableFilterForFollowedUser"
            :title="$t('settings.disable_filters_for_followed_users')"
            :label="$t('settings.disable_filters_for_followed_users_label')"
          />
          <SettingsSwitch
            v-model="settings.filterOutVerticalVideos"
            :title="$t('settings.filter_out_vertical_videos')"
            :label="$t('home.recommendation_filter.vertical_videos')"
            :hint="$t('settings.filter_app_only')"
          />
          <NumericFilterCell
            v-for="field in numericFilterFields"
            :key="field.enabledKey"
            :field="field"
          />
        </SettingsGrid>

        <SettingsSwitch
          v-for="rule in ruleFilters"
          :key="rule.type"
          :model-value="!!settings[rule.listKey].length && settings[rule.enabledKey]"
          :disabled="!settings[rule.listKey].length"
          @update:model-value="settings[rule.enabledKey] = $event"
          @settings-locate="ruleExpanded[rule.type] = true"
          :title="$t(rule.titleKey)"
          :hint="
            $t('home.recommendation_filter.rule_count', { count: settings[rule.listKey].length })
          "
        >
          <template #actions>
            <Button
              size="small"
              type="tertiary"
              :aria-expanded="ruleExpanded[rule.type]"
              @click="ruleExpanded[rule.type] = !ruleExpanded[rule.type]"
            >
              {{
                ruleExpanded[rule.type]
                  ? $t('settings.filter_collapse')
                  : $t('home.recommendation_filter.manage')
              }}
              <template #right>
                <i
                  class="bew-control-icon"
                  :class="ruleExpanded[rule.type] ? 'i-tabler-chevron-up' : 'i-tabler-chevron-down'"
                  aria-hidden="true"
                />
              </template>
            </Button>
          </template>
          <template v-if="ruleExpanded[rule.type]" #bottom>
            <div class="filter-rule-desc" v-html="$t(rule.descKey)" />
            <FilterRuleEditor
              :rule="rule"
              @import="handleImport(rule)"
              @export="handleExport(rule)"
            />
          </template>
        </SettingsSwitch>

        <SettingsSwitch
          v-model="settings.showRecommendationFilterRiskWarning"
          :title="$t('settings.show_recommendation_filter_risk_warning')"
          :desc="$t('settings.show_recommendation_filter_risk_warning_desc')"
          icon="i-tabler-alert-triangle"
          warning
        />
      </SettingsItemGroup>

      <SettingsItemGroup
        v-else-if="section === 'following'"
        :title="$t('settings.group_following')"
        :desc="$t('settings.group_following_desc')"
      >
        <SettingsSwitch
          :title="$t('settings.use_following_new_layout')"
          :desc="$t('settings.use_following_new_layout_desc')"
          v-model="settings.useFollowingNewLayout"
        />
        <SettingsItem :title="$t('settings.following_sort')" right-width="auto">
          <Select
            v-model="settings.followingUploaderSort"
            :aria-label="$t('settings.following_sort')"
            :options="followingUploaderSortOptions"
            w="180px"
          />
        </SettingsItem>
        <SettingsSwitch
          :title="$t('settings.following_tab_show_livestreaming_videos')"
          v-model="settings.followingTabShowLivestreamingVideos"
        />
        <SettingsSwitch
          :title="$t('settings.following_filter_charging_videos')"
          :desc="$t('settings.following_filter_charging_videos_desc')"
          v-model="settings.followingFilterChargingVideos"
        />
        <SettingsSwitch
          :title="$t('settings.following_filter_dynamic_videos')"
          :desc="$t('settings.following_filter_dynamic_videos_desc')"
          v-model="settings.followingFilterDynamicVideos"
        />
      </SettingsItemGroup>

      <SettingsItemGroup v-else-if="section === 'live'" :title="$t('settings.group_live')">
        <SettingsSwitch
          :title="$t('settings.show_recommended_live')"
          :desc="$t('settings.show_recommended_live_desc')"
          v-model="settings.showRecommendedLive"
        />
      </SettingsItemGroup>
    </template>

    <AppAuthorizationDialog v-if="showQRCodeDialog" @close="handleCloseQRCodeDialog" />
  </div>
</template>

<style lang="scss" scoped>
// 可拖拽排序的开关标签列表。使用 Sortable 的 fallback 拖拽：Firefox 不会在 <button> 上触发
// 原生 dragstart，且 fallback 会在拖动结束后拦截随之而来的 click，避免误切换可见性。
.settings-draggable-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-2);
}

.filter-rule-desc {
  overflow-wrap: anywhere;
  margin-bottom: var(--bew-space-2);
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
}
</style>
