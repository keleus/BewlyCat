<script setup lang="ts">
import type { CSSProperties, Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import ArticleCard from '~/components/ArticleCard/ArticleCard.vue'
import type { ContextMenuOption } from '~/components/ContextMenu.vue'
import Radio from '~/components/Radio.vue'
import SegmentIndicator from '~/components/SegmentIndicator.vue'
import type { FavoriteResource } from '~/components/TopBar/types'
import type { Video, VideoCardRemovedState } from '~/components/VideoCard/types'
import VideoCardGrid from '~/components/VideoCardGrid.vue'
import { useAccountPage } from '~/composables/useAccountPage'
import { useBewlyApp } from '~/composables/useAppProvider'
import { settings } from '~/logic'
import type { FavoriteArticle, FavoriteArticlesResult } from '~/models/article/favorite'
import type { FavoritesResult, Media as FavoriteItem } from '~/models/video/favorite'
import type { FavoritesCategoryResult, List as CategoryItem } from '~/models/video/favoriteCategory'
import type {
  CollectedFavoriteSeason,
  CollectedFavoriteSeasonsResult,
  FavoriteSeasonMedia,
} from '~/models/video/favoriteSeason'
import { useTopBarStore } from '~/stores/topBarStore'
import api from '~/utils/api'
import { localizeBilibiliUrl } from '~/utils/bilibiliLocale'
import { isValidUnixTimestamp } from '~/utils/dataFormatter'
import { rememberDefaultFavoriteFolderId } from '~/utils/favoriteFolderUrl'
import {
  FAVORITE_SEASON_PAGE_SIZE,
  fetchFavoriteSeasonPage,
  mergeFavoriteSeasonPage,
  resolveFavoriteSeasonPlayAllUrl,
} from '~/utils/favoriteSeason'
import { getCSRF, openLinkToNewTab, removeHttpFromUrl } from '~/utils/main'
import { createOffsetPagination } from '~/utils/offsetPagination'

const { t } = useI18n()
const toast = useToast()
const { accountId, isCurrentAccount, confirmAccountAction } = useAccountPage()

const FAVORITE_ARTICLE_PAGE_SIZE = 20
const FAVORITE_VIDEO_PAGE_SIZE = 20
const SUBSCRIPTION_PAGE_SIZE = 50
type FavoriteView = 'video' | 'season' | 'article'
type BatchTransferAction = 'copy' | 'move'
type SidebarManageSection = 'folder' | 'season'

const favoriteCategories = reactive<CategoryItem[]>([])
const collectedFavoriteSeasons = reactive<CollectedFavoriteSeason[]>([])
const favoriteResources = shallowRef<FavoriteItem[]>([])
const favoriteArticles = shallowRef<FavoriteArticle[]>([])

const favoriteView = ref<FavoriteView>('video')
const selectedCategory = ref<CategoryItem>()
const selectedSeason = ref<CollectedFavoriteSeason>()
const activatedCategoryCover = ref<string>('')

let nextPage = 1
let videoPages = createOffsetPagination(FAVORITE_VIDEO_PAGE_SIZE)
const activeKeyword = ref('')
const sidebarLoading = reactive({ video: false, season: false })
const sidebarFailed = reactive({ video: false, season: false })
const keyword: Ref<string> = ref<string>('')
const searchScope = ref<'current' | 'all'>('current')
const { handlePageRefresh, handleReachBottom, haveScrollbar } = useBewlyApp()
const topBarStore = useTopBarStore()
const isLoading = ref<boolean>(false)
const isFullPageLoading = ref<boolean>(true)
const noMoreContent = ref<boolean>(false)
const loadedSeasonMedias = shallowRef<FavoriteSeasonMedia[]>([])
const loadedSeasonComplete = ref<boolean>(false)
let loadedSeasonCount: number | undefined
const isResolvingSeasonPlayAll = ref<boolean>(false)
/** 图文收藏总数：官方 polymer 接口无 total，仅在 has_more=false 时等于已加载条数 */
const articleFavoriteCount = ref<number>()
/** 图文收藏下一页 offset（上页最后一条 opus_id） */
const articleFavoriteOffset = ref<string>('')
const isBatchManaging = ref<boolean>(false)
const isBatchOperating = ref<boolean>(false)
const selectedResourceKeys = ref<string[]>([])
/**
 * 卡片取消收藏遮罩状态：removing 取消收藏中，removed 已取消收藏但保留原位可还原，
 * restoring 还原中；记录所属收藏夹以便还原。点击取消收藏即调用接口，不再二次确认；误删由撤销兜底。
 */
type RemoveStatus = 'removing' | 'removed' | 'restoring'
const removeStatuses = reactive(new Map<string, { categoryId: number; status: RemoveStatus }>())
const targetCategory = ref<CategoryItem>()
const batchTransferDialogVisible = ref<boolean>(false)
const batchTransferAction = ref<BatchTransferAction>('copy')
const sidebarManageSection = ref<SidebarManageSection | null>(null)
const selectedFolderIds = ref<number[]>([])
const selectedSeasonIds = ref<number[]>([])
const isSidebarOperating = ref<boolean>(false)
const editFolderDialogVisible = ref<boolean>(false)
const editFolderId = ref<number>()
const editFolderTitle = ref<string>('')
const editFolderPublic = ref<boolean>(true)
const itemMenuTarget = ref<{ type: SidebarManageSection; id: number } | null>(null)
const itemMenuStyles = ref<CSSProperties>({})
// 删除只作废在途分页，不能使同一查询下的其他删除和撤销失效。
let contentRequestVersion = 0
let pageRequestVersion = 0
let hasFilledViewport = false

onBeforeUnmount(() => {
  contentRequestVersion++
  pageRequestVersion++
})

function notifyTopBarFavoritesChanged() {
  void topBarStore.notifyFavoritesChanged().catch((error) => {
    console.error('通知顶栏收藏状态变化失败:', error)
  })
}

const favoriteViewOptions = computed(() => [
  { label: t('favorites.view_video'), value: 'video' as const },
  { label: t('favorites.view_season'), value: 'season' as const },
  { label: t('favorites.view_article'), value: 'article' as const },
])

const selectedContentTitle = computed(() => {
  if (favoriteView.value === 'season')
    return selectedSeason.value?.title || t('favorites.season_section_title')
  if (favoriteView.value === 'article') return t('favorites.article_section_title')
  return selectedCategory.value?.title || t('favorites.video_section_title')
})

const selectedContentCount = computed(() => {
  if (favoriteView.value === 'season') return selectedSeason.value?.media_count ?? 0
  if (favoriteView.value === 'article')
    return articleFavoriteCount.value ?? favoriteArticles.value.length
  return selectedCategory.value?.media_count ?? 0
})

const selectedContentCover = computed(() => {
  if (activatedCategoryCover.value) return activatedCategoryCover.value
  if (favoriteView.value === 'season') return selectedSeason.value?.cover || ''
  if (favoriteView.value === 'article' && favoriteArticles.value[0])
    return getFavoriteArticleCover(favoriteArticles.value[0])
  return ''
})

// 跨夹搜索结果不携带所属夹，侧栏选中项以及查询接口要求的 media_id 都不能作为写入目标。
const resourceFolderId = computed(() =>
  favoriteView.value === 'video' && searchScope.value === 'current'
    ? selectedCategory.value?.id
    : undefined,
)

const selectedFavoriteResources = computed(() => {
  const selectedKeys = new Set(selectedResourceKeys.value)
  return favoriteResources.value.filter((item) => selectedKeys.has(getFavoriteResourceKey(item)))
})

const selectedCount = computed(() => selectedFavoriteResources.value.length)

const isAllCurrentPageSelected = computed(() => {
  if (favoriteResources.value.length === 0) return false
  const selectedKeys = new Set(selectedResourceKeys.value)
  return favoriteResources.value.every((item) => selectedKeys.has(getFavoriteResourceKey(item)))
})

const targetCategoryOptions = computed(() => {
  return favoriteCategories
    .filter((item) => item.id !== selectedCategory.value?.id)
    .map((item) => ({ label: item.title, value: item }))
})

const batchTransferDialogTitle = computed(() => {
  return batchTransferAction.value === 'copy'
    ? t('favorites.batch_copy_dialog_title')
    : t('favorites.batch_move_dialog_title')
})

const batchTransferDialogDesc = computed(() => {
  return batchTransferAction.value === 'copy'
    ? t('favorites.batch_copy_dialog_desc', { count: selectedCount.value })
    : t('favorites.batch_move_dialog_desc', { count: selectedCount.value })
})

const defaultFolderId = computed(() => favoriteCategories[0]?.id)
const editableFolderIds = computed(() =>
  favoriteCategories.filter((item) => item.id !== defaultFolderId.value).map((item) => item.id),
)
const selectedFolderCount = computed(() => selectedFolderIds.value.length)
const selectedSeasonCount = computed(() => selectedSeasonIds.value.length)
const isManagingFolder = computed(() => sidebarManageSection.value === 'folder')
const isManagingSeason = computed(() => sidebarManageSection.value === 'season')
const canEditSelectedFolder = computed(() => selectedFolderIds.value.length === 1)
const isAllFoldersSelected = computed(() => {
  return (
    editableFolderIds.value.length > 0 &&
    editableFolderIds.value.every((id) => selectedFolderIds.value.includes(id))
  )
})
const isAllSeasonsSelected = computed(() => {
  return (
    collectedFavoriteSeasons.length > 0 &&
    collectedFavoriteSeasons.every((item) => selectedSeasonIds.value.includes(item.id))
  )
})
const itemMenuOptions = computed((): ContextMenuOption[] => {
  if (!itemMenuTarget.value) return []

  if (itemMenuTarget.value.type === 'folder') {
    return [
      { value: 'edit', label: t('favorites.edit_folder'), icon: 'i-tabler-pencil' },
      {
        value: 'delete',
        label: t('common.operation.delete'),
        icon: 'i-tabler-trash',
        danger: true,
      },
    ]
  }

  return [
    { value: 'unfav', label: t('favorites.unfavorite'), icon: 'i-tabler-star-off', danger: true },
  ]
})

// 搜索范围选项
const searchScopeOptions = computed(() => [
  {
    label: t('favorites.search_current_folder'),
    value: 'current' as const,
  },
  {
    label: t('favorites.search_all_folders'),
    value: 'all' as const,
  },
])

onMounted(() => {
  initPageAction()
  void loadSidebar('video')
  void loadSidebar('season')
})

async function loadSidebar(view: 'video' | 'season') {
  if (!isCurrentAccount() || sidebarLoading[view]) return
  sidebarLoading[view] = true
  sidebarFailed[view] = false
  try {
    if (view === 'video') {
      const res: FavoritesCategoryResult = await api.favorite.getFavoriteCategories({
        up_mid: accountId,
      })
      if (!isCurrentAccount()) return
      if (res.code !== 0) throw new Error(res.message)
      const list = res.data.list ?? []
      favoriteCategories.splice(0, favoriteCategories.length, ...list)
      rememberDefaultFavoriteFolderId(accountId, list)
    } else {
      await getCollectedFavoriteSeasons()
    }
  } catch (error) {
    if (!isCurrentAccount()) return
    sidebarFailed[view] = true
    console.error('加载收藏侧栏失败:', error)
  } finally {
    sidebarLoading[view] = false
    if (isCurrentAccount() && favoriteView.value === view) {
      if (view === 'video' && !selectedCategory.value && favoriteCategories.length)
        changeCategory(favoriteCategories[0])
      else if (view === 'season' && !selectedSeason.value && collectedFavoriteSeasons.length)
        changeSeason(collectedFavoriteSeasons[0])
      else if (view === 'video' ? !selectedCategory.value : !selectedSeason.value) {
        isFullPageLoading.value = false
        noMoreContent.value = true
      }
    }
  }
}

function initPageAction() {
  handleReachBottom.value = async () => {
    // 视频/合集列表由 VideoCardGrid 自己监听 sentinel；全局哨兵只负责图文收藏。
    if (favoriteView.value !== 'article') return

    if (isLoading.value || noMoreContent.value) return

    const version = pageRequestVersion
    setTimeout(() => {
      if (version === pageRequestVersion) void loadNextPage()
    }, 50)
  }

  handlePageRefresh.value = () => {
    if (isLoading.value) return
    const view = favoriteView.value
    if (view !== 'article' && sidebarFailed[view]) {
      void loadSidebar(view)
      if (view === 'video' ? !selectedCategory.value : !selectedSeason.value) return
    }
    loadSelectedContent()
  }
}

async function getCollectedFavoriteSeasons() {
  const existing = new Set(collectedFavoriteSeasons.map((item) => item.id))
  const seen = new Set<number>()
  for (let pn = 1; isCurrentAccount(); pn++) {
    const res: CollectedFavoriteSeasonsResult = await api.favorite.getCollectedFavoriteSeasons({
      up_mid: accountId,
      pn,
      ps: SUBSCRIPTION_PAGE_SIZE,
    })
    if (!isCurrentAccount()) return
    if (res.code !== 0) throw new Error(res.message)
    const { list, has_more, count } = res.data
    const before = seen.size
    for (const item of list ?? []) {
      if (!item?.id || seen.has(item.id)) continue
      seen.add(item.id)
      if (!existing.has(item.id)) collectedFavoriteSeasons.push(item)
    }
    if (!list?.length || (count > 0 && seen.size >= count) || !(has_more ?? seen.size < count))
      break
    // 重试时第一页可能已经完整保留；只在同一轮内检测重复页。
    if (seen.size === before) throw new Error('订阅分页没有新增记录')
  }
}

function resetBatchSelection() {
  selectedResourceKeys.value = []
}

function closeBatchTransferDialog() {
  batchTransferDialogVisible.value = false
}

function closeBatchManage() {
  isBatchManaging.value = false
  resetBatchSelection()
  closeBatchTransferDialog()
}

function exitSidebarManage() {
  sidebarManageSection.value = null
  selectedFolderIds.value = []
  selectedSeasonIds.value = []
}

function toggleSidebarManage(section: SidebarManageSection) {
  closeItemMenu()
  if (sidebarManageSection.value === section) {
    exitSidebarManage()
    return
  }

  closeBatchManage()
  exitSidebarManage()
  sidebarManageSection.value = section
}

function toggleCurrentSidebarManage() {
  if (favoriteView.value === 'video') toggleSidebarManage('folder')
  else if (favoriteView.value === 'season') toggleSidebarManage('season')
}

function toggleFolderSelection(item: CategoryItem) {
  if (item.id === defaultFolderId.value) return

  if (selectedFolderIds.value.includes(item.id))
    selectedFolderIds.value = selectedFolderIds.value.filter((id) => id !== item.id)
  else selectedFolderIds.value = [...selectedFolderIds.value, item.id]
}

function toggleSeasonSelection(item: CollectedFavoriteSeason) {
  if (selectedSeasonIds.value.includes(item.id))
    selectedSeasonIds.value = selectedSeasonIds.value.filter((id) => id !== item.id)
  else selectedSeasonIds.value = [...selectedSeasonIds.value, item.id]
}

function handleCategoryItemClick(item: CategoryItem) {
  if (isManagingFolder.value) {
    toggleFolderSelection(item)
    return
  }
  changeCategory(item)
}

function handleSeasonItemClick(item: CollectedFavoriteSeason) {
  if (isManagingSeason.value) {
    toggleSeasonSelection(item)
    return
  }
  changeSeason(item)
}

function toggleSelectAllFolders() {
  selectedFolderIds.value = isAllFoldersSelected.value ? [] : [...editableFolderIds.value]
}

function toggleSelectAllSeasons() {
  selectedSeasonIds.value = isAllSeasonsSelected.value
    ? []
    : collectedFavoriteSeasons.map((item) => item.id)
}

function isFavoriteFolderPrivate(folder: CategoryItem) {
  return (folder.attr & 1) === 1
}

function openEditFolderDialog() {
  if (!canEditSelectedFolder.value || isSidebarOperating.value) return

  openSingleEditFolder(selectedFolderIds.value[0])
}

function openSingleEditFolder(folderId: number) {
  const folder = favoriteCategories.find((item) => item.id === folderId)
  if (!folder) return

  editFolderId.value = folder.id
  editFolderTitle.value = folder.title
  editFolderPublic.value = !isFavoriteFolderPrivate(folder)
  editFolderDialogVisible.value = true
}

function openItemMenu(type: SidebarManageSection, id: number, event: MouseEvent) {
  itemMenuTarget.value = { type, id }

  const menuHeight = itemMenuOptions.value.length * 36 + 12
  const bottomSpace = window.innerHeight - event.y
  const offsetTop = bottomSpace > menuHeight + 10 ? 0 : -menuHeight - 8
  itemMenuStyles.value = {
    position: 'absolute',
    top: 0,
    left: 0,
    transform: `translate(${event.x}px, ${event.y + offsetTop}px)`,
  }
}

function closeItemMenu() {
  itemMenuTarget.value = null
}

function closeEditFolderDialog() {
  editFolderDialogVisible.value = false
}

async function handleEditFolderConfirm() {
  if (isSidebarOperating.value || !isCurrentAccount()) return
  const title = editFolderTitle.value.trim()
  if (!title) {
    toast.warning(t('favorites.edit_folder_empty'))
    return
  }

  const folderId = editFolderId.value
  if (!folderId) return

  isSidebarOperating.value = true
  try {
    const res = await api.favorite.editFavoriteFolder({
      media_id: folderId,
      title,
      privacy: editFolderPublic.value ? 0 : 1,
      csrf: getCSRF(),
    })
    if (!isCurrentAccount()) return
    if (res.code !== 0) {
      toast.error(res.message)
      return
    }

    const folder = favoriteCategories.find((item) => item.id === folderId)
    if (folder) {
      folder.title = title
      folder.attr = editFolderPublic.value ? folder.attr & ~1 : folder.attr | 1
    }
    closeEditFolderDialog()
    exitSidebarManage()
    notifyTopBarFavoritesChanged()
  } finally {
    isSidebarOperating.value = false
  }
}

async function deleteFolders(ids: number[]) {
  if (!isCurrentAccount()) return false
  try {
    const res = await api.favorite.delFavoriteFolder({
      media_ids: ids.join(','),
      csrf: getCSRF(),
    })
    if (!isCurrentAccount()) return false
    if (res.code !== 0) {
      toast.error(res.message || t('favorites.delete_folders_failed'))
      return false
    }
  } catch {
    if (isCurrentAccount()) toast.error(t('favorites.delete_folders_failed'))
    return false
  }

  for (let index = favoriteCategories.length - 1; index >= 0; index--) {
    if (ids.includes(favoriteCategories[index].id)) favoriteCategories.splice(index, 1)
  }

  if (selectedCategory.value && ids.includes(selectedCategory.value.id)) {
    selectedCategory.value = favoriteCategories[0]
    if (favoriteView.value === 'video') loadSelectedContent()
  }
  notifyTopBarFavoritesChanged()
  return true
}

async function unfavSeasons(ids: number[]) {
  const failedIds: number[] = []
  const csrf = getCSRF()
  if (!csrf) return
  for (const seasonId of ids) {
    if (!isCurrentAccount() || getCSRF() !== csrf) return
    const season = collectedFavoriteSeasons.find((item) => item.id === seasonId)
    if (!season) {
      failedIds.push(seasonId)
      continue
    }

    try {
      const res =
        season.type === 11
          ? await api.favorite.unfavFavoriteFolder({
              media_id: seasonId,
              csrf,
            })
          : await api.favorite.unfavFavoriteSeason({
              season_id: seasonId,
              csrf,
            })
      if (res.code !== 0) failedIds.push(seasonId)
    } catch {
      failedIds.push(seasonId)
    }
  }

  if (!isCurrentAccount() || getCSRF() !== csrf) return
  const removedIds = ids.filter((id) => !failedIds.includes(id))
  for (let index = collectedFavoriteSeasons.length - 1; index >= 0; index--) {
    if (removedIds.includes(collectedFavoriteSeasons[index].id))
      collectedFavoriteSeasons.splice(index, 1)
  }

  if (selectedSeason.value && removedIds.includes(selectedSeason.value.id)) {
    selectedSeason.value = collectedFavoriteSeasons[0]
    if (favoriteView.value === 'season') loadSelectedContent()
  }

  if (failedIds.length > 0)
    toast.error(t('favorites.unfav_seasons_failed', { count: failedIds.length }))
  if (removedIds.length > 0) notifyTopBarFavoritesChanged()
  return failedIds
}

async function handleBatchDeleteFolders() {
  if (selectedFolderCount.value === 0 || isSidebarOperating.value) return

  const ids = [...selectedFolderIds.value]
  const result = await confirmAccountAction(
    t('favorites.delete_folders_confirm', { count: ids.length }),
  )
  if (!result) return

  isSidebarOperating.value = true
  try {
    if (await deleteFolders(ids)) exitSidebarManage()
  } finally {
    isSidebarOperating.value = false
  }
}

async function handleBatchUnfavSeasons() {
  if (selectedSeasonCount.value === 0 || isSidebarOperating.value) return

  const ids = [...selectedSeasonIds.value]
  const result = await confirmAccountAction(
    t('favorites.unfav_seasons_confirm', { count: ids.length }),
  )
  if (!result) return

  isSidebarOperating.value = true
  try {
    const failedIds = await unfavSeasons(ids)
    if (!failedIds) return
    if (failedIds.length === 0) exitSidebarManage()
    else selectedSeasonIds.value = failedIds
  } finally {
    isSidebarOperating.value = false
  }
}

async function handleItemMenuSelect(value: string | number) {
  const target = itemMenuTarget.value
  if (!target || isSidebarOperating.value) return

  // Capture target then close menu before any await, so a later closeItemMenu
  // from ContextMenu cannot race with the confirm dialog lifecycle.
  closeItemMenu()

  if (target.type === 'folder') {
    if (value === 'edit') {
      openSingleEditFolder(target.id)
      return
    }

    const result = await confirmAccountAction(t('favorites.delete_folders_confirm', { count: 1 }))
    if (!result) return

    isSidebarOperating.value = true
    try {
      await deleteFolders([target.id])
    } finally {
      isSidebarOperating.value = false
    }
    return
  }

  const result = await confirmAccountAction(t('favorites.unfav_seasons_confirm', { count: 1 }))
  if (!result) return

  isSidebarOperating.value = true
  try {
    await unfavSeasons([target.id])
  } finally {
    isSidebarOperating.value = false
  }
}

function getFavoriteResourceKey(item: FavoriteResource | FavoriteItem) {
  return `${item.id}:${item.type}`
}

function isSelectedFavoriteResource(item: FavoriteResource | FavoriteItem) {
  return selectedResourceKeys.value.includes(getFavoriteResourceKey(item))
}

function toggleFavoriteResourceSelection(item: FavoriteResource | FavoriteItem) {
  const key = getFavoriteResourceKey(item)
  if (selectedResourceKeys.value.includes(key))
    selectedResourceKeys.value = selectedResourceKeys.value.filter((itemKey) => itemKey !== key)
  else selectedResourceKeys.value = [...selectedResourceKeys.value, key]
}

function handleFavoriteCardClick(item: FavoriteItem, event: MouseEvent) {
  event.preventDefault()
  event.stopPropagation()
  toggleFavoriteResourceSelection(item)
}

function toggleSelectAllCurrentPage() {
  selectedResourceKeys.value = isAllCurrentPageSelected.value
    ? []
    : favoriteResources.value.map((item) => getFavoriteResourceKey(item))
}

function toggleBatchManage() {
  if (isBatchManaging.value) {
    closeBatchManage()
    return
  }
  if (!resourceFolderId.value) return

  flushRemovedResources()
  exitSidebarManage()
  closeItemMenu()
  isBatchManaging.value = true
}

function pauseVideoPagination() {
  const pages = videoPages
  pages.pause(isLoading.value)
  pageRequestVersion++
  isLoading.value = false
  return () => {
    if (pages.resume() && pages === videoPages) void loadNextPage()
  }
}

function adjustVideoPagination(removedCount: number) {
  const version = pageRequestVersion
  hasFilledViewport = false
  videoPages.remove(removedCount)
  if (noMoreContent.value) return
  if (!favoriteResources.value.length) {
    void loadNextPage()
  } else {
    void haveScrollbar().then((filled) => {
      if (!filled && isCurrentPageRequest(version)) void loadNextPage()
    })
  }
}

function removeResourcesFromList(
  categoryId: number,
  resourceKeys: string[],
  requestVersion: number,
) {
  const category = favoriteCategories.find((item) => item.id === categoryId)
  if (category) category.media_count = Math.max(0, category.media_count - resourceKeys.length)

  if (
    requestVersion !== contentRequestVersion ||
    favoriteView.value !== 'video' ||
    selectedCategory.value?.id !== categoryId
  )
    return

  const selectedKeys = new Set(resourceKeys)
  favoriteResources.value = favoriteResources.value.filter(
    (item) => !selectedKeys.has(getFavoriteResourceKey(item)),
  )
  adjustVideoPagination(selectedKeys.size)
  selectedResourceKeys.value = selectedResourceKeys.value.filter((key) => !selectedKeys.has(key))
}

/** 批量管理前清理遮罩：已取消收藏的卡片移出列表，避免被再次选中 */
function flushRemovedResources() {
  const keysToRemove = new Set<string>()
  for (const [key, state] of removeStatuses) {
    if (state.status === 'removed') {
      removeStatuses.delete(key)
      keysToRemove.add(key)
    }
  }
  if (keysToRemove.size > 0) {
    favoriteResources.value = favoriteResources.value.filter(
      (item) => !keysToRemove.has(getFavoriteResourceKey(item)),
    )
    hasFilledViewport = false
  }
}

function increaseTargetCategoryCount(categoryId: number, count: number) {
  const category = favoriteCategories.find((item) => item.id === categoryId)
  if (category) category.media_count += count
}

function openBatchTransferDialog(action: BatchTransferAction) {
  if (
    selectedCount.value === 0 ||
    targetCategoryOptions.value.length === 0 ||
    isBatchOperating.value
  )
    return

  batchTransferAction.value = action
  if (!targetCategory.value || targetCategory.value.id === selectedCategory.value?.id)
    targetCategory.value = targetCategoryOptions.value[0]?.value
  batchTransferDialogVisible.value = true
}

function selectTargetCategory(category: CategoryItem) {
  targetCategory.value = category
}

async function handleBatchDelete() {
  const categoryId = resourceFolderId.value
  if (!categoryId || selectedCount.value === 0 || isBatchOperating.value) return
  const resourceKeys = selectedFavoriteResources.value.map(getFavoriteResourceKey)
  const requestVersion = contentRequestVersion
  let resumePagination: (() => void) | undefined
  isBatchOperating.value = true
  try {
    const result = await confirmAccountAction(
      t('favorites.batch_unfavorite_confirm', { count: resourceKeys.length }),
    )
    if (!result || requestVersion !== contentRequestVersion || !isCurrentAccount()) return

    resumePagination = pauseVideoPagination()
    const res = await api.favorite.patchDelFavoriteResources({
      resources: resourceKeys.join(','),
      media_id: categoryId,
      csrf: getCSRF(),
    })
    if (res.code === 0 && isCurrentAccount()) {
      removeResourcesFromList(categoryId, resourceKeys, requestVersion)
      notifyTopBarFavoritesChanged()
    }
  } finally {
    resumePagination?.()
    isBatchOperating.value = false
  }
}

async function handleBatchMove() {
  const categoryId = resourceFolderId.value
  if (
    !isCurrentAccount() ||
    !categoryId ||
    !targetCategory.value ||
    selectedCount.value === 0 ||
    isBatchOperating.value
  )
    return

  const targetId = targetCategory.value.id
  const resourceKeys = selectedFavoriteResources.value.map(getFavoriteResourceKey)
  const requestVersion = contentRequestVersion
  const resumePagination = pauseVideoPagination()
  isBatchOperating.value = true
  try {
    const res = await api.favorite.moveFavoriteResources({
      resources: resourceKeys.join(','),
      src_media_id: categoryId,
      tar_media_id: targetId,
      mid: accountId,
      csrf: getCSRF(),
    })
    if (res.code === 0 && isCurrentAccount()) {
      increaseTargetCategoryCount(targetId, resourceKeys.length)
      removeResourcesFromList(categoryId, resourceKeys, requestVersion)
      if (requestVersion === contentRequestVersion) closeBatchManage()
      notifyTopBarFavoritesChanged()
    }
  } finally {
    resumePagination()
    isBatchOperating.value = false
  }
}

async function handleBatchCopy() {
  const categoryId = resourceFolderId.value
  if (
    !isCurrentAccount() ||
    !categoryId ||
    !targetCategory.value ||
    selectedCount.value === 0 ||
    isBatchOperating.value
  )
    return

  const targetId = targetCategory.value.id
  const resourceKeys = selectedFavoriteResources.value.map(getFavoriteResourceKey)
  const requestVersion = contentRequestVersion
  isBatchOperating.value = true
  try {
    const res = await api.favorite.copyFavoriteResources({
      resources: resourceKeys.join(','),
      src_media_id: categoryId,
      tar_media_id: targetId,
      mid: accountId,
      csrf: getCSRF(),
    })
    if (res.code === 0 && isCurrentAccount()) {
      increaseTargetCategoryCount(targetId, resourceKeys.length)
      if (requestVersion === contentRequestVersion) {
        const copiedKeys = new Set(resourceKeys)
        selectedResourceKeys.value = selectedResourceKeys.value.filter(
          (key) => !copiedKeys.has(key),
        )
        closeBatchTransferDialog()
      }
      notifyTopBarFavoritesChanged()
    }
  } finally {
    isBatchOperating.value = false
  }
}

async function handleBatchTransferConfirm() {
  if (batchTransferAction.value === 'copy') await handleBatchCopy()
  else await handleBatchMove()
}

function getFavoriteItemKey(item: FavoriteItem) {
  return item.id
}

function handleGridRefresh() {
  handlePageRefresh.value?.()
}

function loadSelectedContent() {
  contentRequestVersion++
  pageRequestVersion++
  hasFilledViewport = false
  resetBatchSelection()
  removeStatuses.clear()
  nextPage = 1
  videoPages = createOffsetPagination(FAVORITE_VIDEO_PAGE_SIZE)
  favoriteResources.value = []
  favoriteArticles.value = []
  articleFavoriteOffset.value = ''
  if (favoriteView.value === 'article') articleFavoriteCount.value = undefined
  loadedSeasonMedias.value = []
  loadedSeasonComplete.value = false
  isResolvingSeasonPlayAll.value = false
  loadedSeasonCount = selectedSeason.value?.media_count
  activatedCategoryCover.value =
    favoriteView.value === 'season' ? selectedSeason.value?.cover || '' : ''
  isLoading.value = false
  isFullPageLoading.value = false
  noMoreContent.value = false

  const view = favoriteView.value
  if (
    (view === 'video' && !selectedCategory.value) ||
    (view === 'season' && !selectedSeason.value)
  ) {
    isFullPageLoading.value = sidebarLoading[view]
    noMoreContent.value = true
    return
  }
  if (view === 'video' && searchScope.value === 'all' && !activeKeyword.value) {
    noMoreContent.value = true
    return
  }

  isFullPageLoading.value = true
  void loadNextPage()
}

function isCurrentPageRequest(version: number) {
  return version === pageRequestVersion && isCurrentAccount()
}

async function loadNextPage() {
  if (isLoading.value || noMoreContent.value || !isCurrentAccount()) return
  if (favoriteView.value === 'video' && videoPages.deferLoad()) return
  const version = pageRequestVersion
  isLoading.value = true
  try {
    while (isCurrentPageRequest(version)) {
      const view = favoriteView.value
      const pn = view === 'video' ? videoPages.nextPage : nextPage
      const previousLength = favoriteResources.value.length
      if (view === 'article') await getFavoriteArticles(pn, version)
      else if (view === 'season')
        await getFavoriteSeasonResources(selectedSeason.value!.id, pn, version)
      else await getFavoriteResources(pn, version)

      if (!isCurrentPageRequest(version)) return
      isFullPageLoading.value = false
      if (noMoreContent.value) return
      if (view !== 'video') nextPage++
      // 删除后补取的重叠页可能全是已显示的卡片，继续推进到有新内容为止。
      if (view === 'video' && previousLength === favoriteResources.value.length) continue
      if (hasFilledViewport) return
      const filled = await haveScrollbar()
      if (!isCurrentPageRequest(version)) return
      hasFilledViewport = filled
      if (filled) return
    }
  } catch (error) {
    if (isCurrentPageRequest(version)) {
      noMoreContent.value = true
      console.error('加载收藏内容失败:', error)
    }
  } finally {
    if (version === pageRequestVersion) {
      isLoading.value = false
      isFullPageLoading.value = false
    }
  }
}

async function getFavoriteResources(pn: number, version: number) {
  const all = searchScope.value === 'all'
  const res: FavoritesResult = await api.favorite.getFavoriteResources({
    media_id: all
      ? (favoriteCategories[0]?.id ?? selectedCategory.value!.id)
      : selectedCategory.value!.id,
    pn,
    ps: FAVORITE_VIDEO_PAGE_SIZE,
    keyword: activeKeyword.value,
    type: all ? 1 : 0,
  })
  if (!isCurrentPageRequest(version)) return
  if (res.code !== 0) {
    noMoreContent.value = true
    return
  }

  if (!all) activatedCategoryCover.value = res.data.info.cover
  const page = videoPages.accept(
    Array.isArray(res.data.medias) ? res.data.medias : [],
    getFavoriteResourceKey,
    res.data.has_more,
  )
  if (page.added.length) favoriteResources.value = [...favoriteResources.value, ...page.added]
  noMoreContent.value = !page.hasMore
}

async function getFavoriteSeasonResources(seasonId: number, pn: number, requestVersion: number) {
  const page = await fetchFavoriteSeasonPage(
    seasonId,
    pn,
    FAVORITE_SEASON_PAGE_SIZE,
    selectedSeason.value?.type,
  )
  if (!isCurrentPageRequest(requestVersion)) return

  if (!page.ok) {
    noMoreContent.value = true
    loadedSeasonComplete.value = false
    return
  }

  if (page.mediaCount && page.mediaCount > 0) loadedSeasonCount = page.mediaCount
  const merged = mergeFavoriteSeasonPage({
    pn,
    pageMedias: page.pageMedias,
    mediaCount: loadedSeasonCount,
    hasMore: page.hasMore,
    previousMedias: loadedSeasonMedias.value,
    pageSize: FAVORITE_SEASON_PAGE_SIZE,
  })

  // 合集卡片隐藏作者信息，直接展示列表，不额外请求 UP 主头像。
  loadedSeasonMedias.value = merged.medias
  loadedSeasonComplete.value = merged.complete
  noMoreContent.value = !merged.hasMore
  activatedCategoryCover.value = page.cover || selectedSeason.value?.cover || ''
  favoriteResources.value = loadedSeasonMedias.value.map(normalizeSeasonMedia)
}

async function getFavoriteArticles(pn: number, requestVersion: number) {
  try {
    const res: FavoriteArticlesResult = await api.favorite.getFavoriteArticles({
      page: pn,
      page_size: FAVORITE_ARTICLE_PAGE_SIZE,
      offset: pn === 1 ? '' : articleFavoriteOffset.value,
      timezone_offset: new Date().getTimezoneOffset(),
      web_location: '333.1387',
    })

    if (!isCurrentPageRequest(requestVersion)) return

    if (res.code !== 0) {
      noMoreContent.value = true
      toast.error(res.message || t('favorites.article_load_failed'))
      return
    }

    const pageArticles = Array.isArray(res.data?.items)
      ? res.data.items.filter(
          (item): item is FavoriteArticle => item != null && Boolean(item.opus_id),
        )
      : []
    if (pageArticles.length > 0) {
      favoriteArticles.value = [...favoriteArticles.value, ...pageArticles]
    }

    const nextOffset = res.data?.offset
    articleFavoriteOffset.value =
      nextOffset != null && nextOffset !== ''
        ? String(nextOffset)
        : (pageArticles.at(-1)?.opus_id ?? '')

    const hasMore = Boolean(res.data?.has_more) && pageArticles.length > 0
    // polymer 接口无 total，仅在没有更多时用已加载条数作为总数
    if (!hasMore) articleFavoriteCount.value = favoriteArticles.value.length

    if (favoriteArticles.value[0])
      activatedCategoryCover.value = getFavoriteArticleCover(favoriteArticles.value[0])

    noMoreContent.value = !hasMore
  } catch {
    if (!isCurrentPageRequest(requestVersion)) return
    noMoreContent.value = true
    toast.error(t('favorites.article_load_failed'))
  }
}

function handleFavoriteViewChange(view: FavoriteView) {
  if (view === favoriteView.value) return

  closeBatchManage()
  exitSidebarManage()
  closeItemMenu()
  favoriteView.value = view
  searchScope.value = 'current'

  if (view === 'video' && !selectedCategory.value) selectedCategory.value = favoriteCategories[0]
  else if (view === 'season' && !selectedSeason.value)
    selectedSeason.value = collectedFavoriteSeasons[0]

  loadSelectedContent()
}

function changeCategory(categoryItem: CategoryItem) {
  closeBatchManage()
  exitSidebarManage()
  closeItemMenu()
  favoriteView.value = 'video'
  searchScope.value = 'current'
  selectedCategory.value = categoryItem
  loadSelectedContent()
}

function changeSeason(seasonItem: CollectedFavoriteSeason) {
  closeBatchManage()
  exitSidebarManage()
  closeItemMenu()
  favoriteView.value = 'season'
  searchScope.value = 'current'
  selectedSeason.value = seasonItem
  loadSelectedContent()
}

function handleSearch() {
  if (favoriteView.value !== 'video') return
  activeKeyword.value = keyword.value.trim()

  closeBatchManage()
  exitSidebarManage()
  closeItemMenu()
  loadSelectedContent()
}

function handleSearchScopeChange() {
  handleSearch()
}

function clearSearchKeyword() {
  if (!keyword.value && !activeKeyword.value) return

  keyword.value = ''
  handleSearch()
}

async function handlePlayAll() {
  if (
    !isCurrentAccount() ||
    favoriteView.value === 'article' ||
    searchScope.value === 'all' ||
    isResolvingSeasonPlayAll.value
  )
    return

  if (favoriteView.value === 'season') {
    if (!selectedSeason.value) return

    const version = contentRequestVersion
    isResolvingSeasonPlayAll.value = true
    try {
      const result = await resolveFavoriteSeasonPlayAllUrl({
        seasonId: selectedSeason.value.id,
        type: selectedSeason.value.type,
        link: selectedSeason.value.link,
        bvid: selectedSeason.value.bvid,
        mode: settings.value.collectedSeasonPlayAllMode,
        preloaded: {
          medias: loadedSeasonMedias.value,
          complete: loadedSeasonComplete.value,
          expectedCount: loadedSeasonCount,
        },
      })
      if (version !== contentRequestVersion || !isCurrentAccount()) return
      if (result.usedFallback && result.reason !== 'beginning')
        toast.warning(t('favorites.season_play_all_fallback'))
      openLinkToNewTab(result.url)
    } finally {
      if (version === contentRequestVersion) isResolvingSeasonPlayAll.value = false
    }
    return
  }

  if (selectedCategory.value)
    openLinkToNewTab(
      localizeBilibiliUrl(`https://www.bilibili.com/list/ml${selectedCategory.value.id}`),
    )
}

function jumpToLoginPage() {
  location.href = 'https://passport.bilibili.com/login'
}

// 点击即取消收藏，卡片保留在原位并显示可撤销遮罩
async function handleUnfavorite(favoriteResource: FavoriteResource) {
  const resourceKey = getFavoriteResourceKey(favoriteResource)
  const categoryId = resourceFolderId.value
  if (!categoryId || !isCurrentAccount() || removeStatuses.has(resourceKey)) return

  const requestVersion = contentRequestVersion
  removeStatuses.set(resourceKey, { categoryId, status: 'removing' })
  // 从响应式 Map 取代理引用，避免原始对象与 Proxy 比较恒不等且绕过响应式更新
  const removeState = removeStatuses.get(resourceKey)
  if (!removeState) return

  const resumePagination = pauseVideoPagination()
  let success = false
  try {
    const res = await api.favorite.patchDelFavoriteResources({
      resources: resourceKey,
      media_id: categoryId,
      csrf: getCSRF(),
    })
    if (!isCurrentAccount()) return
    if (res.code !== 0) {
      toast.error(res.message)
      return
    }

    success = true
    const category = favoriteCategories.find((item) => item.id === categoryId)
    if (category) category.media_count = Math.max(0, category.media_count - 1)
    // 卡片保留在原位，显示还原按钮；若期间已切入批量管理，则直接移出避免被再次选中
    if (
      requestVersion === contentRequestVersion &&
      removeStatuses.get(resourceKey) === removeState
    ) {
      if (isBatchManaging.value) {
        removeStatuses.delete(resourceKey)
        favoriteResources.value = favoriteResources.value.filter(
          (item) => getFavoriteResourceKey(item) !== resourceKey,
        )
        selectedResourceKeys.value = selectedResourceKeys.value.filter((key) => key !== resourceKey)
        hasFilledViewport = false
      } else {
        removeState.status = 'removed'
      }
      adjustVideoPagination(1)
    }
    notifyTopBarFavoritesChanged()
  } catch (error) {
    console.error('取消收藏失败:', error)
  } finally {
    if (!success && removeStatuses.get(resourceKey) === removeState)
      removeStatuses.delete(resourceKey)
    resumePagination()
  }
}

async function restoreFavorite(favoriteResource: FavoriteItem) {
  const resourceKey = getFavoriteResourceKey(favoriteResource)
  const removeState = removeStatuses.get(resourceKey)
  if (
    removeState?.status !== 'removed' ||
    removeState.categoryId !== resourceFolderId.value ||
    !isCurrentAccount()
  )
    return

  const { categoryId } = removeState
  const requestVersion = contentRequestVersion
  const resumePagination = pauseVideoPagination()
  removeState.status = 'restoring'
  try {
    const res = await api.favorite.updateVideoFavorites({
      rid: favoriteResource.id,
      type: favoriteResource.type,
      add_media_ids: String(categoryId),
      del_media_ids: '',
      csrf: getCSRF(),
    })
    if (!isCurrentAccount()) return
    if (res.code !== 0) {
      toast.error(res.message)
      return
    }

    const category = favoriteCategories.find((item) => item.id === categoryId)
    if (category) category.media_count += 1
    if (
      requestVersion === contentRequestVersion &&
      removeStatuses.get(resourceKey) === removeState
    ) {
      removeStatuses.delete(resourceKey)
      // 还原可能插回列表头，保留较早的翻页起点，交由去重吸收重叠项。
      adjustVideoPagination(0)
    }
    notifyTopBarFavoritesChanged()
  } catch (error) {
    console.error('重新收藏失败:', error)
  } finally {
    if (removeStatuses.get(resourceKey) === removeState && removeState.status === 'restoring')
      removeState.status = 'removed'
    resumePagination()
  }
}

// 收起已取消收藏的占位卡片：条目已从服务器移除，这里仅移出本地列表并清除状态
// 仅在取消收藏已完成（removed）时可收起，避免请求进行中收起导致状态不一致
function dismissRemovedFavorite(favoriteResource: FavoriteItem) {
  const resourceKey = getFavoriteResourceKey(favoriteResource)
  if (removeStatuses.get(resourceKey)?.status !== 'removed') return

  const next = favoriteResources.value.filter(
    (item) => getFavoriteResourceKey(item) !== resourceKey,
  )
  if (next.length !== favoriteResources.value.length) {
    favoriteResources.value = next
    hasFilledViewport = false
  }
  removeStatuses.delete(resourceKey)
}

function getFavoriteRemovedState(item: FavoriteItem): VideoCardRemovedState | undefined {
  const removeState = removeStatuses.get(getFavoriteResourceKey(item))
  if (!removeState) return undefined

  return {
    message: t('favorites.unfavorited'),
    pending: removeState.status !== 'removed',
    onUndo: () => void restoreFavorite(item),
    onDismiss: removeState.status === 'removed' ? () => dismissRemovedFavorite(item) : undefined,
  }
}

function isMusic(item: FavoriteResource) {
  return item.link.includes('bilibili://music')
}

function transformFavoriteItem(item: FavoriteItem): Video {
  return {
    id: item.id,
    duration: item.duration,
    title: item.title,
    cover: item.cover,
    author: {
      name: item.upper.name,
      authorFace: item.upper.face,
      mid: item.upper.mid,
    },
    view: item.cnt_info.play,
    danmaku: item.cnt_info.danmaku,
    publishedTimestamp: item.pubtime,
    favoriteTimestamp: isValidUnixTimestamp(item.fav_time) ? item.fav_time : undefined,
    bvid: isMusic(item) ? undefined : item.bvid,
    url: isMusic(item) ? `https://www.bilibili.com/audio/au${item.id}` : undefined,
    threePointV2: [],
  }
}

function normalizeSeasonMedia(item: FavoriteSeasonMedia): FavoriteItem {
  return {
    id: item.id,
    type: item.type ?? 2,
    title: item.title,
    cover: item.cover,
    intro: item.intro || '',
    page: item.page ?? 1,
    duration: item.duration,
    upper: {
      mid: item.upper.mid,
      name: item.upper.name,
      face: item.upper.face || '',
    },
    attr: item.attr ?? 0,
    cnt_info: {
      ...item.cnt_info,
      play_switch: 0,
      reply: 0,
      view_text_1: '',
    },
    link: item.bvid ? `https://www.bilibili.com/video/${item.bvid}` : '',
    ctime: item.pubtime,
    pubtime: item.pubtime,
    // 订阅视频合集（type=21）不提供 fav_time，不能拿发布时间伪造收藏时间。
    fav_time: isValidUnixTimestamp(item.fav_time) ? item.fav_time : 0,
    bv_id: item.bvid,
    bvid: item.bvid,
    season: null,
    ogv: null,
    ugc: {
      first_cid: 0,
    },
  }
}

function getFavoriteArticleCover(item: FavoriteArticle) {
  return item.cover?.url || ''
}

function normalizeFavoriteArticleUrl(url: string) {
  if (url.startsWith('//')) return `https:${url}`
  if (url.startsWith('/')) return `https://www.bilibili.com${url}`
  return url
}

function getFavoriteArticleUrl(item: FavoriteArticle) {
  if (item.jump_url) return normalizeFavoriteArticleUrl(item.jump_url)
  return `https://www.bilibili.com/opus/${item.opus_id}`
}

function transformFavoriteArticle(item: FavoriteArticle) {
  const mid = item.author?.mid
  return {
    id: item.opus_id,
    url: getFavoriteArticleUrl(item),
    title: item.content || '',
    cover: getFavoriteArticleCover(item),
    author: item.author?.name || '',
    authorMid: mid != null && mid !== '' ? Number(mid) : undefined,
    authorFace: item.author?.face || undefined,
    view: item.stat?.view || undefined,
    like: item.stat?.like || undefined,
    publishTime: item.pub_time || undefined,
  }
}
</script>

<template>
  <div v-if="getCSRF()" class="favorites-old-page">
    <main class="favorites-old-main">
      <h3 class="bew-page-heading favorites-main-heading">
        {{ selectedContentTitle }} ({{ selectedContentCount }})
      </h3>

      <div v-if="favoriteView === 'video'" class="favorites-toolbar bew-toolbar-controls">
        <Transition name="fade">
          <div v-if="!isBatchManaging" key="search" class="toolbar-search-group">
            <Select
              v-model="searchScope"
              class="search-scope-select"
              :options="searchScopeOptions"
              @change="handleSearchScopeChange"
            />
            <Input
              v-model="keyword"
              class="favorites-search-input"
              :placeholder="
                searchScope === 'all'
                  ? t('favorites.global_search_placeholder')
                  : t('favorites.search_placeholder')
              "
              :aria-label="
                searchScope === 'all'
                  ? t('favorites.global_search_placeholder')
                  : t('favorites.search_placeholder')
              "
              @enter="handleSearch"
            >
              <template #suffix>
                <button
                  v-if="keyword || activeKeyword"
                  type="button"
                  class="bew-toolbar-search-clear"
                  :aria-label="t('favorites.clear_search')"
                  :title="t('favorites.clear_search')"
                  @click="clearSearchKeyword"
                >
                  <span class="bew-control-icon i-tabler-x" aria-hidden="true" />
                </button>
              </template>
            </Input>
            <Button
              type="secondary"
              :disabled="searchScope === 'all' && !keyword.trim()"
              @click="handleSearch"
            >
              <template #left>
                <div i-tabler:search />
              </template>
              {{ t('common.search') }}
            </Button>
          </div>
          <div v-else key="batch" class="toolbar-batch-group">
            <Button
              type="secondary"
              :disabled="favoriteResources.length === 0 || isBatchOperating"
              @click="toggleSelectAllCurrentPage"
            >
              <template #left>
                <div :class="isAllCurrentPageSelected ? 'i-tabler:checkbox' : 'i-tabler:square'" />
              </template>
              {{
                isAllCurrentPageSelected
                  ? t('favorites.batch_unselect_all')
                  : t('favorites.batch_select_all')
              }}
            </Button>
            <span class="batch-selected-count bew-toolbar-note">
              {{ t('favorites.batch_selected_count', { count: selectedCount }) }}
            </span>
            <Button
              type="secondary"
              :disabled="
                selectedCount === 0 || targetCategoryOptions.length === 0 || isBatchOperating
              "
              @click="openBatchTransferDialog('copy')"
            >
              <template #left>
                <div i-tabler:copy />
              </template>
              {{ t('favorites.batch_copy') }}
            </Button>
            <Button
              type="secondary"
              :disabled="
                selectedCount === 0 || targetCategoryOptions.length === 0 || isBatchOperating
              "
              @click="openBatchTransferDialog('move')"
            >
              <template #left>
                <div i-tabler:folder-symlink />
              </template>
              {{ t('favorites.batch_move') }}
            </Button>
            <Button
              type="error"
              :disabled="selectedCount === 0 || isBatchOperating"
              @click="handleBatchDelete"
            >
              <template #left>
                <div i-tabler:trash />
              </template>
              {{ t('favorites.batch_unfavorite') }}
            </Button>
          </div>
        </Transition>

        <div v-if="resourceFolderId" class="toolbar-action-group">
          <Button
            :type="isBatchManaging ? 'tertiary' : 'secondary'"
            :disabled="isBatchOperating"
            @click="toggleBatchManage"
          >
            <template #left>
              <div :class="isBatchManaging ? 'i-tabler:x' : 'i-tabler:list-check'" />
            </template>
            {{ isBatchManaging ? t('common.operation.cancel') : t('favorites.batch_manage') }}
          </Button>
        </div>
      </div>

      <template v-if="favoriteView === 'article'">
        <div v-if="favoriteArticles.length > 0" class="article-favorites-content">
          <div class="article-favorites-grid">
            <ArticleCard
              v-for="article in favoriteArticles"
              :key="article.opus_id"
              v-bind="transformFavoriteArticle(article)"
            />
          </div>
          <div v-if="isLoading" class="content-loading">
            <Loading />
          </div>
          <Empty v-else-if="noMoreContent" :description="t('common.no_more_content')" />
        </div>
        <div
          v-else-if="isLoading || isFullPageLoading"
          class="content-loading content-loading--initial"
        >
          <Loading />
        </div>
        <Empty v-else :description="t('common.no_data')" />
      </template>

      <template v-else>
        <Empty
          v-if="
            favoriteView === 'video' &&
            searchScope === 'all' &&
            !activeKeyword &&
            favoriteResources.length === 0 &&
            !isLoading
          "
          :description="t('favorites.global_search_hint')"
        />

        <VideoCardGrid
          v-else
          :items="favoriteResources"
          :transform-item="transformFavoriteItem"
          :get-item-key="getFavoriteItemKey"
          grid-layout="adaptive"
          :initial-skeleton-count="favoriteView === 'season' ? FAVORITE_SEASON_PAGE_SIZE : 20"
          disable-content-visibility
          always-recycle-cards
          :loading="isLoading || isFullPageLoading"
          :no-more-content="noMoreContent"
          :empty-description="$t('common.no_more_content')"
          :more-btn="favoriteView === 'video' && !isBatchManaging"
          :hide-author="favoriteView === 'season'"
          :card-click-handler="isBatchManaging ? handleFavoriteCardClick : undefined"
          :show-preview="!isBatchManaging"
          :get-removed-state="resourceFolderId ? getFavoriteRemovedState : undefined"
          :cover-top-left-always-visible="isBatchManaging"
          enable-row-padding
          @refresh="handleGridRefresh"
          @load-more="loadNextPage"
        >
          <template v-if="resourceFolderId" #coverTopLeft="{ item }">
            <button
              v-if="isBatchManaging"
              class="favorite-card-action"
              :class="{ selected: isSelectedFavoriteResource(item) }"
              @click.prevent.stop="toggleFavoriteResourceSelection(item)"
            >
              <Tooltip
                :content="$t('favorites.batch_select_item')"
                placement="bottom-left"
                type="dark"
              >
                <div
                  :class="
                    isSelectedFavoriteResource(item) ? 'i-tabler:checkbox' : 'i-tabler:square'
                  "
                />
              </Tooltip>
            </button>
            <button
              v-else
              class="favorite-card-action danger"
              @click.prevent.stop="handleUnfavorite(item)"
            >
              <Tooltip :content="$t('favorites.unfavorite')" placement="bottom-left" type="dark">
                <div i-ic-baseline-clear />
              </Tooltip>
            </button>
          </template>
        </VideoCardGrid>
      </template>

      <Dialog
        v-if="editFolderDialogVisible"
        :title="t('favorites.edit_folder_dialog_title')"
        width="420px"
        append-to-bewly-body
        :loading="isSidebarOperating"
        @close="closeEditFolderDialog"
        @confirm="handleEditFolderConfirm"
      >
        <div class="folder-edit-dialog">
          <Input
            v-model="editFolderTitle"
            :placeholder="t('favorites.edit_folder_placeholder')"
            @enter="handleEditFolderConfirm"
          />
          <div class="folder-visibility-field">
            <div class="folder-visibility-copy">
              <strong>{{ t('favorites.folder_visibility') }}</strong>
              <span>{{ t('favorites.folder_visibility_desc') }}</span>
            </div>
            <Radio
              v-model="editFolderPublic"
              :label="
                editFolderPublic ? t('favorites.folder_public') : t('favorites.folder_private')
              "
            />
          </div>
        </div>
      </Dialog>

      <Dialog
        v-if="batchTransferDialogVisible"
        :title="batchTransferDialogTitle"
        :desc="batchTransferDialogDesc"
        width="420px"
        content-max-height="420px"
        append-to-bewly-body
        :loading="isBatchOperating"
        @close="closeBatchTransferDialog"
        @confirm="handleBatchTransferConfirm"
      >
        <div class="batch-transfer-dialog">
          <button
            v-for="option in targetCategoryOptions"
            :key="option.value.id"
            class="batch-target-folder"
            :class="{ active: targetCategory?.id === option.value.id }"
            @click="selectTargetCategory(option.value)"
          >
            <span class="batch-target-folder-icon" i-tabler:folder />
            <span class="batch-target-folder-title">{{ option.label }}</span>
            <span class="batch-target-folder-count">{{ option.value.media_count }}</span>
            <span
              v-if="targetCategory?.id === option.value.id"
              class="batch-target-folder-check"
              i-tabler:check
            />
          </button>
        </div>
      </Dialog>
    </main>

    <aside class="favorites-old-sidebar">
      <div
        class="favorites-sidebar-panel"
        :class="{
          'favorites-sidebar-panel--cover': settings.enableSidebarCoverBlur,
          'bew-page-sidebar': !settings.enableSidebarCoverBlur,
        }"
      >
        <div
          v-if="settings.enableSidebarCoverBlur"
          class="favorites-sidebar-background"
          aria-hidden="true"
        >
          <div />
          <img
            v-if="selectedContentCover"
            :src="removeHttpFromUrl(`${selectedContentCover}@480w_270h_1c`)"
            alt=""
          />
        </div>

        <div class="favorites-sidebar-content">
          <picture class="favorites-sidebar-cover">
            <img
              v-if="selectedContentCover"
              :src="removeHttpFromUrl(`${selectedContentCover}@480w_270h_1c`)"
              :alt="selectedContentTitle"
            />
            <span
              v-else
              :class="favoriteView === 'article' ? 'i-tabler:article' : 'i-tabler:folder-star'"
            />
          </picture>

          <div class="favorites-sidebar-title">
            <h3 class="bew-page-heading">
              {{ selectedContentTitle }}
            </h3>
            <p>
              {{
                favoriteView === 'article'
                  ? t('favorites.article_count', { count: selectedContentCount })
                  : t('favorites.video_count', { count: selectedContentCount })
              }}
            </p>
          </div>

          <div class="sidebar-mode-row">
            <div
              class="favorite-view-control bew-segment-control bew-segment-control--surface"
              :class="{
                'bew-segment-control--solid': !settings.enableFrostedGlass,
              }"
              role="group"
              :aria-label="t('favorites.view_type')"
            >
              <SegmentIndicator
                :active-key="favoriteView"
                :white="settings.enableSidebarCoverBlur"
              />
              <button
                v-for="option in favoriteViewOptions"
                :key="option.value"
                type="button"
                class="favorite-view-option bew-segment-control__item"
                data-segment-item
                :data-active="favoriteView === option.value ? 'true' : undefined"
                :aria-pressed="favoriteView === option.value"
                @click="handleFavoriteViewChange(option.value)"
              >
                {{ option.label }}
              </button>
            </div>
            <Tooltip :content="t('favorites.sidebar_manage')" placement="left" type="dark">
              <button
                class="sidebar-manage-toggle"
                :class="{ active: sidebarManageSection !== null }"
                :disabled="favoriteView === 'article'"
                :aria-label="t('favorites.sidebar_manage')"
                @click="toggleCurrentSidebarManage"
              >
                <span
                  :class="sidebarManageSection ? 'i-tabler:x' : 'i-tabler:adjustments-horizontal'"
                />
              </button>
            </Tooltip>
          </div>

          <div v-if="isManagingFolder" class="sidebar-manage-bar">
            <button class="sidebar-manage-select" @click="toggleSelectAllFolders">
              <span :class="isAllFoldersSelected ? 'i-tabler:checkbox' : 'i-tabler:square'" />
              {{ isAllFoldersSelected ? t('favorites.unselect_all') : t('favorites.select_all') }}
            </button>
            <span class="sidebar-selected-count">{{ selectedFolderCount }}</span>
            <Tooltip :content="t('favorites.edit_folder')" placement="left" type="dark">
              <button
                class="sidebar-manage-action"
                :disabled="!canEditSelectedFolder || isSidebarOperating"
                :aria-label="t('favorites.edit_folder')"
                @click="openEditFolderDialog"
              >
                <span i-tabler:edit />
              </button>
            </Tooltip>
            <Tooltip :content="t('common.operation.delete')" placement="left" type="dark">
              <button
                class="sidebar-manage-action danger"
                :disabled="selectedFolderCount === 0 || isSidebarOperating"
                :aria-label="t('common.operation.delete')"
                @click="handleBatchDeleteFolders"
              >
                <span i-tabler:trash />
              </button>
            </Tooltip>
          </div>

          <div v-else-if="isManagingSeason" class="sidebar-manage-bar">
            <button class="sidebar-manage-select" @click="toggleSelectAllSeasons">
              <span :class="isAllSeasonsSelected ? 'i-tabler:checkbox' : 'i-tabler:square'" />
              {{ isAllSeasonsSelected ? t('favorites.unselect_all') : t('favorites.select_all') }}
            </button>
            <span class="sidebar-selected-count">{{ selectedSeasonCount }}</span>
            <Tooltip :content="t('favorites.unfavorite')" placement="left" type="dark">
              <button
                class="sidebar-manage-action danger"
                :disabled="selectedSeasonCount === 0 || isSidebarOperating"
                :aria-label="t('favorites.unfavorite')"
                @click="handleBatchUnfavSeasons"
              >
                <span i-tabler:star-off />
              </button>
            </Tooltip>
          </div>

          <Button
            v-else-if="favoriteView !== 'article'"
            type="secondary"
            class="sidebar-play-all"
            block
            strong
            :disabled="searchScope === 'all' || isResolvingSeasonPlayAll"
            @click="handlePlayAll"
          >
            <template #left>
              <div i-tabler:player-play />
            </template>
            {{ t('common.play_all') }}
          </Button>

          <nav class="favorites-old-nav" :aria-label="selectedContentTitle">
            <ul v-if="favoriteView === 'video'" class="category-list">
              <li
                v-for="item in favoriteCategories"
                :key="`video:${item.id}`"
                class="category-item"
                :class="{
                  'row-active': !isManagingFolder && selectedCategory?.id === item.id,
                  'row-selected': isManagingFolder && selectedFolderIds.includes(item.id),
                  'row-disabled': isFullPageLoading,
                }"
              >
                <button
                  type="button"
                  class="category-nav-item category-nav-item--folder"
                  :class="{
                    'category-nav-item--reserve-more':
                      !isManagingFolder && item.id === defaultFolderId,
                    active: !isManagingFolder && selectedCategory?.id === item.id,
                    selected: isManagingFolder && selectedFolderIds.includes(item.id),
                    locked: isManagingFolder && item.id === defaultFolderId,
                  }"
                  :aria-current="
                    !isManagingFolder && selectedCategory?.id === item.id ? 'true' : undefined
                  "
                  :aria-disabled="
                    isManagingFolder && item.id === defaultFolderId ? 'true' : undefined
                  "
                  :disabled="isFullPageLoading"
                  @click="handleCategoryItemClick(item)"
                >
                  <span
                    v-if="isManagingFolder"
                    class="category-icon"
                    :class="
                      item.id === defaultFolderId
                        ? 'i-tabler:lock'
                        : selectedFolderIds.includes(item.id)
                          ? 'i-tabler:checkbox'
                          : 'i-tabler:square'
                    "
                  />
                  <span v-else class="category-icon" i-tabler:folder />
                  <span class="category-title">{{ item.title }}</span>
                  <Tooltip
                    :content="
                      isFavoriteFolderPrivate(item)
                        ? t('favorites.folder_private')
                        : t('favorites.folder_public')
                    "
                    placement="left"
                    type="dark"
                  >
                    <span
                      class="category-visibility"
                      :class="isFavoriteFolderPrivate(item) ? 'i-tabler:lock' : 'i-tabler:world'"
                      :aria-label="
                        isFavoriteFolderPrivate(item)
                          ? t('favorites.folder_private')
                          : t('favorites.folder_public')
                      "
                    />
                  </Tooltip>
                  <span class="category-count">{{ item.media_count }}</span>
                </button>
                <button
                  v-if="!isManagingFolder && item.id !== defaultFolderId"
                  type="button"
                  class="item-more-btn"
                  :disabled="isFullPageLoading"
                  :aria-label="t('favorites.sidebar_manage')"
                  aria-haspopup="menu"
                  :aria-expanded="
                    itemMenuTarget?.type === 'folder' && itemMenuTarget.id === item.id
                  "
                  @click.prevent.stop="openItemMenu('folder', item.id, $event)"
                >
                  <span i-mingcute:more-2-line />
                </button>
              </li>
            </ul>

            <ul v-else-if="favoriteView === 'season'" class="category-list">
              <li
                v-for="item in collectedFavoriteSeasons"
                :key="`season:${item.id}`"
                class="category-item"
                :class="{
                  'row-active': !isManagingSeason && selectedSeason?.id === item.id,
                  'row-selected': isManagingSeason && selectedSeasonIds.includes(item.id),
                  'row-disabled': isFullPageLoading,
                }"
              >
                <button
                  type="button"
                  class="category-nav-item"
                  :class="{
                    active: !isManagingSeason && selectedSeason?.id === item.id,
                    selected: isManagingSeason && selectedSeasonIds.includes(item.id),
                  }"
                  :aria-current="
                    !isManagingSeason && selectedSeason?.id === item.id ? 'true' : undefined
                  "
                  :disabled="isFullPageLoading"
                  @click="handleSeasonItemClick(item)"
                >
                  <span
                    v-if="isManagingSeason"
                    class="category-icon"
                    :class="
                      selectedSeasonIds.includes(item.id) ? 'i-tabler:checkbox' : 'i-tabler:square'
                    "
                  />
                  <span v-else class="category-icon" i-tabler:stack-2 />
                  <span class="category-title">{{ item.title }}</span>
                  <span class="category-count">{{ item.media_count }}</span>
                </button>
                <button
                  v-if="!isManagingSeason"
                  type="button"
                  class="item-more-btn"
                  :disabled="isFullPageLoading"
                  :aria-label="t('favorites.sidebar_manage')"
                  aria-haspopup="menu"
                  :aria-expanded="
                    itemMenuTarget?.type === 'season' && itemMenuTarget.id === item.id
                  "
                  @click.prevent.stop="openItemMenu('season', item.id, $event)"
                >
                  <span i-mingcute:more-2-line />
                </button>
              </li>
            </ul>

            <div v-else class="article-nav-item">
              <span class="category-icon" i-tabler:article />
              <span class="category-title">{{ t('favorites.article_section_title') }}</span>
              <span class="category-count">{{ selectedContentCount }}</span>
            </div>
            <template v-if="favoriteView !== 'article'">
              <Loading v-if="sidebarLoading[favoriteView]" />
              <div
                v-else-if="sidebarFailed[favoriteView]"
                flex="~ col items-center gap-2"
                shrink-0
                p-3
              >
                <span role="status">{{ t('common.load_failed') }}</span>
                <Button type="secondary" size="small" @click="loadSidebar(favoriteView)">
                  {{ t('common.operation.refresh') }}
                </Button>
              </div>
            </template>
          </nav>

          <ContextMenu
            v-if="itemMenuTarget"
            :options="itemMenuOptions"
            :menu-styles="itemMenuStyles"
            @select="handleItemMenuSelect"
            @close="closeItemMenu"
          />
        </div>
      </div>
    </aside>
  </div>
  <Empty v-else mt-6 :description="t('common.please_log_in_first')">
    <Button type="primary" @click="jumpToLoginPage()">
      {{ $t('common.login') }}
    </Button>
  </Empty>
</template>

<style lang="scss" scoped>
.favorites-old-page {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-4);
  // Keep the page's containing block as tall as the main list; the desktop
  // sidebar can then stay pinned independently of grid height recalculation.
  align-items: stretch;
}

.favorites-old-main {
  order: 2;
  width: 100%;
  min-width: 0;
  min-height: 100vh;
  margin-bottom: var(--bew-space-6);
}

.favorites-main-heading {
  margin: 0 0 var(--bew-space-6);
  color: var(--bew-text-1);
}

.favorites-old-sidebar {
  position: relative;
  order: 1;
  width: 100%;
  align-self: stretch;
}

.favorites-sidebar-panel {
  position: relative;
  width: 100%;
  height: 230px;
  margin: var(--bew-space-10) 0;
  overflow: hidden;
  color: var(--favorites-sidebar-text);

  --favorites-sidebar-text: var(--bew-text-1);
  --favorites-sidebar-text-muted: var(--bew-control-surface-muted);
  --favorites-sidebar-text-subtle: var(--bew-control-surface-muted);
  --favorites-sidebar-hover: var(--bew-fill-2);
  --favorites-sidebar-active: var(--bew-control-surface-active);
  --favorites-sidebar-active-text: var(--bew-text-1);
  --favorites-sidebar-control: var(--bew-control-surface-background);
  --favorites-sidebar-control-hover: var(--bew-control-surface-hover);
  --favorites-sidebar-control-border: var(--bew-control-surface-border);
  --favorites-sidebar-filter: var(--bew-control-surface-filter);
  --favorites-sidebar-edge: inset 0 0 0 1px var(--favorites-sidebar-control-border);
  --favorites-sidebar-scrollbar: var(--bew-fill-3);
}

.favorites-sidebar-panel--cover {
  --favorites-sidebar-text: #fff;
  --favorites-sidebar-text-muted: rgba(255, 255, 255, 0.82);
  --favorites-sidebar-text-subtle: rgba(255, 255, 255, 0.72);
  --favorites-sidebar-hover: rgba(255, 255, 255, 0.16);
  // 封面本身已模糊，控件仅叠加底色，保持白字对比度。
  --favorites-sidebar-filter: none;
  --favorites-sidebar-active: var(--bew-segment-item-active-bg-white);
  --favorites-sidebar-active-text: #fff;
  --favorites-sidebar-control: rgba(255, 255, 255, 0.28);
  --favorites-sidebar-control-hover: rgba(255, 255, 255, 0.36);
  --favorites-sidebar-control-border: rgba(255, 255, 255, 0.32);
  --favorites-sidebar-scrollbar: rgba(255, 255, 255, 0.35);
  background: transparent;
  border-radius: var(--bew-panel-radius);
  box-shadow: none;
}

.favorites-sidebar-background {
  position: absolute;
  z-index: 0;
  inset: 0;
}

.favorites-sidebar-background div {
  position: absolute;
  z-index: 1;
  background: var(--bew-sidebar-cover-mask);
  inset: 0;
}

.favorites-sidebar-background img {
  position: absolute;
  z-index: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  filter: blur(40px);
  transform: scale(1.12);
}

.favorites-sidebar-content {
  position: absolute;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-4);
  padding: var(--bew-space-6);
  overflow: auto;
  overscroll-behavior: contain;
  inset: 0;
}

.favorites-sidebar-cover {
  display: none;
  place-items: center;
  flex: 0 0 auto;
  width: 100%;
  overflow: hidden;
  color: var(--favorites-sidebar-text-subtle);
  background: var(--bew-skeleton);
  border-radius: var(--bew-media-radius);
  box-shadow: 0 16px 24px -12px rgba(0, 0, 0, 0.36);
  aspect-ratio: 16 / 9;
}

.favorites-sidebar-content > :deep(.b-button) {
  flex: 0 0 auto;
  min-height: var(--bew-control-height);
}

.favorites-sidebar-title {
  flex-shrink: 0;
}

.favorites-sidebar-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.favorites-sidebar-cover span {
  width: var(--bew-icon-size-xl);
  height: var(--bew-icon-size-xl);
}

.favorites-sidebar-title h3,
.favorites-sidebar-title p {
  margin: 0;
  color: var(--favorites-sidebar-text);
}

.favorites-sidebar-panel--cover .favorites-sidebar-title h3,
.favorites-sidebar-panel--cover .favorites-sidebar-title p {
  text-shadow: 0 0 12px rgba(0, 0, 0, 0.3);
}

.favorites-sidebar-title p {
  margin-top: var(--bew-space-1);
  color: var(--favorites-sidebar-text-muted);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
  opacity: 0.76;
}

.favorite-view-control {
  --bew-segment-surface-background: var(--favorites-sidebar-control);
  --bew-segment-surface-filter: var(--favorites-sidebar-filter);
  --bew-segment-surface-shadow: var(--favorites-sidebar-edge);
  --bew-control-border-color: var(--favorites-sidebar-control-border);
  --bew-control-radius: var(--bew-interactive-radius);
  --bew-control-item-radius: var(--bew-radius-sm);
  --bew-segment-item-color: var(--favorites-sidebar-text-muted);
  --bew-segment-item-hover-current-color: var(--favorites-sidebar-text);
  --bew-segment-item-hover-current-bg: var(--favorites-sidebar-hover);
  --bew-segment-item-focus-color: var(--favorites-sidebar-text);
  --bew-segment-item-focus-bg: var(--favorites-sidebar-hover);
  --bew-segment-item-current-color: var(--favorites-sidebar-active-text);
  --bew-segment-item-active-bg: var(--bew-theme-color-20);
  --bew-segment-item-active-shadow: none;
  --bew-segment-item-focus-ring-color: var(--bew-theme-color-80);

  flex: 1 1 auto;
  min-width: 0;
}

.favorites-sidebar-panel--cover .favorite-view-control {
  --bew-segment-item-active-bg: var(--bew-segment-item-active-bg-white);
  --bew-segment-item-active-shadow: var(--bew-segment-item-active-shadow-white);
  --bew-segment-item-focus-ring-color: rgba(255, 255, 255, 0.72);
  text-shadow: 0 1px 6px rgba(0, 0, 0, 0.24);
}

.favorites-sidebar-panel .sidebar-play-all {
  --b-button-color: var(--favorites-sidebar-control);
  --b-button-color-hover: var(--favorites-sidebar-control-hover);
  --b-button-text-color: var(--favorites-sidebar-text);
  --b-button-shadow: var(--favorites-sidebar-edge);

  backdrop-filter: var(--favorites-sidebar-filter);
}

.favorite-view-option {
  flex: 1 1 0;
  min-width: 0;
  padding-inline: var(--bew-space-2);
}

.sidebar-mode-row {
  display: flex;
  flex: 0 0 auto;
  gap: var(--bew-space-2);
  align-items: center;
}

.sidebar-manage-toggle,
.sidebar-manage-action {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--favorites-sidebar-text);
  border: var(--bew-control-border-width) solid var(--favorites-sidebar-control-border);
  border-radius: var(--bew-interactive-radius);
  background: var(--favorites-sidebar-control);
  box-shadow: var(--favorites-sidebar-edge);
  backdrop-filter: var(--favorites-sidebar-filter);
  cursor: pointer;
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard),
    opacity var(--bew-duration-fast) var(--bew-ease-standard);
}

.sidebar-manage-toggle {
  box-sizing: border-box;
  width: var(--bew-control-height);
  height: var(--bew-control-height);
}

.sidebar-manage-toggle:hover:not(:disabled),
.sidebar-manage-toggle.active:not(:disabled),
.sidebar-manage-action:hover:not(:disabled) {
  color: var(--favorites-sidebar-text);
  background: var(--favorites-sidebar-control-hover);
}

.sidebar-manage-toggle:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

.sidebar-manage-action.danger:hover:not(:disabled) {
  background: var(--bew-error-color);
}

.sidebar-manage-toggle span,
.sidebar-manage-action span,
.sidebar-manage-select span {
  width: var(--bew-control-icon-size);
  height: var(--bew-control-icon-size);
}

.sidebar-manage-action:disabled {
  cursor: default;
  opacity: 0.4;
}

.sidebar-manage-bar {
  display: flex;
  flex: 0 0 auto;
  gap: var(--bew-space-1);
  align-items: center;
  min-height: var(--bew-control-height);
}

.sidebar-manage-select {
  display: flex;
  flex: 1 1 auto;
  gap: var(--bew-space-1);
  align-items: center;
  min-width: 0;
  padding: 0;
  overflow: hidden;
  color: var(--favorites-sidebar-text-muted);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-medium);
  line-height: var(--bew-line-height-control);
  white-space: nowrap;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.sidebar-manage-select:hover {
  color: var(--favorites-sidebar-text);
}

.sidebar-selected-count {
  color: var(--favorites-sidebar-text-subtle);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.favorites-old-nav {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.category-list {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--bew-space-1);
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow: auto;
  list-style: none;
}

.category-item {
  display: flex;
  align-items: stretch;
  width: 100%;
  border-radius: var(--bew-interactive-radius);
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard);
}

.category-item .category-nav-item {
  flex: 1 1 auto;
  min-width: 0;
}

.category-item:hover:not(.row-disabled):not(.row-active) {
  background: var(--favorites-sidebar-hover);
}

.category-item.row-active,
.article-nav-item {
  backdrop-filter: var(--favorites-sidebar-filter);
  box-shadow: var(--favorites-sidebar-edge);
}

.category-item.row-active,
.category-item.row-selected {
  background: var(--favorites-sidebar-active);
}

.item-more-btn {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  align-self: center;
  width: var(--bew-control-item-height);
  height: var(--bew-control-item-height);
  margin-right: var(--bew-space-1);
  padding: 0;
  overflow: hidden;
  color: var(--favorites-sidebar-text-subtle);
  border: 0;
  border-radius: var(--bew-interactive-radius);
  background: transparent;
  cursor: pointer;
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard);
}

.item-more-btn:hover {
  color: var(--favorites-sidebar-text);
  background: var(--favorites-sidebar-hover);
}

.item-more-btn span {
  width: var(--bew-control-icon-size);
  height: var(--bew-control-icon-size);
}

.category-nav-item,
.article-nav-item {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr) auto;
  gap: var(--bew-space-2);
  align-items: center;
  width: 100%;
  min-height: 40px;
  padding: var(--bew-space-2) var(--bew-space-3);
  color: var(--favorites-sidebar-text-muted);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-medium);
  line-height: var(--bew-line-height-control);
  text-align: left;
  border: 0;
  border-radius: var(--bew-interactive-radius);
  background: transparent;
}

.category-nav-item--reserve-more {
  // 默认收藏夹无更多菜单按钮，将对齐留白吸收到主按钮右侧内边距，让整行宽度均可点击。
  padding-right: calc(var(--bew-space-3) + var(--bew-control-item-height) + var(--bew-space-1));
}

.category-nav-item {
  cursor: pointer;
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard);
}

.category-nav-item--folder {
  grid-template-columns: 20px minmax(0, 1fr) auto auto;
}

.category-item:hover .category-nav-item:not(:disabled):not(.active) {
  color: var(--favorites-sidebar-text);
  background: transparent;
}

.category-nav-item.active {
  color: var(--favorites-sidebar-active-text);
  background: transparent;
}

.category-nav-item.selected {
  color: var(--favorites-sidebar-active-text);
  background: transparent;
}

.article-nav-item {
  color: var(--favorites-sidebar-active-text);
  background: var(--favorites-sidebar-active);
}

.category-nav-item.locked {
  cursor: default;
  opacity: 0.5;
}

.category-nav-item:disabled {
  cursor: default;
  opacity: 0.56;
}

@media (prefers-reduced-motion: reduce) {
  .sidebar-manage-toggle,
  .sidebar-manage-action,
  .category-item,
  .category-nav-item {
    transition: none;
  }
}

.category-icon {
  width: var(--bew-control-icon-size);
  height: var(--bew-control-icon-size);
}

.category-visibility {
  width: var(--bew-icon-size-sm);
  height: var(--bew-icon-size-sm);
  color: var(--favorites-sidebar-text-subtle);
  opacity: 1;
}

.category-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.category-count {
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
  opacity: 0.72;
}

.folder-edit-dialog {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-4);
}

.folder-visibility-field {
  display: flex;
  gap: var(--bew-space-4);
  align-items: center;
  justify-content: space-between;
  padding: var(--bew-space-3) var(--bew-space-4);
  border: 1px solid var(--bew-border-color);
  border-radius: var(--bew-interactive-radius);
  background: var(--bew-fill-1);
}

.folder-visibility-copy {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-1);
  min-width: 0;
}

.folder-visibility-copy strong {
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-control);
}

.folder-visibility-copy span {
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.favorites-toolbar {
  position: relative;
  display: flex;
  gap: var(--bew-space-2);
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  margin: var(--bew-space-3) 0;

  // 搜索组与批量组在同一槽位交叉淡入淡出：离场一侧脱离文档流，
  // 布局自第一帧起就由进场一侧决定，右侧开关按钮始终不移动，
  // 避免批量操作先出现在右侧再跳回左侧的两段式闪现。
  .fade-leave-active {
    position: absolute;
    top: 0;
    left: 0;
  }
}

.toolbar-search-group,
.toolbar-batch-group,
.toolbar-action-group {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-2);
  align-items: center;
}

.toolbar-search-group {
  flex: 1 1 auto;
  min-width: 0;
}

.toolbar-action-group {
  flex: 0 0 auto;
}

.batch-selected-count {
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
  white-space: nowrap;
}

.search-scope-select {
  flex: 0 0 120px;
}

.favorites-search-input {
  width: min(250px, 100%);
}

.article-favorites-content,
.article-favorites-grid {
  width: 100%;
}

.article-favorites-content,
.favorites-old-main > :deep(.video-card-grid-root) {
  margin-top: var(--bew-space-3);
}

.article-favorites-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--bew-space-4);
}

.content-loading {
  display: grid;
  place-items: center;
  min-height: 64px;
  padding: var(--bew-space-4);
}

.content-loading--initial {
  min-height: 240px;
}

.favorite-card-action {
  display: grid;
  place-items: center;
  min-width: 34px;
  height: 30px;
  margin: var(--bew-space-1);
  padding: 0 var(--bew-space-2);
  color: #fff;
  border: 0;
  border-radius: var(--bew-interactive-radius);
  background: rgba(0, 0, 0, 0.62);
  cursor: pointer;
  transition: background-color var(--bew-duration-fast) var(--bew-ease-standard);
}

.favorite-card-action:hover {
  background: var(--bew-theme-color);
}

.favorite-card-action.selected {
  background: var(--bew-theme-color);
}

.favorite-card-action.danger:hover {
  background: var(--bew-error-color);
}

.batch-transfer-dialog {
  display: grid;
  grid-template-columns: 1fr;
  gap: var(--bew-space-2);
  padding: var(--bew-space-0-5) 0 var(--bew-space-2);
}

.batch-target-folder {
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr) auto 20px;
  gap: var(--bew-space-3);
  align-items: center;
  width: 100%;
  min-height: 46px;
  padding: 0 var(--bew-space-4);
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-body);
  font-weight: var(--bew-font-weight-medium);
  line-height: var(--bew-line-height-body);
  text-align: left;
  border: 1px solid transparent;
  border-radius: var(--bew-interactive-radius);
  background: var(--bew-fill-1);
  cursor: pointer;
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    border-color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard);
}

.batch-target-folder:hover {
  background: var(--bew-fill-2);
}

.batch-target-folder.active {
  color: var(--bew-theme-color);
  border-color: var(--bew-theme-color);
  background: var(--bew-theme-color-10);
}

.batch-target-folder-icon,
.batch-target-folder-check {
  width: 18px;
  height: 18px;
}

.batch-target-folder-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.batch-target-folder-count {
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
}

.category-list {
  &::-webkit-scrollbar {
    width: 8px;
    height: 8px;
  }

  &::-webkit-scrollbar-track {
    background: transparent;
  }

  &::-webkit-scrollbar-thumb {
    background-color: var(--favorites-sidebar-scrollbar);
    border-radius: var(--bew-radius-full);
  }

  &::-webkit-scrollbar-corner {
    background: transparent;
  }
}

@media (min-width: 768px) {
  .favorites-old-page {
    flex-direction: row;
  }

  .favorites-old-main {
    order: 1;
    width: 60%;
  }

  .favorites-old-sidebar {
    position: sticky;
    top: calc(var(--bew-top-bar-height, 64px) + var(--bew-space-4));
    order: 2;
    width: 40%;
    align-self: flex-start;
  }

  .favorites-sidebar-panel {
    height: calc(100vh - 160px);
  }

  .favorites-sidebar-cover {
    display: grid;
  }
}

@media (min-width: 1024px) {
  .favorites-old-main {
    width: 70%;
  }

  .favorites-old-sidebar {
    width: 30%;
  }
}

@media (min-width: 1280px) {
  .favorites-old-main {
    width: 75%;
  }

  .favorites-old-sidebar {
    width: 25%;
  }
}

@media (max-width: 767px) {
  .favorites-toolbar {
    flex-wrap: wrap;
    width: 100%;
  }

  .favorites-search-input {
    flex: 1 1 200px;
  }
}

@media (max-width: 640px) {
  .article-favorites-grid {
    grid-template-columns: 1fr;
  }
}
</style>
