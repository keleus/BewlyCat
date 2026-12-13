<script setup lang="ts">
import { storeToRefs } from 'pinia'
import type { ComponentPublicInstance, Ref } from 'vue'

import Empty from '~/components/Empty.vue'
import Loading from '~/components/Loading.vue'
import { getTopBarPopViewAllHref } from '~/components/TopBar/composables/useTopBarInteraction'
import WatchLaterCoverButton from '~/components/WatchLaterCoverButton.vue'
import { useOptimizedScroll } from '~/composables/useOptimizedScroll'
import { settings } from '~/logic'
import { useTopBarStore } from '~/stores/topBarStore'
import api from '~/utils/api'
import { localizeBilibiliUrl } from '~/utils/bilibiliLocale'
import {
  calcCurrentTime,
  formatUnixDate,
  formatUnixDateTime,
  isValidUnixTimestamp,
} from '~/utils/dataFormatter'
import { rememberDefaultFavoriteFolderId } from '~/utils/favoriteFolderUrl'
import { getUserID, removeHttpFromUrl, scrollToTop } from '~/utils/main'

import type { FavoriteCategory, FavoriteResource } from '../../types'
import PopMediaCard from './PopMediaCard.vue'

const emit = defineEmits<{ viewAllClick: [event: MouseEvent] }>()

const favoriteCategories = reactive<Array<FavoriteCategory>>([])
const favoriteResources = reactive<Array<FavoriteResource>>([])

const activatedMediaId = ref<number>(0)
const activatedFavoriteTitle = ref<string>()
// 页码只在请求成功后推进，失败重试仍请求同一页。
const currentPageNum = ref(0)
const resourcesMediaId = ref<number>()
const failedResourcesPage = ref<number>()
const isReplacingResources = ref(false)
const resourceListBlocked = computed(
  () => isReplacingResources.value || resourcesMediaId.value !== activatedMediaId.value,
)

const isLoading = ref<boolean>(false)
// when noMoreContent is true, the user can't scroll down to load more content
const noMoreContent = ref<boolean>(false)
const favoriteVideosWrap = ref<HTMLElement>() as Ref<HTMLElement>
const topBarStore = useTopBarStore()
const { favoriteStateVersion } = storeToRefs(topBarStore)
const categoryLabelElements = new Map<number, HTMLElement>()
const categoryMarqueeStyles = reactive<Record<number, Record<string, string>>>({})
let favoriteDataRequestVersion = 0
let favoriteResourcesRequestVersion = 0
let categoryLabelResizeObserver: ResizeObserver | undefined

const viewAllUrl = computed((): string => {
  return getTopBarPopViewAllHref(
    'favorites',
    `//space.bilibili.com/${getUserID()}/favlist?fid=${activatedMediaId.value}&ftype=create`,
  )
})

const playAllUrl = computed((): string => {
  return localizeBilibiliUrl(`https://www.bilibili.com/list/ml${activatedMediaId.value}`)
})

watch(activatedMediaId, (newId, oldId) => {
  if (newId === oldId) return

  if (favoriteVideosWrap.value) scrollToTop(favoriteVideosWrap.value)

  currentPageNum.value = 0
  noMoreContent.value = false
  if (!newId) return
  void getFavoriteResources(true, true)
})

watch(favoriteStateVersion, () => {
  void refreshFavoriteData()
})

onMounted(() => {
  categoryLabelResizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const element = entry.target as HTMLElement
      const categoryId = Number(element.dataset.categoryId)
      updateCategoryMarquee(categoryId, element)
    }
  })
  categoryLabelElements.forEach((element) => categoryLabelResizeObserver?.observe(element))
  initData()
})

onBeforeUnmount(() => categoryLabelResizeObserver?.disconnect())

function updateCategoryMarquee(categoryId: number, element: HTMLElement) {
  const textElement = element.querySelector<HTMLElement>('.favorite-category-label__text')
  if (!textElement) return

  const overflowDistance = Math.ceil(textElement.scrollWidth - element.clientWidth)
  if (overflowDistance <= 1) {
    delete categoryMarqueeStyles[categoryId]
    return
  }

  const duration = Math.min(12, Math.max(4, overflowDistance / 24 + 3))
  categoryMarqueeStyles[categoryId] = {
    '--favorite-category-marquee-distance': `-${overflowDistance}px`,
    '--favorite-category-marquee-duration': `${duration}s`,
  }
}

function setCategoryLabelRef(
  element: Element | ComponentPublicInstance | null,
  categoryId: number,
) {
  const previousElement = categoryLabelElements.get(categoryId)
  if (previousElement && previousElement !== element)
    categoryLabelResizeObserver?.unobserve(previousElement)

  if (!(element instanceof HTMLElement)) {
    categoryLabelElements.delete(categoryId)
    delete categoryMarqueeStyles[categoryId]
    return
  }

  categoryLabelElements.set(categoryId, element)
  categoryLabelResizeObserver?.observe(element)
}

// 使用 useOptimizedScroll 处理滚动加载
function handleReachBottom() {
  if (
    isLoading.value ||
    failedResourcesPage.value ||
    resourceListBlocked.value ||
    noMoreContent.value ||
    favoriteResources.length === 0
  ) {
    return
  }

  if (activatedMediaId.value) {
    void getFavoriteResources()
  }
}

useOptimizedScroll(
  favoriteVideosWrap,
  { onReachBottom: handleReachBottom },
  { bottomThreshold: 400, throttleDelay: 100 },
)

async function initData() {
  await refreshFavoriteData()
}

async function refreshFavoriteData() {
  const requestVersion = ++favoriteDataRequestVersion
  await getFavoriteCategories(requestVersion)
  if (requestVersion !== favoriteDataRequestVersion) return

  // 等待分类请求期间用户可能切换，始终保留此刻的选择。
  const category =
    favoriteCategories.find((item) => item.id === activatedMediaId.value) || favoriteCategories[0]
  if (!category) {
    activatedMediaId.value = 0
    activatedFavoriteTitle.value = undefined
    favoriteResources.length = 0
    resourcesMediaId.value = undefined
    failedResourcesPage.value = undefined
    currentPageNum.value = 0
    favoriteResourcesRequestVersion++
    isLoading.value = false
    isReplacingResources.value = false
    return
  }

  if (activatedMediaId.value === category.id) {
    activatedFavoriteTitle.value = category.title
    refreshFavoriteResources()
  } else {
    changeCategory(category)
  }
}

async function getFavoriteCategories(requestVersion?: number) {
  const uid = getUserID()
  await api.favorite
    .getFavoriteCategories({
      up_mid: uid,
    })
    .then((res) => {
      if (requestVersion !== undefined && requestVersion !== favoriteDataRequestVersion) return

      if (res.code === 0) {
        favoriteCategories.length = 0
        favoriteCategories.push(...res.data.list)
        rememberDefaultFavoriteFolderId(uid, res.data.list)
      }
    })
}

/**
 * Get favorite video resources
 */
async function getFavoriteResources(force = false, replace = false) {
  if (!activatedMediaId.value || (isLoading.value && !force)) return
  // 只有当前收藏夹首屏成功后，才允许向其追加分页数据。
  if (!replace && resourcesMediaId.value !== activatedMediaId.value) return

  const requestVersion = ++favoriteResourcesRequestVersion
  const mediaId = activatedMediaId.value
  const pageNum = replace ? 1 : currentPageNum.value + 1
  isLoading.value = true
  isReplacingResources.value = replace
  failedResourcesPage.value = undefined

  try {
    const res = await api.favorite.getFavoriteResources({
      media_id: mediaId,
      pn: pageNum,
      keyword: '',
    })

    if (requestVersion !== favoriteResourcesRequestVersion || mediaId !== activatedMediaId.value)
      return

    const { code, data } = res
    if (code !== 0) throw new Error(`加载收藏夹失败（code: ${code}）`)
    // 检查是否还有更多内容
    if (data && 'has_more' in data && !data.has_more) {
      noMoreContent.value = true
    } else {
      noMoreContent.value = false
    }

    const medias =
      data && 'medias' in data && Array.isArray(data.medias)
        ? data.medias.filter((m: any) => m != null)
        : []

    // 刷新时保留旧卡片，等新数据到达后再原子替换，避免 Pop 闪烁。
    if (replace) {
      favoriteResources.splice(0, favoriteResources.length, ...medias)
      resourcesMediaId.value = mediaId
    } else if (medias.length > 0) {
      favoriteResources.push(...medias)
    }

    currentPageNum.value = pageNum
    if (medias.length === 0) {
      // 如果没有数据返回，也标记为没有更多内容
      noMoreContent.value = true
    }
  } catch (error) {
    if (requestVersion !== favoriteResourcesRequestVersion || mediaId !== activatedMediaId.value)
      return
    failedResourcesPage.value = pageNum
    // 切换失败后不再展示上一收藏夹内容；同一收藏夹翻页/刷新失败保留已加载项。
    if (resourcesMediaId.value !== mediaId) {
      favoriteResources.length = 0
      resourcesMediaId.value = undefined
    }
    console.error('Failed to load favorite resources:', error)
  } finally {
    if (requestVersion === favoriteResourcesRequestVersion) {
      isLoading.value = false
      isReplacingResources.value = false
    }
  }
}

function refreshFavoriteResources() {
  void getFavoriteResources(true, true)
}

function retryFavoriteResources() {
  void getFavoriteResources(false, failedResourcesPage.value === 1)
}

function changeCategory(categoryItem: FavoriteCategory) {
  activatedMediaId.value = categoryItem.id
  activatedFavoriteTitle.value = categoryItem.title
}

function isMusic(item: FavoriteResource) {
  return item.link.includes('bilibili://music')
}

defineExpose({
  refreshFavoriteData,
  refreshFavoriteResources,
})
</script>

<template>
  <div
    h="[calc(100vh-100px)]"
    max-h-500px
    overflow="hidden"
    bg="$bew-elevated"
    w="450px"
    pos="relative"
    shadow="[var(--bew-shadow-edge-glow-1),var(--bew-shadow-3)]"
    border="1 $bew-border-color"
    class="favorites-pop bew-popover"
    flex="~ col"
  >
    <!-- top bar -->
    <header flex="~" items-center justify-between p="x-6 y-5" w="full">
      <h3 cursor="pointer" font-600 @click="scrollToTop(favoriteVideosWrap)">
        {{ activatedFavoriteTitle }}
      </h3>

      <div flex="~ gap-4">
        <ALink
          :href="playAllUrl"
          type="topBar"
          class="bew-top-bar-pop-action"
          flex="~"
          items="center"
        >
          <span text="sm">{{ $t('common.play_all') }}</span>
        </ALink>
        <ALink
          :href="viewAllUrl"
          type="topBar"
          :custom-click-event="
            settings.openTopBarItemsInBewly && !settings.useOriginalBilibiliHomepage
          "
          class="bew-top-bar-pop-action"
          flex="~"
          items="center"
          @click="(event: MouseEvent) => emit('viewAllClick', event)"
        >
          <span text="sm">{{ $t('common.view_all') }}</span>
        </ALink>
      </div>
    </header>

    <main flex="~" flex-1 min-h-0>
      <aside w="140px" h-full overflow="y-auto" flex="shrink-0" p="2">
        <ul flex="~ col gap-1">
          <li v-for="item in favoriteCategories" :key="item.id">
            <button
              type="button"
              class="favorite-category-item"
              :class="{ 'activated-category': activatedMediaId === item.id }"
              :aria-current="activatedMediaId === item.id ? 'true' : undefined"
              @click="changeCategory(item)"
            >
              <span
                :ref="(element) => setCategoryLabelRef(element, item.id)"
                class="favorite-category-label"
                :data-category-id="item.id"
                :title="item.title"
              >
                <span
                  class="favorite-category-label__text"
                  :class="{
                    'is-marquee': activatedMediaId === item.id && !!categoryMarqueeStyles[item.id],
                  }"
                  :style="categoryMarqueeStyles[item.id]"
                >
                  {{ item.title }}
                </span>
              </span>
            </button>
          </li>
        </ul>
      </aside>

      <!-- Favorite videos wrapper -->
      <div
        ref="favoriteVideosWrap"
        :aria-busy="isLoading"
        flex="~ col gap-2 1"
        overflow="y-auto"
        p="r-3"
        pos="relative"
        h-full
      >
        <!-- loading -->
        <Loading
          v-if="isLoading && (favoriteResources.length === 0 || isReplacingResources)"
          pos="absolute top-0 left-0"
          :bg="favoriteResources.length === 0 ? '$bew-content' : undefined"
          z="1"
          w="full"
          h="full"
          flex="~"
          items="center"
          rounded="$bew-panel-radius"
        />

        <!-- empty -->
        <Empty
          v-if="!isLoading && !failedResourcesPage && favoriteResources.length === 0"
          w="full"
          h="full"
        />

        <!-- favorites -->
        <TransitionGroup
          name="list"
          tag="div"
          flex="~ col gap-2"
          :inert="resourceListBlocked || undefined"
          :aria-hidden="resourcesMediaId !== activatedMediaId || undefined"
          :class="{ 'favorites-resources-replacing': isReplacingResources }"
        >
          <ALink
            v-for="item in favoriteResources"
            :key="item.id"
            :href="
              isMusic(item)
                ? `https://www.bilibili.com/audio/au${item.id}`
                : localizeBilibiliUrl(`//www.bilibili.com/video/${item.bvid}`)
            "
            type="topBar"
            block
            hover:bg="$bew-fill-2"
            m="last:b-4"
            p="2"
            class="group bew-content-card bew-cover-action-focus-host"
            transition="colors"
            duration-200
          >
            <PopMediaCard
              :title="item.title"
              :cover="`${removeHttpFromUrl(item.cover)}@256w_144h_1c`"
              :author-name="item.upper.name"
              :author-href="`https://space.bilibili.com/${item.upper.mid}`"
              narrow
              cover-class="bew-cover-action-host"
            >
              <!-- 仅视频稿件(type 2)显示稍后再看；音频/合集不支持 -->
              <template #coverTopRight>
                <WatchLaterCoverButton
                  :target="item.type === 2 ? { aid: item.id, bvid: item.bvid } : undefined"
                  size="sm"
                  tooltip-placement="left"
                />
              </template>
              <template #coverOverlay>
                <div
                  pos="absolute bottom-0 right-0"
                  bg="black opacity-60"
                  m="1"
                  p="x-2 y-1"
                  text="white xs"
                  rounded-full
                >
                  {{ calcCurrentTime(item.duration) }}
                </div>
              </template>
              <template v-if="isValidUnixTimestamp(item.fav_time)" #meta>
                <p
                  class="bew-top-bar-media-meta favorite-pop-meta"
                  :title="$t('favorites.favorited_on', { date: formatUnixDateTime(item.fav_time) })"
                >
                  <time :datetime="new Date(item.fav_time * 1000).toISOString()">
                    {{ $t('favorites.favorited_on', { date: formatUnixDate(item.fav_time) }) }}
                  </time>
                </p>
              </template>
            </PopMediaCard>
          </ALink>
        </TransitionGroup>

        <div
          v-if="!isLoading && failedResourcesPage"
          role="status"
          flex="~ col items-center gap-2"
          p="y-4"
        >
          <span>{{ $t('common.load_failed') }}</span>
          <Button type="secondary" size="small" @click="retryFavoriteResources">
            {{ $t('common.operation.refresh') }}
          </Button>
        </div>

        <!-- loading -->
        <Transition name="fade">
          <Loading
            v-if="isLoading && favoriteResources.length !== 0 && !isReplacingResources"
            m="b-4"
          />
        </Transition>
      </div>
    </main>
  </div>
</template>

<style lang="scss" scoped>
.favorites-resources-replacing {
  opacity: 0.35;
}

.favorite-category-item {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 36px;
  padding: var(--bew-space-2) var(--bew-space-3);
  color: inherit;
  text-align: left;
  border: 0;
  border-radius: var(--bew-menu-item-radius);
  background: transparent;
  cursor: pointer;
  transition:
    background-color 200ms,
    color 200ms,
    opacity 200ms;

  &:hover:not(.activated-category) {
    background: var(--bew-fill-2);
  }
}

.activated-category {
  --uno: 'bg-$bew-theme-color text-white';
}

.favorite-pop-meta {
  margin-top: var(--bew-space-1);
  overflow: hidden;
  color: var(--bew-text-2);
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.favorite-category-label {
  display: block;
  width: 100%;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}

.favorite-category-label__text {
  display: block;
  width: max-content;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;

  &.is-marquee {
    max-width: none;
    overflow: visible;
    text-overflow: clip;
    animation: favorite-category-marquee var(--favorite-category-marquee-duration) linear infinite
      alternate;
    will-change: transform;
  }
}

@keyframes favorite-category-marquee {
  0%,
  15% {
    transform: translateX(0);
  }

  85%,
  100% {
    transform: translateX(var(--favorite-category-marquee-distance));
  }
}

@media (prefers-reduced-motion: reduce) {
  .favorite-category-label__text.is-marquee {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    animation: none;
  }
}
</style>
