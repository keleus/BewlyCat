<script lang="ts" setup>
import { useI18n } from 'vue-i18n'

import Select from '~/components/Select.vue'
import { resolveSearchBarCharacterUrl, SEARCH_BAR_CHARACTERS } from '~/constants/imgs'
import { settings } from '~/logic'
import { visualSettings } from '~/logic/appearance'
import { shouldShowBewlyTopBar } from '~/utils/bilibiliTopBar'

import ChangeWallpaper from '../../components/ChangeWallpaper.vue'
import SettingsGrid from '../../components/SettingsGrid.vue'
import SettingsItem from '../../components/SettingsItem.vue'
import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'
import SearchResultControls from './SearchResultControls.vue'

const { t } = useI18n()

type SearchPageSettingsSection = 'logo' | 'search-bar' | 'search-results' | 'wallpaper'

const props = defineProps<{
  sections?: readonly SearchPageSettingsSection[]
  /** 隐藏与顶栏共用的搜索建议、搜索历史与热搜开关，只保留搜索页专属项。 */
  excludeSharedSearchBar?: boolean
}>()

function showSection(section: SearchPageSettingsSection) {
  return !props.sections || props.sections.includes(section)
}

const isBewlyPagesEnabled = computed(() => !settings.value.useOriginalBilibiliHomepage)
const isBewlyTopBarEnabled = computed(() =>
  shouldShowBewlyTopBar(
    settings.value.enableTopBarModule,
    settings.value.enableTopBar,
    settings.value.useOriginalBilibiliTopBar,
  ),
)
const showSharedSearchBar = computed(
  () => !props.excludeSharedSearchBar && (isBewlyPagesEnabled.value || isBewlyTopBarEnabled.value),
)
const showSearchBarSection = computed(
  () => showSection('search-bar') && (showSharedSearchBar.value || isBewlyPagesEnabled.value),
)

const logoColorOptions = computed(() => [
  { label: t('settings.logo_color_opt.theme_color'), value: 'themeColor' as const },
  { label: t('settings.logo_color_opt.white'), value: 'white' as const },
])

function changeSearchBarFocusCharacter(url: string) {
  settings.value.searchPageSearchBarFocusCharacter = url
}
</script>

<template>
  <div>
    <SettingsItemGroup
      v-if="showSection('search-bar') && showSearchBarSection"
      :title="$t('settings.group_search_bar')"
    >
      <template v-if="showSharedSearchBar">
        <SettingsSwitch
          :title="$t('settings.show_search_recommendation')"
          :desc="$t('settings.show_search_recommendation_desc')"
          v-model="settings.showSearchRecommendation"
        />

        <SettingsSwitch
          :title="$t('settings.enable_search_history')"
          :desc="$t('settings.enable_search_history_desc')"
          v-model="settings.enableSearchHistory"
        />

        <SettingsSwitch
          :title="$t('settings.show_hot_search_in_top_bar')"
          :desc="$t('settings.show_hot_search_in_top_bar_desc')"
          v-model="settings.showHotSearchInTopBar"
        />
      </template>

      <template v-if="isBewlyPagesEnabled">
        <SettingsGrid :label="$t('settings.search_focus_effects')">
          <SettingsSwitch
            :title="$t('settings.bg_darkens_when_the_search_bar_is_focused')"
            :label="$t('settings.bg_darkens_when_the_search_bar_is_focused_label')"
            v-model="settings.searchPageDarkenOnSearchFocus"
          />

          <SettingsSwitch
            :title="$t('settings.bg_blurs_when_the_search_bar_is_focused')"
            :label="$t('settings.bg_blurs_when_the_search_bar_is_focused_label')"
            v-model="settings.searchPageBlurredOnSearchFocus"
            performance-impact
          />
        </SettingsGrid>

        <SettingsItem :title="$t('settings.choose_search_bar_focused_character')">
          <template #bottom>
            <div grid="~ xl:cols-8 lg:cols-6 cols-5 gap-4">
              <picture
                class="bew-settings-option--lift"
                aspect-square
                bg="$bew-fill-1"
                rounded="$bew-radius"
                overflow-hidden
                un-border="4 transparent"
                cursor-pointer
                grid
                place-items-center
                :class="{ 'selected-wallpaper': settings.searchPageSearchBarFocusCharacter === '' }"
                @click="changeSearchBarFocusCharacter('')"
              >
                <div i-tabler:photo-off text="size-$bew-icon-size-xl $bew-text-3" />
              </picture>
              <Tooltip
                v-for="item in SEARCH_BAR_CHARACTERS"
                :key="item.url"
                placement="top"
                :content="item.name"
                aspect-square
              >
                <picture
                  class="bew-settings-option--lift"
                  aspect-square
                  bg="$bew-fill-1"
                  rounded="$bew-radius"
                  overflow-hidden
                  un-border="4 transparent"
                  w-full
                  :class="{
                    'selected-wallpaper':
                      resolveSearchBarCharacterUrl(settings.searchPageSearchBarFocusCharacter) ===
                      item.url,
                  }"
                  @click="changeSearchBarFocusCharacter(item.url)"
                >
                  <img :src="item.url" alt="" loading="lazy" w-full h-full object-contain />
                </picture>
              </Tooltip>
            </div>
          </template>
        </SettingsItem>
      </template>
    </SettingsItemGroup>

    <SettingsItemGroup
      v-if="showSection('search-results')"
      :title="$t('settings.group_search_results')"
    >
      <SearchResultControls />
    </SettingsItemGroup>

    <SettingsItemGroup
      v-if="isBewlyPagesEnabled && showSection('logo')"
      :title="$t('settings.group_logo')"
    >
      <SettingsItem :title="$t('settings.logo_color')" right-width="auto">
        <Select
          v-model="visualSettings.searchPageLogoColor"
          :aria-label="$t('settings.logo_color')"
          :options="logoColorOptions"
          w="160px"
        />
      </SettingsItem>

      <SettingsSwitch
        :title="$t('settings.enable_logo_glowing_effect')"
        v-model="visualSettings.searchPageLogoGlow"
      />

      <SettingsSwitch
        :title="$t('settings.logo_visibility')"
        v-model="settings.searchPageShowLogo"
      />
    </SettingsItemGroup>

    <ChangeWallpaper v-if="isBewlyPagesEnabled && showSection('wallpaper')" type="searchPage" />
  </div>
</template>

<style scoped lang="scss">
.selected-wallpaper {
  --uno: 'border-$bew-theme-color-60';
}
</style>
