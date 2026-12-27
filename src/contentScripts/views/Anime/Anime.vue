<script setup lang="ts">
import { useBewlyApp } from '~/composables/useAppProvider'
import type { List as PopularAnimeItem, PopularAnimeResult } from '~/models/anime/popular'
import type {
  ItemSubItem as RecommendationItem,
  RecommendationResult,
} from '~/models/anime/recommendation'
import type { List as WatchListItem, WatchListResult } from '~/models/anime/watchList'
import api from '~/utils/api'
import { numFormatter } from '~/utils/dataFormatter'
import { getUserID, openLinkToNewTab } from '~/utils/main'

import AnimeTimeTable from './components/AnimeTimeTable.vue'

const animeWatchList = reactive<WatchListItem[]>([])
const recommendAnimeList = reactive<RecommendationItem[]>([])
const popularAnimeList = reactive<PopularAnimeItem[]>([])
const cursor = ref<number>(0)
const isLoadingAnimeWatchList = ref<boolean>()
const isLoadingPopularAnime = ref<boolean>()
const isLoadingRecommendAnime = ref<boolean>()
const activatedSeasonId = ref<number>()
const noMoreContent = ref<boolean>()
const animeTimeTableRef = ref()
const { handleReachBottom, handlePageRefresh } = useBewlyApp()

const isLoading = computed(() => {
  return (
    isLoadingAnimeWatchList.value || isLoadingPopularAnime.value || isLoadingRecommendAnime.value
  )
})

onMounted(() => {
  getAnimeWatchList()
  getPopularAnimeList()
  getRecommendAnimeList()

  initPageAction()
})

function initPageAction() {
  handleReachBottom.value = () => {
    if (isLoadingRecommendAnime.value) return
    if (noMoreContent.value) return

    getRecommendAnimeList()
  }
  handlePageRefresh.value = () => {
    if (isLoading.value) return

    animeWatchList.length = 0
    recommendAnimeList.length = 0
    popularAnimeList.length = 0
    cursor.value = 0
    noMoreContent.value = false

    getAnimeWatchList()
    getPopularAnimeList()
    getRecommendAnimeList()
    animeTimeTableRef.value?.refreshAnimeTimeTable()
  }
}

function getAnimeWatchList() {
  isLoadingAnimeWatchList.value = true
  api.anime
    .getAnimeWatchList({
      vmid: getUserID() ?? 0,
      pn: 1,
      follow_status: 2,
      ps: 30,
    })
    .then((response: WatchListResult) => {
      const {
        code,
        data: { list },
      } = response
      if (code === 0) Object.assign(animeWatchList, list as WatchListItem[])
    })
    .catch(() => Object.assign(animeWatchList, []))
    .finally(() => {
      isLoadingAnimeWatchList.value = false
    })
}

async function getRecommendAnimeList() {
  if (isLoadingRecommendAnime.value || noMoreContent.value) return
  isLoadingRecommendAnime.value = true
  try {
    // 推荐流还混有排行榜容器，不能把没有播放地址的分组当作番剧卡片。
    // 空分组带有效游标时允许再取一页，避免哨兵一直留在视口内。
    for (let attempt = 0; attempt < 2; attempt++) {
      const response: RecommendationResult = await api.anime.getRecommendAnimeList({
        coursor: cursor.value,
      })
      if (response.code !== 0 || !response.data) return
      const { items, coursor, has_next } = response.data
      const page = Array.isArray(items)
        ? items.flatMap((group) =>
            Array.isArray(group?.sub_items) ? group.sub_items.filter((item) => item?.link) : [],
          )
        : []
      recommendAnimeList.push(...page)
      noMoreContent.value = !has_next || !Number.isFinite(coursor) || coursor === cursor.value
      if (noMoreContent.value) return
      cursor.value = coursor
      if (page.length) return
    }
    noMoreContent.value = true
  } catch (error) {
    console.error('加载番剧推荐失败:', error)
  } finally {
    isLoadingRecommendAnime.value = false
  }
}

function getPopularAnimeList() {
  isLoadingPopularAnime.value = true
  api.anime
    .getPopularAnimeList()
    .then((response: PopularAnimeResult) => {
      const {
        code,
        result: { list },
      } = response
      if (code === 0) Object.assign(popularAnimeList, list as PopularAnimeItem[])
    })
    .catch(() => {})
    .finally(() => (isLoadingPopularAnime.value = false))
}
</script>

<template>
  <div>
    <div>
      <!-- Your Watchlist -->
      <section v-if="getUserID()" class="anime-section">
        <div flex justify-between items-center mb-6>
          <h3 class="bew-page-heading" text="$bew-text-1">
            {{ $t('anime.your_watch_list') }}
          </h3>
          <Button
            size="large"
            style="--b-button-shadow: var(--bew-shadow-1)"
            @click="openLinkToNewTab(`https://space.bilibili.com/${getUserID() ?? 0}/bangumi`)"
          >
            {{ $t('common.view_all') }}
          </Button>
        </div>

        <HorizontalScrollView w="[calc(100%+1.5rem)]">
          <div w-full flex>
            <BangumiCardSkeleton
              v-for="item in 6"
              v-show="isLoadingAnimeWatchList"
              :key="item"
              w="2xl:[calc(100%/6-1.5rem)] xl:[calc(100%/5-1.5rem)] lg:[calc(100%/4-1.5rem)] md:[calc(100%/3-1.5rem)] sm:[calc(100%/2-1.5rem)] [calc(100%-1.5rem)]"
              last:w="2xl:1/6 xl:1/5 lg:1/4 md:1/3 sm:1/2 full"
              shrink-0
              mr-6
              important-mb-0
              last:pr-6
            />
            <BangumiCard
              v-for="item in animeWatchList"
              v-show="!item.title.includes('MADEBYBILIBILI') || !item.title.includes('号作品')"
              :key="item.short_url"
              :bangumi="{
                url: item.url,
                cover: item.cover,
                coverHover: item?.horizontal_cover_16_9,
                title: item.title,
                desc: item.progress !== '' ? item.progress : $t('anime.havent_seen'),
                evaluate: item.evaluate,
                tags: item.styles,
                capsuleText:
                  item.is_finish && item.total_count
                    ? $t('anime.total_episodes', { ep: item.total_count })
                    : !item.is_finish && item.formal_ep_count
                      ? $t('anime.update_to_n_episodes', {
                          ep: item.formal_ep_count,
                        })
                      : '',
                badge: {
                  text: item.badge_info.text || '',
                  bgColor: item.badge_info.bg_color || '',
                  bgColorDark: item.badge_info.bg_color_night || '',
                },
              }"
              w="2xl:[calc(100%/6-1.5rem)] xl:[calc(100%/5-1.5rem)] lg:[calc(100%/4-1.5rem)] md:[calc(100%/3-1.5rem)] sm:[calc(100%/2-1.5rem)] [calc(100%-1.5rem)]"
              last:w="2xl:1/6 xl:1/5 lg:1/4 md:1/3 sm:1/2 full"
              shrink-0
              mr-6
              important-mb-0
              last:pr-6
            />
          </div>
        </HorizontalScrollView>
      </section>

      <!-- Popular Anime -->
      <section class="anime-section">
        <div flex justify-between items-center mb-6>
          <h3 class="bew-page-heading" text="$bew-text-1">
            {{ $t('anime.popular_anime') }}
          </h3>
          <Button
            size="large"
            style="--b-button-shadow: var(--bew-shadow-1)"
            @click="openLinkToNewTab(`https://www.bilibili.com/v/popular/rank/bangumi`)"
          >
            {{ $t('common.view_all') }}
          </Button>
        </div>

        <HorizontalScrollView w="[calc(100%+1.5rem)]">
          <div w-full flex>
            <BangumiCardSkeleton
              v-for="item in 6"
              v-show="isLoadingPopularAnime"
              :key="item"
              w="2xl:[calc(100%/6-1.5rem)] xl:[calc(100%/5-1.5rem)] lg:[calc(100%/4-1.5rem)] md:[calc(100%/3-1.5rem)] sm:[calc(100%/2-1.5rem)] [calc(100%-1.5rem)]"
              last:w="2xl:1/6 xl:1/5 lg:1/4 md:1/3 sm:1/2 full"
              shrink-0
              mr-6
              important-mb-0
              last:pr-6
            />
            <BangumiCard
              v-for="item in popularAnimeList"
              :key="item.url"
              w="2xl:[calc(100%/6-1.5rem)] xl:[calc(100%/5-1.5rem)] lg:[calc(100%/4-1.5rem)] md:[calc(100%/3-1.5rem)] sm:[calc(100%/2-1.5rem)] [calc(100%-1.5rem)]"
              last:w="2xl:1/6 xl:1/5 lg:1/4 md:1/3 sm:1/2 full"
              shrink-0
              mr-6
              important-mb-0
              last:pr-6
              :bangumi="{
                url: item.url,
                cover: item.cover,
                title: item.title,
                desc: $t('anime.follow', { num: numFormatter(item.stat.series_follow) }),
                capsuleText: item.rating.replace('分', ''),
                rank: item.rank,
                badge: {
                  text: item.badge_info.text || '',
                  bgColor: item.badge_info.bg_color || '',
                  bgColorDark: item.badge_info.bg_color_night || '',
                },
              }"
            />
          </div>
        </HorizontalScrollView>
      </section>

      <!-- Anime Timetable -->
      <section class="anime-section">
        <div flex justify-between items-end>
          <h3 class="bew-page-heading" text="$bew-text-1">
            {{ $t('anime.anime_timetable.title') }}
          </h3>
        </div>

        <AnimeTimeTable ref="animeTimeTableRef" w="[calc(100%+1.5rem)]" />
      </section>

      <!-- Recommended for you -->
      <section class="anime-section">
        <h3 class="bew-page-heading" text="$bew-text-1" mb-6>
          {{ $t('anime.recommended_for_you') }}
        </h3>
        <div grid="~ 2xl:cols-6 xl:cols-5 lg:cols-4 md:cols-3 sm:cols-2 cols-1 gap-6">
          <BangumiCard
            v-for="item in recommendAnimeList"
            :key="item.episode_id ?? item.link"
            :bangumi="{
              url: item.link ?? '',
              cover: item.cover,
              coverHover: item?.hover?.img,
              tags: item?.hover?.text,
              title: item.title,
              desc: item.sub_title,
              evaluate: item.evaluate,
              capsuleText: item.rating,
            }"
            @mouseenter="activatedSeasonId = item.season_id"
            @mouseleave="activatedSeasonId = 0"
          />

          <BangumiCardSkeleton
            v-for="item in 30"
            v-show="isLoadingRecommendAnime"
            :key="item"
            important-mb-0
          />
        </div>
      </section>
    </div>

    <!-- no more content -->
    <Empty v-if="noMoreContent" class="pb-4" :description="$t('common.no_more_content')" />

    <!-- loading -->
    <Loading v-if="isLoadingRecommendAnime && recommendAnimeList.length !== 0" m="-t-4" />
  </div>
</template>

<style lang="scss" scoped>
.anime-section {
  --uno: 'mb-8 mt-14 first:mt-0';
}
</style>
