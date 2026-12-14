<script setup lang="ts">
import {
  onClickOutside,
  onKeyStroke,
  useDebounceFn,
  useDocumentVisibility,
  useElementBounding,
  useMediaQuery,
} from '@vueuse/core'
import DOMPurify from 'dompurify'
import type { CSSProperties } from 'vue'
import { computed, inject, reactive, ref, shallowRef, watch } from 'vue'

import type { BewlyAppProvider } from '~/composables/useAppProvider'
import { resolveSearchBarCharacterUrl } from '~/constants/imgs'
import { AppPage } from '~/enums/appEnums'
import { settings } from '~/logic'
import api from '~/utils/api'
import { findLeafActiveElement } from '~/utils/element'
import { isHomePage } from '~/utils/main'
import {
  buildKeywordSearchUrl,
  navigateToPluginSearchResults,
  navigateToPluginSearchResultsInPlace,
  openSearchResults,
} from '~/utils/searchNavigation'

import type { HistoryItem, SuggestionItem, SuggestionResponse } from './searchHistoryProvider'
import {
  addSearchHistory,
  clearAllSearchHistory,
  getSearchHistory,
  removeSearchHistory,
} from './searchHistoryProvider'

// 热搜数据类型定义
interface HotSearchItem {
  keyword: string
  show_name: string
  icon: string
}

interface HotSearchResponse {
  code: number
  data: {
    trending: {
      list: HotSearchItem[]
    }
  }
}

// 搜索推荐数据类型定义
interface SearchRecommendationItem {
  seid: string
  id: number
  type: number
  show_name: string
  name: string
  goto_type: number
  goto_value: string
  url: string
}

interface SearchRecommendationResponse {
  code: number
  message: string
  ttl: number
  data: SearchRecommendationItem
}

type KeyboardSelectionMode = 'none' | 'suggestions' | 'history'

const props = defineProps<{
  darkenOnFocus?: boolean
  blurredOnFocus?: boolean
  focusedCharacter?: string
  showHotSearch?: boolean
  modelValue?: string
  searchBehavior?: 'navigate' | 'stay'
  topBarMode?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
  search: [value: string]
}>()

const resolvedFocusedCharacter = computed(() =>
  resolveSearchBarCharacterUrl(props.focusedCharacter ?? ''),
)

const searchWrapRef = ref<HTMLElement>()
// The search box sits in the fixed top bar, so page scrolling never moves it.
// The default capturing scroll listener re-read its rect on every scroll event
// of the feed, forcing a layout each time.
const {
  left: searchWrapLeft,
  top: searchWrapTop,
  update: updateSearchWrapBounds,
} = useElementBounding(searchWrapRef, {
  windowScroll: false,
  updateTiming: 'next-frame',
})
const keywordRef = ref<HTMLInputElement>()
const isFocus = ref<boolean>(false)
const keyword = ref<string>(props.modelValue ?? '')
const suggestions = reactive<SuggestionItem[]>([])
const selectedIndex = ref<number>(-1)
const keyboardSelectionMode = ref<KeyboardSelectionMode>('none')
const originalKeywordBeforeKeyboardSelection = ref<string>(keyword.value)
const searchHistory = shallowRef<HistoryItem[]>([])
// 热搜相关状态
const hotSearchList = ref<HotSearchItem[]>([])
const isLoadingHotSearch = ref<boolean>(false)
// 搜索推荐相关状态
const searchRecommendation = ref<SearchRecommendationItem | null>(null)
const isLoadingSearchRecommendation = ref<boolean>(false)
const documentVisibility = useDocumentVisibility()
const isNarrowLayout = useMediaQuery('(max-width: 767px)')

const searchMode = computed(() => props.searchBehavior ?? 'navigate')
const isInPlaceSearch = computed(() => searchMode.value === 'stay')
const visibleHotSearchList = computed(() => {
  const limit = props.topBarMode && isNarrowLayout.value ? 5 : 10
  return hotSearchList.value.slice(0, limit)
})
const narrowTopBarPopupStyle = computed<CSSProperties | undefined>(() => {
  if (!props.topBarMode || !isNarrowLayout.value) return undefined

  return {
    position: 'absolute',
    top: `calc(var(--bew-top-bar-height) + var(--b-search-popup-gap, 4px) - ${searchWrapTop.value}px)`,
    right: 'auto',
    left: `calc(8px - ${searchWrapLeft.value}px)`,
    width: 'calc(100vw - 16px)',
    maxHeight:
      'calc(100dvh - var(--bew-top-bar-height) - var(--b-search-popup-gap, 4px) - var(--bew-space-2))',
    marginTop: '0',
  }
})
const visibleKeyboardSelectionMode = computed<KeyboardSelectionMode>(() => {
  if (isFocus.value && keyword.value.trim().length > 0 && suggestions.length !== 0)
    return 'suggestions'
  if (isFocus.value && keyword.value.length === 0 && searchHistory.value.length !== 0)
    return 'history'
  return 'none'
})
const shouldShowSearchDropdown = computed(() => {
  if (!isFocus.value) return false

  const hasHotSearch =
    (props.showHotSearch ?? settings.value.showHotSearchInTopBar) && hotSearchList.value.length > 0
  const hasSearchHistory = searchHistory.value.length !== 0
  if (!hasHotSearch && !hasSearchHistory) return false

  return keyword.value.length === 0 || keyboardSelectionMode.value === 'history'
})

// 计算 placeholder 显示文本
const placeholderText = computed(() => {
  if (settings.value.showSearchRecommendation && searchRecommendation.value) {
    return searchRecommendation.value.show_name || searchRecommendation.value.name
  }
  return ''
})

// 尝试获取 BEWLY_APP（在首页时可用）
const bewlyApp = inject<BewlyAppProvider | undefined>('BEWLY_APP', undefined)

watch(
  () => props.modelValue,
  (value) => {
    const next = value ?? ''
    if (next !== keyword.value) {
      resetKeyboardSelection()
      keyword.value = next

      if (isFocus.value) queueSearchSuggestions(next)
      else invalidateSearchSuggestions()
    }
  },
)

watch(keyword, (value) => {
  if (selectedIndex.value === -1) originalKeywordBeforeKeyboardSelection.value = value

  if (value !== (props.modelValue ?? '')) emit('update:modelValue', value)
})

watch(isFocus, async (focus) => {
  if (props.darkenOnFocus && bewlyApp) bewlyApp.searchFocusOverlayActive.value = focus

  // 延后加载搜索历史
  if (focus) {
    try {
      if (settings.value.enableSearchHistory) {
        searchHistory.value = await getSearchHistory()
      } else {
        searchHistory.value = []
      }
    } catch (error) {
      console.error('Failed to load search history:', error)
      searchHistory.value = []
    }
    // 加载热搜数据
    if (props.showHotSearch ?? settings.value.showHotSearchInTopBar) {
      try {
        await loadHotSearchData()
      } catch (error) {
        console.error('Failed to load hot search list:', error)
      }
    }
  }
})

function dismissSearchFocus() {
  isFocus.value = false
  resetKeyboardSelection()
  const activeElement = findLeafActiveElement(document)
  if (activeElement instanceof HTMLElement && searchWrapRef.value?.contains(activeElement)) {
    activeElement.blur()
  }
}

// 点击外部关闭搜索框
onClickOutside(searchWrapRef, dismissSearchFocus)

// 加载热搜数据
async function loadHotSearchData() {
  if (isLoadingHotSearch.value) return

  try {
    isLoadingHotSearch.value = true
    const res: HotSearchResponse = await api.search.getHotSearchList({ limit: 10 })
    if (res && res.code === 0) {
      hotSearchList.value = res.data.trending.list.slice(0, 10)
    }
  } catch (error) {
    console.error('Failed to load hot search data:', error)
  } finally {
    isLoadingHotSearch.value = false
  }
}

// 加载搜索推荐数据
async function loadSearchRecommendation() {
  if (isLoadingSearchRecommendation.value) return

  try {
    isLoadingSearchRecommendation.value = true
    const res: SearchRecommendationResponse = await api.search.getDefaultSearchRecommendation()
    if (res && res.code === 0 && settings.value.showSearchRecommendation) {
      searchRecommendation.value = res.data
    }
  } catch (error) {
    console.error('Failed to load search recommendation:', error)
  } finally {
    isLoadingSearchRecommendation.value = false
  }
}

// 定时更新搜索推荐的定时器
let recommendationTimer: ReturnType<typeof setInterval> | null = null

// 初始化搜索推荐（组件挂载时调用）
function initSearchRecommendation() {
  cleanupRecommendationTimer()
  if (!settings.value.showSearchRecommendation || documentVisibility.value !== 'visible') return

  // 立即加载一次
  loadSearchRecommendation()

  // 仅可见标签页定时更新；后台缓存负责多个搜索框和标签页之间的请求去重。
  recommendationTimer = setInterval(
    () => {
      if (settings.value.showSearchRecommendation && documentVisibility.value === 'visible') {
        loadSearchRecommendation()
      }
    },
    10 * 60 * 1000,
  ) // 10分钟
}

// 清理定时器
function cleanupRecommendationTimer() {
  if (recommendationTimer) {
    clearInterval(recommendationTimer)
    recommendationTimer = null
  }
}

// 标签页重新可见时从后台获取最新缓存，隐藏时停止刷新。
watch([() => settings.value.showSearchRecommendation, documentVisibility], ([enabled]) => {
  if (enabled) {
    initSearchRecommendation()
  } else {
    cleanupRecommendationTimer()
    searchRecommendation.value = null
  }
})

// 监听搜索历史设置变化
watch(
  () => settings.value.enableSearchHistory,
  async (enabled, wasEnabled) => {
    if (wasEnabled === true && enabled === false) {
      await clearAllSearchHistory()
      searchHistory.value = []
    }
  },
)

// 组件挂载时初始化
onMounted(() => {
  if (settings.value.showSearchRecommendation) {
    initSearchRecommendation()
  }
})

// 组件卸载时清理定时器
onBeforeUnmount(() => {
  if (props.darkenOnFocus && bewlyApp) bewlyApp.searchFocusOverlayActive.value = false

  cleanupRecommendationTimer()
})

onKeyStroke('/', (e: KeyboardEvent) => {
  // Reference: https://github.com/polywock/globalSpeed/blob/3705ac836402b324550caf92aa65075b2f2347c6/src/contentScript/ConfigSync.ts#L94
  const target = e.target as HTMLElement
  const ignoreTagNames = ['INPUT', 'TEXTAREA']
  if (target && (ignoreTagNames.includes(target.tagName) || target.isContentEditable)) return

  const activeElement = findLeafActiveElement(document) as HTMLElement | undefined
  if (activeElement && target !== activeElement) {
    if (ignoreTagNames.includes(activeElement.tagName) || activeElement.isContentEditable) return
  }

  e.preventDefault()
  keywordRef.value?.focus()
})
onKeyStroke(
  'Escape',
  (e: KeyboardEvent) => {
    e.preventDefault()
    keywordRef.value?.blur()
    isFocus.value = false
    resetKeyboardSelection()
  },
  { target: keywordRef },
)

let suggestionRequestGeneration = 0
let resolvedSuggestionTerm = ''

function invalidateSearchSuggestions() {
  suggestionRequestGeneration++
  resolvedSuggestionTerm = ''
  suggestions.length = 0
}

async function loadSearchSuggestions(term: string, generation: number) {
  // A queued request may already be obsolete before the debounce expires.
  if (generation !== suggestionRequestGeneration || keyword.value.trim() !== term) return

  try {
    const res: SuggestionResponse = await api.search.getSearchSuggestion({ term })

    // Only the response for the current input may update the list. Without this
    // guard, a slower request for a shorter term can overwrite newer highlights.
    if (generation !== suggestionRequestGeneration || keyword.value.trim() !== term) return

    if (!res || res.code !== 0) {
      resolvedSuggestionTerm = ''
      return
    }

    const nextSuggestions = Array.isArray(res.result?.tag) ? res.result.tag : []
    suggestions.splice(0, suggestions.length, ...nextSuggestions)
    resolvedSuggestionTerm = term
  } catch (error) {
    if (generation === suggestionRequestGeneration) {
      resolvedSuggestionTerm = ''
      suggestions.length = 0
    }
    console.error('Failed to load search suggestions:', error)
  }
}

const requestSearchSuggestions = useDebounceFn((term: string, generation: number) => {
  void loadSearchSuggestions(term, generation)
}, 200)

function queueSearchSuggestions(value: string) {
  const term = value.trim()
  if (!term) {
    invalidateSearchSuggestions()
    return
  }

  if (term === resolvedSuggestionTerm && suggestions.length > 0) return

  const generation = ++suggestionRequestGeneration
  resolvedSuggestionTerm = ''
  suggestions.length = 0
  requestSearchSuggestions(term, generation)
}

function handleNativeInput(event: Event) {
  const value = (event.target as HTMLInputElement).value
  resetKeyboardSelection()
  keyword.value = value

  if ((event as InputEvent).isComposing) {
    invalidateSearchSuggestions()
    return
  }

  queueSearchSuggestions(value)
}

function handleCompositionEnd(event: CompositionEvent) {
  const value = (event.target as HTMLInputElement).value
  keyword.value = value
  queueSearchSuggestions(value)
}

function handleInputFocus() {
  isFocus.value = true
  updateSearchWrapBounds()
  queueSearchSuggestions(keyword.value)
}

function buildKeywordHref(keyword: string) {
  return buildKeywordSearchUrl(keyword)
}

// 从URL中提取搜索关键词
function extractKeywordFromUrl(url: string): string {
  try {
    const urlObj = new URL(url)
    return urlObj.searchParams.get('keyword') || ''
  } catch {
    return ''
  }
}

async function navigateToSearchResultPage(rawKeyword: string) {
  let normalized = (rawKeyword || keyword.value).trim()

  // 如果输入为空且启用了搜索推荐，使用推荐的搜索词
  if (!normalized && settings.value.showSearchRecommendation && searchRecommendation.value) {
    normalized = extractKeywordFromUrl(searchRecommendation.value.url)
  }

  if (!normalized) return

  if (settings.value.enableSearchHistory) {
    const searchItem = {
      value: normalized,
      timestamp: Number(new Date()),
    }
    try {
      searchHistory.value = await addSearchHistory(searchItem)
    } catch (error) {
      console.error('Failed to add search history:', error)
    }
  }

  // 如果是就地搜索模式，则 emit 事件（这是组件级别的行为设置）
  if (isInPlaceSearch.value) {
    emit('search', normalized)
    isFocus.value = false
    resetKeyboardSelection()
    return
  }

  // 插件搜索结果页的顶栏始终原地更新结果；其他入口遵循「搜索栏链接打开行为」。
  const isSearchResultsTopBar =
    props.topBarMode && isHomePage() && bewlyApp?.activatedPage.value === AppPage.SearchResults
  const didNavigate = isSearchResultsTopBar
    ? navigateToPluginSearchResults(normalized)
    : navigateToPluginSearchResultsInPlace(normalized)

  if (didNavigate) {
    emit('search', normalized)
    isFocus.value = false
    resetKeyboardSelection()
    return
  }

  openSearchResults(normalized)
  resetKeyboardSelection()
}

function handleKeywordLinkClick(value: string, event: MouseEvent) {
  // 始终阻止默认行为，使用 navigateToSearchResultPage 来处理所有情况
  event.preventDefault()
  event.stopPropagation()
  void navigateToSearchResultPage(value)
}

async function handleDelete(value: string) {
  searchHistory.value = await removeSearchHistory(value)
}

function getKeyboardSelectionItems(mode: KeyboardSelectionMode) {
  if (mode === 'suggestions') return suggestions.map((item) => item.value)
  if (mode === 'history') return searchHistory.value.map((item) => item.value)
  return []
}

function resetKeyboardSelection(options: { restoreKeyword?: boolean } = {}) {
  const { restoreKeyword = false } = options
  const originalKeyword = originalKeywordBeforeKeyboardSelection.value

  selectedIndex.value = -1
  keyboardSelectionMode.value = 'none'

  if (restoreKeyword) keyword.value = originalKeyword
}

function getKeyboardSelectionContext() {
  const mode =
    selectedIndex.value === -1 ? visibleKeyboardSelectionMode.value : keyboardSelectionMode.value

  if (mode === 'none') return null

  const items = getKeyboardSelectionItems(mode)
  if (items.length === 0) {
    resetKeyboardSelection()
    return null
  }

  if (selectedIndex.value === -1) originalKeywordBeforeKeyboardSelection.value = keyword.value

  keyboardSelectionMode.value = mode
  return { items, mode }
}

function handleKeyUp(e: KeyboardEvent) {
  // Skip the key event triggered by IME
  if (e.isComposing) return

  const context = getKeyboardSelectionContext()
  if (!context || selectedIndex.value === -1) return

  if (selectedIndex.value === 0) {
    resetKeyboardSelection({ restoreKeyword: true })
    return
  }

  selectedIndex.value--
  keyword.value = context.items[selectedIndex.value]
}

function handleKeyDown(e: KeyboardEvent) {
  // Skip the key event triggered by IME
  if (e.isComposing) return

  const context = getKeyboardSelectionContext()
  if (!context) return

  if (selectedIndex.value >= context.items.length - 1) {
    selectedIndex.value = context.items.length - 1
    keyword.value = context.items[selectedIndex.value]
    return
  }

  selectedIndex.value++
  keyword.value = context.items[selectedIndex.value]
}

function handleKeyEnter(e: KeyboardEvent) {
  if (!e.shiftKey && e.key === 'Enter' && !e.isComposing) {
    e.preventDefault()
    navigateToSearchResultPage(keyword.value)
  }
}

async function handleClearSearchHistory() {
  await clearAllSearchHistory()
  searchHistory.value = []
}

function handleFocusOut(event: FocusEvent) {
  const nextTarget = event.relatedTarget as HTMLElement | null
  if (nextTarget && searchWrapRef.value?.contains(nextTarget)) return

  isFocus.value = false
  resetKeyboardSelection()
}

function handleClearKeyword() {
  resetKeyboardSelection()
  keyword.value = ''
  invalidateSearchSuggestions()
}
</script>

<template>
  <div
    id="search-wrap"
    ref="searchWrapRef"
    :class="{ 'search-wrap--top-bar': topBarMode }"
    w="full"
    max-w="550px"
    pos="relative"
    @focusout="handleFocusOut"
  >
    <div
      v-if="!darkenOnFocus && isFocus"
      pos="fixed top-0 left-0"
      w="full"
      h="full"
      content="~"
      @click="dismissSearchFocus"
    />
    <Transition name="mask">
      <div
        v-if="darkenOnFocus && isFocus"
        pos="fixed top-0 left-0"
        w-full
        h-full
        bg="black opacity-60"
        @click="dismissSearchFocus"
      />
    </Transition>

    <div
      v-if="blurredOnFocus"
      pos="fixed top-0 left-0"
      w-full
      h-full
      duration-500
      pointer-events-none
      ease-out
      :style="{
        backdropFilter: isFocus ? 'blur(15px)' : 'blur(0)',
      }"
    />

    <form
      class="search-bar group"
      :class="isFocus ? 'focus' : ''"
      role="search"
      autocomplete="off"
      flex="~ items-center"
      pos="relative"
      h-inherit
      @submit.prevent
    >
      <Transition name="focus-character">
        <img
          v-show="resolvedFocusedCharacter && isFocus"
          :src="resolvedFocusedCharacter"
          class="focus-character-image"
          width="100"
          object-contain
        />
      </Transition>

      <input
        ref="keywordRef"
        :aria-label="$t('common.search')"
        :aria-activedescendant="
          keyboardSelectionMode === 'suggestions' && selectedIndex >= 0
            ? `search-suggestion-${selectedIndex}`
            : undefined
        "
        :aria-controls="suggestions.length > 0 ? 'search-suggestion' : undefined"
        :aria-expanded="isFocus && suggestions.length > 0"
        aria-autocomplete="list"
        role="combobox"
        :value="keyword"
        :placeholder="placeholderText"
        autocomplete="off"
        autocapitalize="off"
        autocorrect="off"
        class="group"
        enterkeyhint="search"
        name="bewly-search-input"
        p="l-6 r-18 y-3"
        h-inherit
        spellcheck="false"
        type="search"
        un-border="1 solid $bew-border-color"
        @focus="handleInputFocus"
        @input="handleNativeInput"
        @compositionend="handleCompositionEnd"
        @keydown.enter.stop="handleKeyEnter"
        @keyup.up.stop.passive="handleKeyUp"
        @keyup.down.stop.passive="handleKeyDown"
        @keydown.stop="() => {}"
      />
      <button
        v-if="isFocus && keyword"
        type="button"
        pos="absolute right-12"
        bg="$bew-fill-1 hover:$bew-fill-2"
        text="xs"
        rounded="$bew-radius-half"
        p-1
        flex="~ items-center justify-between"
        @click="handleClearKeyword"
      >
        <div i-ic-baseline-clear shrink-0 />
      </button>

      <button
        type="button"
        class="search-submit-btn"
        p-2
        rounded-full
        text="lg leading-0"
        border-none
        pos="absolute right-6px"
        @click="navigateToSearchResultPage(keyword)"
      >
        <div i-tabler:search block align-middle />
      </button>
    </form>

    <Transition name="result-list">
      <div
        v-if="shouldShowSearchDropdown"
        id="search-dropdown"
        class="bew-popover-surface"
        :style="narrowTopBarPopupStyle"
      >
        <!-- 热搜区块 -->
        <div
          v-if="(showHotSearch ?? settings.showHotSearchInTopBar) && hotSearchList.length > 0"
          class="hot-search-section"
        >
          <div class="title p-2 pb-0">
            <span>{{ $t('search_bar.hot_search_title') }}</span>
          </div>

          <div class="hot-search-container p-2 grid grid-cols-2 gap-x-4 gap-y-1">
            <ALink
              v-for="(item, index) in visibleHotSearchList"
              :key="item.keyword"
              :href="buildKeywordHref(item.keyword)"
              type="searchBar"
              :custom-click-event="true"
              class="hot-search-item cursor-pointer duration-300"
              flex
              items-center
              gap-2
              p="x-2 y-1"
              @click="handleKeywordLinkClick(item.keyword, $event)"
            >
              <span
                class="index"
                :class="{
                  'top-1': index === 0,
                  'top-2': index === 1,
                  'top-3': index === 2,
                  normal: index > 2,
                }"
              >
                {{ index + 1 }}
              </span>
              <span class="keyword" text="base $bew-text-1" truncate flex-1>{{
                item.show_name
              }}</span>
              <img
                v-if="item.icon && !item.icon.includes('.gif')"
                :src="item.icon"
                class="hot-search-icon"
                w-4
                h-4
                object-contain
                alt=""
              />
            </ALink>
          </div>
        </div>

        <!-- 分割线 -->
        <div
          v-if="
            (showHotSearch ?? settings.showHotSearchInTopBar) &&
            hotSearchList.length > 0 &&
            searchHistory.length > 0
          "
          class="divider"
          mx-2
          my-1
          h-px
          bg="$bew-border-color"
        />

        <!-- 搜索历史区块 -->
        <div v-if="searchHistory.length !== 0" class="history-section">
          <div class="title p-2 pb-0 flex justify-between">
            <span>{{ $t('search_bar.history_title') }}</span>
            <button
              class="rounded-2 duration-300 pointer-events-auto cursor-pointer"
              hover="text-$bew-theme-color"
              text="base $bew-text-2"
              @click="handleClearSearchHistory"
            >
              {{ $t('search_bar.clear_history') }}
            </button>
          </div>

          <div class="history-item-container p2 flex flex-wrap gap-x-3 gap-y-3">
            <ALink
              v-for="(item, index) in searchHistory"
              :key="item.timestamp"
              :href="buildKeywordHref(item.value)"
              type="searchBar"
              :custom-click-event="true"
              class="history-item group"
              :class="{ active: keyboardSelectionMode === 'history' && selectedIndex === index }"
              flex
              justify-between
              items-center
              @click="handleKeywordLinkClick(item.value, $event)"
            >
              <span> {{ item.value }}</span>
              <button
                rounded-full
                duration-300
                pointer-events-auto
                cursor-pointer
                p-1
                text="xs $bew-text-2 hover:white"
                leading-0
                bg="$bew-fill-2 hover:$bew-theme-color"
                pos="absolute top-0 right-0"
                scale-80
                opacity-0
                group-hover:opacity-100
                @mousedown.prevent
                @click.stop.prevent="handleDelete(item.value)"
              >
                <div i-ic-baseline-clear />
              </button>
            </ALink>
          </div>
        </div>
      </div>
    </Transition>

    <Transition name="result-list">
      <div
        v-if="isFocus && suggestions.length !== 0 && keyword.length > 0"
        id="search-suggestion"
        role="listbox"
        class="bew-popover-surface bew-menu bew-menu__list"
        :style="narrowTopBarPopupStyle"
      >
        <div
          v-for="(item, index) in suggestions"
          :id="`search-suggestion-${index}`"
          :key="item.value"
          role="option"
          :aria-selected="keyboardSelectionMode === 'suggestions' && selectedIndex === index"
          class="bew-menu__item"
          @click="navigateToSearchResultPage(item.value)"
        >
          <span class="bew-menu__label" v-html="DOMPurify.sanitize(item.name)" />
        </div>
      </div>
    </Transition>
  </div>
</template>

<style lang="scss" scoped>
::v-deep(.suggest_high_light) {
  --uno: 'text-$bew-theme-color not-italic';
}

.result-list-enter-active,
.result-list-leave-active {
  transition:
    opacity var(--bew-duration-moderate) var(--bew-ease-in-out),
    transform var(--bew-duration-moderate) var(--bew-ease-in-out);
}

.result-list-enter-from,
.result-list-leave-to {
  --uno: 'transform translate-y-4 opacity-0 scale-95';
}

.focus-character-enter-active,
.focus-character-leave-active {
  transition:
    opacity var(--bew-duration-moderate) var(--bew-ease-in-out),
    transform var(--bew-duration-moderate) var(--bew-ease-in-out);
}

.focus-character-enter-from,
.focus-character-leave-to {
  --uno: 'transform translate-y-6 opacity-0';
}

.mask-enter-active,
.mask-leave-active {
  transition: opacity var(--bew-duration-moderate) var(--bew-ease-in-out);
}

.mask-enter-from,
.mask-leave-to {
  --uno: 'opacity-0';
}

.mask-enter-to,
.mask-leave-from {
  --uno: 'opacity-100';
}

#search-wrap {
  min-width: 0;
  max-width: var(--b-search-bar-max-width, 550px);
  height: var(--b-search-bar-height, var(--bew-top-bar-primary-control-height, 46px));

  --b-search-bar-normal-color: var(--bew-content);
  --b-search-bar-hover-color: var(--bew-content-hover);
  --b-search-bar-focus-color: var(--bew-content-hover);

  --b-search-bar-normal-icon-color: var(--bew-text-1);
  --b-search-bar-hover-icon-color: var(--bew-theme-color);
  --b-search-bar-focus-icon-color: var(--bew-theme-color);

  --b-search-bar-normal-text-color: var(--bew-text-1);
  --b-search-bar-hover-text-color: var(--bew-text-1);
  --b-search-bar-focus-text-color: var(--bew-text-1);
  --b-search-bar-normal-placeholder-color: var(--bew-text-3);
  --b-search-bar-hover-placeholder-color: var(--bew-text-3);
  --b-search-bar-focus-placeholder-color: var(--bew-text-3);

  @mixin card-content {
    --uno: 'text-base outline-none w-full bg-$b-search-bar-normal-color border-1 border-$bew-border-color';
    --uno: 'shadow-[var(--bew-shadow-2),var(--bew-shadow-edge-glow-1)]';
    // --b-search-bar-glass 由外部（如顶栏的 slide-out 过渡）覆盖为恒等滤镜，
    // 让玻璃与透明度动画同步渐变，避免 Chromium 丢弃 backdrop-filter 造成饱和度跳变
    backdrop-filter: var(--b-search-bar-glass, var(--bew-filter-glass-1));
  }

  .search-bar {
    .focus-character-image {
      position: absolute;
      right: 0;
      bottom: var(--bew-space-10);
      pointer-events: none;
      z-index: 0;
    }

    > button {
      z-index: 2;
    }

    input {
      @include card-content;
      appearance: none;

      &[type='search']::-webkit-search-cancel-button,
      &[type='search']::-webkit-search-decoration,
      &[type='search']::-webkit-search-results-button,
      &[type='search']::-webkit-search-results-decoration {
        -webkit-appearance: none;
        appearance: none;
        display: none;
      }

      color: var(--b-search-bar-normal-text-color);
      min-width: 0;
      position: relative;
      z-index: 1;
      border-radius: var(
        --b-search-bar-radius,
        calc(var(--b-search-bar-height, var(--bew-top-bar-primary-control-height, 46px)) / 2)
      );
      transition:
        background-color var(--bew-duration-normal) var(--bew-ease-standard),
        color var(--bew-duration-normal) var(--bew-ease-standard),
        opacity var(--bew-duration-normal) var(--bew-ease-standard),
        box-shadow var(--bew-duration-normal) var(--bew-ease-standard),
        backdrop-filter var(--bew-duration-moderate) var(--bew-ease-standard),
        border-radius var(--bew-duration-moderate) var(--bew-ease-standard);

      &::placeholder {
        color: var(--b-search-bar-normal-placeholder-color);
        opacity: 1;
        transition: color var(--bew-duration-normal) var(--bew-ease-standard);
      }

      &:focus {
        --uno: 'bg-$b-search-bar-focus-color';
      }
    }

    &:hover:not(:focus-within) input {
      color: var(--b-search-bar-hover-text-color);
      background: var(--b-search-bar-hover-color);

      &::placeholder {
        color: var(--b-search-bar-hover-placeholder-color);
      }
    }

    &:focus-within input {
      color: var(--b-search-bar-focus-text-color);

      &::placeholder {
        color: var(--b-search-bar-focus-placeholder-color);
      }
    }

    &.focus input {
      border-color: var(--bew-theme-color);
      border-radius: var(--bew-radius);
      box-shadow: var(--bew-search-focus-shadow);
    }

    .search-submit-btn {
      position: absolute;
      color: var(--b-search-bar-normal-icon-color);
      background: transparent;
      isolation: isolate;
      transition:
        color 280ms ease,
        background-color var(--bew-duration-normal) var(--bew-ease-standard);

      &::before {
        content: var(--bew-search-submit-glow, '');
        position: absolute;
        left: 50%;
        top: 50%;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        pointer-events: none;
        z-index: 0;
        background: var(--bew-theme-color);
        filter: blur(4px);
        opacity: 0;
        transform: translate(-50%, -50%) scale(0.25);
        transition:
          transform 420ms cubic-bezier(0.22, 1, 0.36, 1),
          opacity 320ms ease;
      }

      > * {
        position: relative;
        z-index: 1;
      }
    }

    &:hover .search-submit-btn,
    &:focus-within .search-submit-btn,
    .search-submit-btn:hover,
    .search-submit-btn:focus-visible {
      color: var(--b-search-bar-hover-icon-color, var(--bew-theme-color));
      background-color: var(--bew-search-submit-hover-bg, transparent);

      &::before {
        opacity: 0.4;
        transform: translate(-50%, -50%) scale(1.1);
      }
    }
  }

  #search-dropdown,
  #search-suggestion {
    --uno: 'outline-none w-full mt-2 absolute max-h-420px important-overflow-y-auto';
    overscroll-behavior: contain;
    z-index: 1000;
  }

  #search-dropdown {
    --uno: 'text-base p-2 hover:block';

    .title {
      --uno: 'text-lg font-500';
    }

    .hot-search-section {
      .hot-search-container {
        .hot-search-item {
          --uno: 'relative cursor-pointer duration-300';
          border-radius: var(--bew-interactive-radius);
          transition: background-color var(--bew-duration-normal) var(--bew-ease-standard);

          .hot-search-icon {
            object-fit: contain;
            display: inline-block;
            height: 16px;
            width: auto;
            max-width: 24px;
            vertical-align: baseline;
            flex-shrink: 0;
            position: relative;
            z-index: inherit;
            margin: 0;
            padding: 0;
            border: none;
            background: none;
          }

          .index {
            --uno: 'text-xs min-w-4 text-center';
            font-weight: var(--bew-font-weight-bold);

            &.top-1 {
              --uno: 'text-red-500';
            }

            &.top-2 {
              --uno: 'text-orange-500';
            }

            &.top-3 {
              --uno: 'text-yellow-500';
            }

            &.normal {
              --uno: 'text-$bew-text-3';
            }
          }

          .keyword {
            --uno: 'text-base truncate flex-1';
          }

          &:hover,
          &:focus-visible {
            background-color: var(--bew-fill-2);
          }
        }
      }
    }

    .divider {
      --uno: 'mx-2 my-1 h-px bg-$bew-border-color';
    }

    .history-section {
      .history-item-container {
        .history-item {
          --uno: 'relative cursor-pointer duration-300';
          --uno: 'py-2 px-6 bg-$bew-fill-1 hover:bg-$bew-theme-color-20 hover:text-$bew-theme-color rounded-$bew-radius-half';

          &.active {
            background: var(--bew-theme-color-10);
            color: var(--bew-theme-color);
          }
        }
      }
    }
  }

  &.search-wrap--flat-top-bar {
    --b-search-bar-max-width: 100%;
    --b-search-bar-height: 38px;
    --b-search-bar-radius: var(--bew-popover-surface-radius);
    --b-search-bar-border-color: transparent;
    --b-search-bar-normal-color: var(--bew-fill-1);
    --b-search-bar-hover-color: var(--bew-fill-2);
    --b-search-bar-focus-color: var(--bew-top-bar-search-focus);
    --b-search-bar-normal-icon-color: var(--bew-top-bar-ink);
    --b-search-bar-hover-icon-color: var(--bew-top-bar-ink);
    --b-search-bar-normal-text-color: var(--bew-top-bar-ink);
    --b-search-bar-normal-placeholder-color: color-mix(
      in oklab,
      var(--bew-top-bar-ink, var(--bew-text-2)),
      transparent 35%
    );
    --b-search-bar-hover-placeholder-color: var(--bew-text-2);
    --b-search-bar-focus-placeholder-color: var(--bew-text-2);
    --b-search-popup-gap: var(--bew-space-2);
    --bew-search-submit-hover-bg: transparent;

    .search-bar input {
      padding-block: 0;
      padding-left: var(--bew-space-4);
      font-size: var(--bew-font-size-body);
    }

    .search-bar.focus input,
    .search-bar input:focus-visible {
      border-color: var(--bew-theme-color-80);
      border-radius: var(--b-search-bar-radius);
      box-shadow: none;
    }

    .search-submit-btn {
      display: grid;
      place-items: center;
      right: var(--bew-space-1);
      width: 30px;
      height: 30px;
      padding: 0;
      font-size: var(--bew-control-icon-size);

      &:hover,
      &:focus-visible {
        background-color: var(--bew-fill-2);
        color: var(--bew-text-1);
      }
    }

    // 下拉面板与顶栏底边留出同样的间距，窄屏由定位逻辑对齐视口。
    #search-dropdown,
    #search-suggestion {
      margin-top: calc(
        (var(--bew-top-bar-height) - var(--b-search-bar-height)) / 2 + var(--b-search-popup-gap)
      );
    }
  }

  &.search-wrap--top-bar {
    // 顶栏已承担背景模糊，控件再叠 backdrop-filter 会多占合成层。
    --b-search-bar-glass: none;

    @media (max-width: 767px) {
      #search-dropdown,
      #search-suggestion {
        max-height: calc(100dvh - var(--bew-top-bar-height) - 12px);
      }

      #search-dropdown .hot-search-container {
        grid-template-columns: minmax(0, 1fr);
      }
    }
  }
}
</style>
