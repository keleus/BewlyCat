<script setup lang="ts">
import { useInfiniteScroll } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { settings } from '~/logic'
import { useTopBarStore } from '~/stores/topBarStore'
import { getCommentSexIcon } from '~/utils/commentUserInfo'
import { getUserID } from '~/utils/main'

import type { CommentPreviewState, CommentSort, PreviewComment } from './commentPreview'
import { getCommentRows } from './commentPreview'
import MomentCommentComposer from './MomentCommentComposer.vue'
import MomentCommentTree from './MomentCommentTree.vue'
import type { DisplayMoment } from './types'
import { useMomentCommentAiFilter } from './useMomentCommentAiFilter'
import { useMomentComments } from './useMomentComments'
import { formatCount, getAuthorSpaceUrl } from './utils'

const { moment, state } = defineProps<{ moment: DisplayMoment; state: CommentPreviewState }>()
const emit = defineEmits<{
  collapse: []
  ready: []
  openImagePreview: [urls: string[], index: number, trigger: HTMLElement | null]
  countChange: [delta: number]
  reposted: []
}>()
const { t } = useI18n()
const account = useTopBarStore()
const {
  loadComments,
  changeSort,
  loadReplies,
  toggleReplies,
  toggleLike,
  uploadImage,
  addComment,
  deleteComment,
  setReplyTarget,
  saveScrollPosition,
} = useMomentComments(
  moment,
  state,
  (delta) => emit('countChange', delta),
  () => emit('reposted'),
)
const scroller = ref<HTMLElement>()
const aiFilter = useMomentCommentAiFilter(moment, state, scroller)
const { reset: checkScroll } = useInfiniteScroll(scroller, loadComments, {
  distance: 80,
  canLoadMore: () => state.expanded && !state.loading && !state.done && !state.error,
})
const sortOptions = [
  { value: 1, label: 'moment_card.comments_sort_hot' },
  { value: 0, label: 'moment_card.comments_sort_latest' },
] as const

function selectSort(sort: CommentSort) {
  if (state.loading || state.sort === sort) return
  void changeSort(sort)
  if (scroller.value) scroller.value.scrollTop = 0
}

const treeEnabled = computed(() => settings.value.enableCommentReplyTreeDisplay)
const treeMode = computed(() => settings.value.commentReplyTreeMode)
const groups = computed(() =>
  state.comments
    .filter((root) => !aiFilter.isCommentHidden(root.id))
    .map((root) => {
      const rawRows = getCommentRows(root, treeEnabled.value, treeMode.value)
      // 子回复被 AI 隐藏时一并隐藏其后代，并重算 hasChildren，避免残留悬空引导线。
      const hiddenSubtreeIds = new Set<string>()
      const visibleRows = rawRows.filter((row) => {
        if (row.parentId && hiddenSubtreeIds.has(row.parentId)) {
          hiddenSubtreeIds.add(row.comment.id)
          return false
        }
        if (!row.comment.missing && aiFilter.isCommentHidden(row.comment.id)) {
          hiddenSubtreeIds.add(row.comment.id)
          return false
        }
        return true
      })
      const parentIdsWithVisibleChild = new Set(
        visibleRows.map((row) => row.parentId).filter((id): id is string => Boolean(id)),
      )
      const rows = visibleRows.map((row) => ({
        ...row,
        hasChildren: row.collapsed
          ? row.hasChildren
          : parentIdsWithVisibleChild.has(row.comment.id),
      }))
      return { root, rows }
    }),
)

const filterToolbarLabel = computed(() => {
  const hasAi = aiFilter.aiEnabled.value
  const hasStatic = aiFilter.staticEnabled.value
  if (aiFilter.paused.value) {
    if (hasAi && hasStatic) return t('inject.comment_filter_paused')
    return hasAi ? t('inject.ai_filter_paused') : t('inject.static_filter_paused')
  }
  if (hasAi && !aiFilter.scanning.value && aiFilter.error.value) return t('inject.ai_filter_retry')
  if (hasAi && hasStatic) return t('inject.comment_filter_label')
  return hasAi ? t('inject.ai_filter_label') : t('inject.static_filter_label')
})

function getFilterBannerTag(commentId: string): string {
  const verdict = aiFilter.getFlaggedVerdict(commentId)
  const isStatic = verdict?.source === 'static'
  if (verdict?.category) {
    return t(
      isStatic
        ? 'inject.static_filter_badge_with_category'
        : 'inject.ai_filter_badge_with_category',
      { category: verdict.category },
    )
  }
  return t(isStatic ? 'inject.static_filter_badge' : 'inject.ai_filter_badge')
}

function getFilterBannerReason(commentId: string): string {
  const verdict = aiFilter.getFlaggedVerdict(commentId)
  const isStatic = verdict?.source === 'static'
  return (
    verdict?.reason ||
    t(isStatic ? 'inject.static_filter_default_reason' : 'inject.ai_filter_default_reason')
  )
}

function getCommentFilterStatusLabel(commentId: string): string {
  const status = aiFilter.getCommentAiStatus(commentId)
  if (status === 'flagged' && aiFilter.getFlaggedVerdict(commentId)?.source === 'static')
    return t('inject.static_filter_item_flagged')
  return status ? t(`inject.ai_filter_item_${status}`) : ''
}

function handleAiToolbarClick() {
  if (
    aiFilter.aiEnabled.value &&
    !aiFilter.paused.value &&
    !aiFilter.scanning.value &&
    aiFilter.error.value
  ) {
    void aiFilter.scanNow(false)
    return
  }
  if (
    aiFilter.aiEnabled.value &&
    !aiFilter.paused.value &&
    !aiFilter.autoScan.value &&
    aiFilter.unscannedComments.value.length > 0
  ) {
    void aiFilter.scanNow(false)
    return
  }
  aiFilter.togglePaused()
}

const userId = computed(() => (account.isLogin ? String(getUserID() || '') : ''))
const draftPrefix = computed(() => `${userId.value}:${moment.id}`)
const pendingDeleteId = ref('')
let pendingDeleteTimer: ReturnType<typeof setTimeout> | undefined

function replyTo(root: PreviewComment, comment: PreviewComment) {
  const target = state.replyTarget
  if (target?.root === root && target.comment === comment) {
    setReplyTarget()
    return
  }
  setReplyTarget({ root, comment })
  void nextTick(() =>
    scroller.value
      ?.querySelector('.moment-comment-composer.is-reply')
      ?.scrollIntoView({ block: 'nearest' }),
  )
}

// 删除不可撤销，首次点击只进入确认态，几秒内再次点击才真正删除。
function requestDelete(comment: PreviewComment, root: PreviewComment) {
  clearTimeout(pendingDeleteTimer)
  if (pendingDeleteId.value !== comment.id) {
    pendingDeleteId.value = comment.id
    pendingDeleteTimer = setTimeout(() => (pendingDeleteId.value = ''), 4000)
    return
  }
  pendingDeleteId.value = ''
  void deleteComment(comment, root)
}

function openPicture(event: MouseEvent, pictures: string[], index: number) {
  emit(
    'openImagePreview',
    pictures,
    index,
    event.currentTarget instanceof HTMLElement ? event.currentTarget : null,
  )
}

function saveScroll() {
  // v-show 隐藏时浏览器可能报告 0，不覆盖收起前的位置。
  if (state.expanded && scroller.value) saveScrollPosition(scroller.value.scrollTop)
}

async function restoreScroll() {
  await nextTick()
  if (scroller.value && state.expanded) {
    scroller.value.scrollTop = state.scrollTop
    checkScroll()
  }
}

// 卡片热评摘要只有作者与正文、没有 rpid：热度排序下它通常位于首屏，
// 这里按「作者 mid + 归一化正文」在已加载评论里匹配，命中后滚动并短暂高亮。
const locatedCommentId = ref('')
const isHotSortActive = computed(() => state.sort === 1)
let locatedCommentTimer: ReturnType<typeof setTimeout> | undefined
let locatingHotComment = false

function normalizeHotCommentText(value: string) {
  return value.replace(/\s+/gu, '').replace(/(?:…|\.{3})+$/u, '')
}

interface LocatedHotComment {
  root: PreviewComment
  comment: PreviewComment
}

function commentText(comment: PreviewComment) {
  return normalizeHotCommentText(comment.content.map((part) => part.text).join(''))
}

function findHotComment(authorMid: string, targetText: string, allowPrefix = true) {
  let prefixMatch: LocatedHotComment | null = null
  for (const root of state.comments) {
    for (const comment of [root, ...root.hotReplies, ...root.replies]) {
      if (authorMid && comment.mid && comment.mid !== authorMid) continue
      const text = commentText(comment)
      if (!text) continue
      if (text === targetText) return { root, comment }
      // 摘要可能截断长评论（评论正文以摘要开头），按前缀兜底且仅在精确匹配之后使用。
      if (!prefixMatch && allowPrefix && text.startsWith(targetText))
        prefixMatch = { root, comment }
    }
  }
  return prefixMatch
}

function searchHotComment(authorMid: string, targetText: string) {
  const matched = findHotComment(authorMid, targetText)
  if (matched || !authorMid) return matched
  // 摘要里的 @ 节点偶尔不是评论作者，退化为正文精确匹配。
  return findHotComment('', targetText, false)
}

function expandCommentAncestors(root: PreviewComment, comment: PreviewComment) {
  if (comment === root) return
  const byId = new Map<string, PreviewComment>()
  for (const item of [root, ...root.hotReplies, ...root.replies]) byId.set(item.id, item)
  const visited = new Set<string>()
  let cursor: PreviewComment | undefined = comment
  while (cursor && cursor.id !== root.id && !visited.has(cursor.id)) {
    visited.add(cursor.id)
    cursor.collapsed = false
    cursor = cursor.parentId && cursor.parentId !== '0' ? byId.get(cursor.parentId) : undefined
  }
  root.collapsed = false
}

function waitForLayout() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
}

async function waitForCommentsIdle() {
  const deadline = Date.now() + 10000
  while (state.loading && !state.error && Date.now() < deadline)
    await new Promise<void>((resolve) => setTimeout(resolve, 60))
}

function findCommentElement(id: string) {
  const container = scroller.value
  if (!container) return null
  return (
    Array.from(container.querySelectorAll<HTMLElement>('[data-comment-id]')).find(
      (element) => element.dataset.commentId === id,
    ) ?? null
  )
}

async function revealComment(comment: PreviewComment) {
  await nextTick()
  const container = scroller.value
  if (!container) return
  // 展开动画期间评论区高度从 0 增长，等高度稳定后再计算滚动位置。
  const deadline = performance.now() + 700
  while (performance.now() < deadline) {
    const height = container.clientHeight
    await waitForLayout()
    if (height > 0 && container.clientHeight === height) break
  }
  const element = findCommentElement(comment.id)
  if (!element) return
  const containerRect = container.getBoundingClientRect()
  const elementRect = element.getBoundingClientRect()
  const centeredOffset = Math.max(0, (container.clientHeight - elementRect.height) / 2)
  container.scrollTop += elementRect.top - containerRect.top - centeredOffset
  locatedCommentId.value = comment.id
  clearTimeout(locatedCommentTimer)
  locatedCommentTimer = setTimeout(() => {
    locatedCommentId.value = ''
  }, 2400)
}

function resolveHotCommentAuthorMid(hotComment: NonNullable<DisplayMoment['hotComment']>) {
  if (hotComment.authorMid) return hotComment.authorMid
  // 旧版本缓存没有 authorMid：作者节点是带「：」并指向其空间的链接，从这里还原。
  for (const segment of hotComment.richText) {
    if (segment.type !== 'link' || !/[：:]$/.test(segment.text)) continue
    const matched = /space\.bilibili\.com\/(\d+)/.exec(segment.url || '')
    if (matched) return matched[1]
  }
  return ''
}

async function locateHotComment() {
  const hotComment = moment.hotComment
  if (locatingHotComment || !hotComment) return
  const targetText = normalizeHotCommentText(hotComment.text)
  if (!targetText) return
  const authorMid = resolveHotCommentAuthorMid(hotComment)
  locatingHotComment = true
  try {
    await waitForCommentsIdle()
    let found = searchHotComment(authorMid, targetText)
    // 命中优先于切换排序；未命中再看热度排序首屏，不覆盖用户选择的默认排序。
    if (!found && !isHotSortActive.value) {
      for (let attempt = 0; attempt < 3 && !isHotSortActive.value; attempt++) {
        await waitForCommentsIdle()
        await changeSort(1, false)
        await waitForCommentsIdle()
      }
      found = searchHotComment(authorMid, targetText)
    }
    // 仍未命中时最多补两页，避免用户点了热评却停在评论区顶部。
    for (let attempt = 0; !found && attempt < 2 && !state.error; attempt++) {
      // 滚动补齐可能刚好在进行，先等当前加载结束再判断是否还有下一页。
      await waitForCommentsIdle()
      found = searchHotComment(authorMid, targetText)
      if (found || state.done) break
      await loadComments()
      await waitForCommentsIdle()
      found = searchHotComment(authorMid, targetText)
    }
    if (!found) return
    expandCommentAncestors(found.root, found.comment)
    await revealComment(found.comment)
  } finally {
    locatingHotComment = false
  }
}

defineExpose({ locateHotComment })

watch(
  () => state.expanded,
  (expanded) => expanded && void restoreScroll(),
)
// 首屏、切换排序和失败重试后，继续补齐尚未填满滚动区的评论。
watch(
  () => state.loading,
  (loading) => !loading && checkScroll(),
)
// 首屏加载结束（成功、空列表或失败）后再通知父组件播放展开动画，确保动画起点就是最终高度。
let readyEmitted = false
function notifyReady() {
  if (readyEmitted || !state.expanded) return
  if (state.page > 0 || state.error || state.done) {
    readyEmitted = true
    emit('ready')
  }
}
watch(
  () => [state.loading, state.page, state.error, state.done],
  () => {
    if (!state.loading) notifyReady()
  },
)
onMounted(() => {
  if (!state.page) void loadComments()
  void restoreScroll()
})
onBeforeUnmount(() => {
  clearTimeout(pendingDeleteTimer)
  clearTimeout(locatedCommentTimer)
})
</script>

<template>
  <section
    class="moment-comments"
    :aria-label="t('moment_card.view_comments')"
    @click.stop
    @keydown.stop
  >
    <header class="moment-comments__toolbar">
      <div
        class="bew-segment-control bew-segment-control--static"
        role="group"
        :aria-label="t('moment_card.comments_sort')"
      >
        <button
          v-for="option in sortOptions"
          :key="option.value"
          type="button"
          class="bew-segment-control__item"
          :data-active="state.sort === option.value"
          :aria-pressed="state.sort === option.value"
          :disabled="state.loading"
          @click="selectSort(option.value)"
        >
          {{ t(option.label) }}
        </button>
      </div>
      <div v-if="aiFilter.enabled.value" class="moment-comments__ai-toolbar">
        <button
          type="button"
          class="moment-comments__ai-chip"
          :class="{
            'is-error':
              aiFilter.aiEnabled.value &&
              !aiFilter.paused.value &&
              !aiFilter.scanning.value &&
              Boolean(aiFilter.error.value),
            'is-active':
              !aiFilter.paused.value &&
              (!aiFilter.aiEnabled.value || aiFilter.scanning.value || !aiFilter.error.value),
          }"
          :aria-pressed="!aiFilter.paused.value"
          :title="(aiFilter.aiEnabled.value && aiFilter.error.value) || undefined"
          @click="handleAiToolbarClick"
        >
          <span
            v-if="aiFilter.aiEnabled.value && !aiFilter.paused.value && aiFilter.scanning.value"
            i-svg-spinners:ring-resize
            aria-hidden="true"
          />
          <span
            v-else
            :class="aiFilter.aiEnabled.value ? 'i-tabler-sparkles' : 'i-tabler-filter'"
            aria-hidden="true"
          />
          {{ filterToolbarLabel }}
        </button>
      </div>
    </header>
    <div
      ref="scroller"
      class="moment-comments__scroller"
      tabindex="0"
      role="region"
      :aria-label="t('moment_card.comments_preview')"
      :aria-busy="state.loading"
      @scroll.passive="saveScroll"
    >
      <MomentCommentComposer
        v-if="userId"
        class="moment-comments__composer"
        :draft-key="`${draftPrefix}:root`"
        :placeholder="state.rootPlaceholder || t('moment_card.comment_placeholder')"
        :disabled="state.inputDisabled"
        :can-sync-to-dynamic="!moment.isForwardDisabled"
        :submit="(submission) => addComment(submission)"
        :upload="uploadImage"
        @open-image-preview="
          (urls, index, trigger) => emit('openImagePreview', urls, index, trigger)
        "
      />
      <p v-else class="moment-comments__login">
        {{ t('moment_card.comment_login') }}
      </p>
      <MomentCommentTree
        v-for="group in groups"
        :key="group.root.id"
        class="moment-comments__thread"
        :rows="group.rows"
        :enabled="treeEnabled && treeMode !== 'indentOnly'"
        @toggle="(comment) => (comment.collapsed = !comment.collapsed)"
      >
        <article
          v-for="row in group.rows"
          :key="row.comment.id"
          class="moment-comments__comment"
          :class="{
            'is-collapsed-body': row.hideBody,
            'is-located': row.comment.id === locatedCommentId,
            'is-ai-collapsed': !row.comment.missing && aiFilter.isCommentCollapsed(row.comment.id),
            'is-ai-marked':
              !row.comment.missing &&
              Boolean(aiFilter.getFlaggedVerdict(row.comment.id)) &&
              !aiFilter.isCommentCollapsed(row.comment.id),
          }"
          :data-comment-id="row.comment.id"
          :style="{ '--comment-depth': Math.min(row.depth, 10) }"
        >
          <template v-if="row.comment.missing">
            <header class="moment-comments__author moment-comments__missing">
              <span class="moment-comments__avatar" data-comment-avatar
                ><span aria-hidden="true">?</span></span
              >
              <template v-if="!row.hideBody">
                <span v-if="row.comment.author">@{{ row.comment.author }}</span>
                <span>{{ t('moment_card.comment_missing_parent') }}</span>
              </template>
            </header>
            <p
              v-if="!row.hideBody && row.comment.message"
              class="moment-comments__content"
              :title="row.comment.message"
            >
              {{
                row.comment.message.length > 96
                  ? `${row.comment.message.slice(0, 96)}…`
                  : row.comment.message
              }}
            </p>
          </template>
          <template v-else>
            <header class="moment-comments__author">
              <a
                v-if="row.comment.mid"
                :href="getAuthorSpaceUrl(row.comment.mid)"
                target="_blank"
                rel="noopener noreferrer"
              >
                <span class="moment-comments__avatar" data-comment-avatar>
                  <img
                    v-if="row.comment.avatar"
                    :src="row.comment.avatar"
                    alt=""
                    loading="lazy"
                    decoding="async"
                  />
                  <span v-else i-tabler-user aria-hidden="true" />
                </span>
                <span>{{ row.comment.author || t('moments.bilibili_user') }}</span>
              </a>
              <template v-else>
                <span class="moment-comments__avatar" data-comment-avatar
                  ><span i-tabler-user aria-hidden="true"
                /></span>
                <span>{{ row.comment.author || t('moments.bilibili_user') }}</span>
              </template>
              <svg
                v-if="settings.showSex && getCommentSexIcon(row.comment.sex) && !row.hideBody"
                class="moment-comments__sex"
                viewBox="0 0 24 24"
                :fill="getCommentSexIcon(row.comment.sex)?.color"
                role="img"
                :aria-label="
                  t(`moment_card.comment_sex_${getCommentSexIcon(row.comment.sex)?.key}`)
                "
              >
                <path :d="getCommentSexIcon(row.comment.sex)?.path" />
              </svg>
              <span
                v-if="
                  settings.showCommentHostTag &&
                  row.comment !== group.root &&
                  row.comment.mid &&
                  row.comment.mid === group.root.mid &&
                  !row.hideBody
                "
                class="moment-comments__host"
                >{{ t('moment_card.comment_host') }}</span
              >
              <span
                v-if="settings.showIPLocation && row.comment.location && !row.hideBody"
                class="moment-comments__location"
                >{{ row.comment.location }}</span
              >
              <button
                v-if="!row.hideBody && aiFilter.getCommentAiStatus(row.comment.id) === 'error'"
                type="button"
                class="moment-comments__ai-status is-error"
                :title="
                  aiFilter.getCommentError(row.comment.id)
                    ? `${t('inject.ai_filter_item_error')} (${aiFilter.getCommentError(row.comment.id)})`
                    : t('inject.ai_filter_item_error')
                "
                :aria-label="t('inject.ai_filter_item_error')"
                @click="aiFilter.retryComment(row.comment.id)"
              >
                <span i-tabler-refresh aria-hidden="true" />
              </button>
              <span
                v-else-if="!row.hideBody && aiFilter.getCommentAiStatus(row.comment.id)"
                class="moment-comments__ai-status"
                :class="`is-${aiFilter.getCommentAiStatus(row.comment.id)}`"
                :title="getCommentFilterStatusLabel(row.comment.id)"
                :aria-label="getCommentFilterStatusLabel(row.comment.id)"
              >
                <span
                  :class="
                    aiFilter.getCommentAiStatus(row.comment.id) === 'flagged'
                      ? 'i-tabler-filter'
                      : 'i-tabler-sparkles'
                  "
                  aria-hidden="true"
                />
              </span>
            </header>
            <template v-if="!row.hideBody">
              <div
                v-if="aiFilter.getFlaggedVerdict(row.comment.id)"
                class="moment-comments__ai-banner"
              >
                <span class="moment-comments__ai-banner-icon" i-tabler-filter aria-hidden="true" />
                <span
                  class="moment-comments__ai-banner-summary"
                  :title="`${getFilterBannerTag(row.comment.id)} · ${getFilterBannerReason(row.comment.id)}`"
                >
                  <span class="moment-comments__ai-banner-tag">
                    {{ getFilterBannerTag(row.comment.id) }}
                  </span>
                  <span class="moment-comments__ai-banner-reason">
                    {{ getFilterBannerReason(row.comment.id) }}
                  </span>
                </span>
                <span class="moment-comments__ai-banner-actions">
                  <button
                    v-if="aiFilter.getEffectiveDisplayMode(row.comment.id) === 'collapse'"
                    type="button"
                    class="moment-comments__ai-banner-btn"
                    @click="aiFilter.toggleExpand(row.comment.id)"
                  >
                    {{
                      aiFilter.isCommentExpanded(row.comment.id)
                        ? t('inject.ai_filter_collapse')
                        : t('inject.ai_filter_expand')
                    }}
                  </button>
                  <button
                    type="button"
                    class="moment-comments__ai-banner-btn is-muted"
                    @click="aiFilter.dismissComment(row.comment.id)"
                  >
                    {{ t('inject.ai_filter_dismiss') }}
                  </button>
                </span>
              </div>
              <template v-if="!aiFilter.isCommentCollapsed(row.comment.id)">
                <p class="moment-comments__content">
                  <template v-for="(part, index) in row.comment.content" :key="index">
                    <img
                      v-if="part.image"
                      :src="part.image"
                      :alt="part.text"
                      :title="part.text"
                      class="moment-comments__emoji"
                      loading="lazy"
                    />
                    <a
                      v-else-if="part.url"
                      class="moment-comments__link"
                      :href="part.url"
                      :title="part.title"
                      target="_blank"
                      rel="noopener noreferrer"
                      >{{ part.text }}</a
                    >
                    <template v-else>
                      {{ part.text }}
                    </template>
                  </template>
                </p>
                <div v-if="row.comment.pictures.length" class="moment-comments__pictures">
                  <button
                    v-for="(picture, index) in row.comment.pictures"
                    :key="picture"
                    type="button"
                    class="bew-ghost-button bew-ghost-button--theme"
                    :aria-label="t('moment_card.comment_image', { index: index + 1 })"
                    @click="openPicture($event, row.comment.pictures, index)"
                  >
                    <img :src="picture" alt="" loading="lazy" decoding="async" />
                  </button>
                </div>
                <footer class="moment-comments__meta">
                  <time
                    v-if="row.comment.time"
                    :datetime="new Date(row.comment.time * 1000).toISOString()"
                  >
                    {{ new Date(row.comment.time * 1000).toLocaleString() }}
                  </time>
                  <span class="moment-comments__actions">
                    <button
                      type="button"
                      class="bew-ghost-button bew-ghost-button--theme"
                      :aria-label="t(row.comment.liked ? 'moment_card.unlike' : 'moment_card.like')"
                      :aria-pressed="row.comment.liked"
                      :aria-busy="row.comment.liking"
                      :aria-disabled="row.comment.liking"
                      @click="toggleLike(row.comment)"
                    >
                      <span
                        v-if="row.comment.liking"
                        i-svg-spinners:ring-resize
                        aria-hidden="true"
                      />
                      <span
                        v-else
                        :class="
                          row.comment.liked ? 'i-tabler-thumb-up-filled' : 'i-tabler-thumb-up'
                        "
                        aria-hidden="true"
                      />
                      {{ formatCount(row.comment.likeCount) }}
                    </button>
                    <button
                      v-if="userId && !state.inputDisabled"
                      type="button"
                      class="bew-ghost-button bew-ghost-button--theme"
                      :aria-expanded="state.replyTarget?.comment === row.comment"
                      @click="replyTo(group.root, row.comment)"
                    >
                      <span i-tabler-message-circle aria-hidden="true" />
                      {{ t('moment_card.comment_reply') }}
                    </button>
                    <button
                      v-if="userId && row.comment.mid === userId"
                      type="button"
                      class="bew-ghost-button bew-ghost-button--theme"
                      :class="{ 'is-danger': pendingDeleteId === row.comment.id }"
                      :aria-busy="row.comment.deleting"
                      :aria-disabled="row.comment.deleting"
                      @click="!row.comment.deleting && requestDelete(row.comment, group.root)"
                    >
                      <span
                        v-if="row.comment.deleting"
                        i-svg-spinners:ring-resize
                        aria-hidden="true"
                      />
                      <span v-else i-tabler-trash aria-hidden="true" />
                      {{
                        t(
                          pendingDeleteId === row.comment.id
                            ? 'moment_card.comment_delete_confirm'
                            : 'common.operation.delete',
                        )
                      }}
                    </button>
                  </span>
                </footer>
              </template>
            </template>
          </template>
        </article>
        <div
          v-if="group.root.replyCount > group.root.hotReplies.length || group.root.repliesExpanded"
          class="moment-comments__more-replies"
        >
          <span v-if="group.root.repliesExpanded && group.root.repliesError" role="alert">{{
            group.root.repliesError
          }}</span>
          <button
            v-if="group.root.repliesExpanded && !group.root.repliesDone"
            type="button"
            class="bew-ghost-button bew-ghost-button--theme"
            :aria-disabled="group.root.repliesLoading"
            :aria-busy="group.root.repliesLoading"
            @click="loadReplies(group.root)"
          >
            {{
              group.root.repliesLoading
                ? t('common.loading')
                : group.root.repliesError
                  ? t('moment_card.comments_retry')
                  : t('moment_card.load_comment_replies')
            }}
          </button>
          <button
            type="button"
            class="bew-ghost-button bew-ghost-button--theme"
            :aria-expanded="group.root.repliesExpanded"
            @click="toggleReplies(group.root)"
          >
            {{
              group.root.repliesExpanded
                ? t('moment_card.collapse_comment_replies')
                : t('moment_card.expand_comment_replies', { count: group.root.replyCount })
            }}
          </button>
        </div>
        <MomentCommentComposer
          v-if="state.replyTarget?.root === group.root"
          :key="state.replyTarget.comment.id"
          class="moment-comments__reply-composer"
          :draft-key="`${draftPrefix}:${state.replyTarget.comment.id}`"
          :reply-name="state.replyTarget.comment.author || t('moments.bilibili_user')"
          :placeholder="state.childPlaceholder || t('moment_card.comment_placeholder')"
          :disabled="state.inputDisabled"
          :submit="(submission) => addComment(submission, state.replyTarget)"
          :upload="uploadImage"
          autofocus
          @cancel="setReplyTarget()"
          @open-image-preview="
            (urls, index, trigger) => emit('openImagePreview', urls, index, trigger)
          "
        />
      </MomentCommentTree>
      <div class="moment-comments__status" aria-live="polite">
        <span v-if="state.error" role="alert">{{ state.error }}</span>
        <span v-else-if="state.loading">{{ t('common.loading') }}</span>
        <span v-else-if="!state.comments.length && state.done">{{
          t('moment_card.comments_empty')
        }}</span>
        <span v-else-if="state.done">{{ t('common.no_more_content') }}</span>
        <button
          v-if="state.error && !state.loading"
          type="button"
          class="bew-ghost-button bew-ghost-button--theme"
          @click="loadComments"
        >
          {{ t('moment_card.comments_retry') }}
        </button>
      </div>
    </div>
    <footer class="moment-comments__footer">
      <button
        type="button"
        class="bew-ghost-button bew-ghost-button--theme"
        @click="emit('collapse')"
      >
        <span i-tabler-chevron-up text="size-$bew-icon-size-sm" aria-hidden="true" />
        {{ t('moment_card.collapse_comments') }}
      </button>
    </footer>
  </section>
</template>

<style scoped lang="scss">
.moment-comments {
  display: flex;
  flex-direction: column;
  max-height: min(440px, 60dvh);
  box-sizing: border-box;
  border-top: 1px solid var(--bew-border-color);
  color: var(--bew-text-1);
  cursor: default;
  text-align: start;
}

.moment-comments__toolbar {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-2);
  padding: var(--bew-space-2) var(--bew-space-3);
}

.moment-comments__ai-toolbar {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--bew-space-1);
}

.moment-comments__ai-chip {
  display: inline-flex;
  align-items: center;
  gap: var(--bew-space-1);
  min-height: 26px;
  padding: 0 var(--bew-space-2);
  border: 1px solid var(--bew-border-color);
  border-radius: var(--bew-badge-radius);
  background: var(--bew-fill-1);
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-medium);
  line-height: var(--bew-line-height-caption);
  cursor: pointer;
  transition:
    background-color var(--bew-duration-fast) var(--bew-ease-standard),
    border-color var(--bew-duration-fast) var(--bew-ease-standard),
    color var(--bew-duration-fast) var(--bew-ease-standard);

  &:hover:not(:disabled) {
    background: var(--bew-fill-2);
    color: var(--bew-text-1);
  }

  &:disabled {
    opacity: 0.65;
    cursor: default;
  }

  &.is-active {
    color: var(--bew-theme-color);
    background: var(--bew-theme-color-10);
    border-color: var(--bew-theme-color-30);
  }

  &.is-warning {
    color: var(--bew-text-2);
    background: var(--bew-fill-1);
    border-color: var(--bew-border-color);
  }

  &.is-error {
    color: var(--bew-error-color);
    background: var(--bew-error-color-10);
    border-color: var(--bew-error-color-30);
  }
}

.moment-comments__ai-pill {
  display: inline-flex;
  align-items: center;
  min-height: 26px;
  padding: 0 var(--bew-space-2);
  border-radius: var(--bew-badge-radius);
  background: var(--bew-fill-1);
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-regular);
  line-height: var(--bew-line-height-caption);
}

.moment-comments__comment.is-ai-collapsed .moment-comments__author {
  opacity: 0.45;
  transition: opacity var(--bew-duration-fast) var(--bew-ease-standard);
}

.moment-comments__comment.is-ai-collapsed:hover .moment-comments__author {
  opacity: 0.72;
}

.moment-comments__comment.is-ai-marked {
  opacity: 0.68;
  transition: opacity var(--bew-duration-fast) var(--bew-ease-standard);

  &:hover {
    opacity: 1;
  }
}

.moment-comments__ai-banner {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: var(--bew-space-2);
  width: 100%;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
  margin: var(--bew-space-1) 0;
  padding: var(--bew-space-0-5) var(--bew-space-2);
  border-radius: var(--bew-radius-sm);
  background: var(--bew-fill-1);
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
  opacity: 0.78;
  transition: opacity var(--bew-duration-fast) var(--bew-ease-standard);

  &:hover {
    opacity: 1;
  }
}

.moment-comments__ai-banner-icon {
  flex: none;
  color: var(--bew-text-3);
}

.moment-comments__ai-banner-summary {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.moment-comments__ai-banner-tag {
  color: var(--bew-text-3);
  font-weight: var(--bew-font-weight-medium);
}

.moment-comments__ai-banner-reason {
  margin-inline-start: var(--bew-space-1);
}

.moment-comments__ai-banner-actions {
  display: inline-flex;
  align-items: center;
  gap: var(--bew-space-1);
  margin-inline-start: auto;
  flex-shrink: 0;
}

.moment-comments__ai-banner-btn {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  padding: 0 var(--bew-space-1);
  border: none;
  border-radius: var(--bew-radius-sm);
  background: transparent;
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-regular);
  line-height: var(--bew-line-height-caption);
  cursor: pointer;
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard);

  &:hover {
    color: var(--bew-text-2);
    background: var(--bew-fill-1);
  }

  &.is-muted {
    color: var(--bew-text-4);
  }
}

.moment-comments__ai-status {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  padding: 0 3px;
  min-height: 18px;
  border: none;
  border-radius: var(--bew-radius-sm);
  background: transparent;
  color: var(--bew-text-3);
  font-size: 13px;
  line-height: 1;
  transition:
    opacity var(--bew-duration-fast) var(--bew-ease-standard),
    color var(--bew-duration-fast) var(--bew-ease-standard);

  &.is-analyzing {
    color: var(--bew-theme-color);
    opacity: 0.72;
    animation: moment-ai-pulse 1.2s ease-in-out infinite;
  }

  &.is-passed {
    opacity: 0.28;

    &:hover {
      opacity: 0.72;
    }
  }

  &.is-flagged {
    opacity: 0.55;
  }

  &.is-error {
    color: var(--bew-error-color);
    opacity: 0.72;
    cursor: pointer;

    &:hover {
      opacity: 1;
      background: var(--bew-error-color-10);
    }
  }
}

@keyframes moment-ai-pulse {
  0%,
  100% {
    opacity: 0.35;
    transform: scale(0.92);
  }

  50% {
    opacity: 0.92;
    transform: scale(1.06);
  }
}

.moment-comments__scroller {
  min-height: 0;
  box-sizing: border-box;
  padding: var(--bew-space-4);
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}

.moment-comments__footer {
  flex: none;
  padding: var(--bew-space-1) var(--bew-space-3);
  border-top: 1px solid var(--bew-border-color);
  color: var(--bew-text-2);
}

.moment-comments .moment-comments__footer > button {
  width: 100%;
  min-height: var(--bew-control-height);
}

.moment-comments__thread + .moment-comments__thread {
  padding-top: var(--bew-space-3);
  border-top: 1px solid var(--bew-border-color);
}

.moment-comments__comment {
  min-width: 0;
  padding-bottom: var(--bew-space-3);
  border-radius: var(--bew-card-radius);
  margin-inline-start: calc(
    var(--comment-depth) * var(--bew-comment-reply-indent-step, var(--bew-space-6))
  );
  padding-inline-start: calc(var(--bew-space-6) + var(--bew-space-3));
  /* 零值初始状态，保证定位高亮出现和消失时都能平滑过渡，且不改变布局。 */
  box-shadow: 0 0 0 0 transparent;
  transition:
    background-color var(--bew-duration-normal) var(--bew-ease-standard),
    box-shadow var(--bew-duration-normal) var(--bew-ease-standard);
}

/* 定位热评沿用视频卡片的聚焦样式：填充色 + 同色外扩，不使用左侧竖线。 */
.moment-comments__comment.is-located {
  background-color: var(--bew-fill-2);
  box-shadow: 0 0 0 6px var(--bew-fill-2);
}

.moment-comments__comment.is-collapsed-body .moment-comments__avatar {
  visibility: hidden;
}

.moment-comments__author,
.moment-comments__author a,
.moment-comments__meta {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: var(--bew-space-2);
}

.moment-comments__author {
  position: relative;
  flex-wrap: wrap;
  column-gap: var(--bew-space-1);
  min-height: 28px;
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-control);
}

.moment-comments__author a {
  min-height: 28px;
  color: var(--bew-text-2);
  text-decoration: none;
}

.moment-comments__author a span {
  overflow-wrap: anywhere;
}

.moment-comments__author a:hover {
  color: var(--bew-theme-color);
}

.moment-comments__missing {
  color: var(--bew-text-2);
  font-weight: var(--bew-font-weight-regular);
  overflow-wrap: anywhere;
}

.moment-comments__avatar {
  position: absolute;
  inset-inline-start: calc(-1 * (var(--bew-space-6) + var(--bew-space-3)));
  top: var(--bew-space-0-5);
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  flex: none;
  border-radius: 50%;
  background: var(--bew-fill-1);
}

.moment-comments__avatar img {
  width: 100%;
  height: 100%;
  border-radius: inherit;
}

.moment-comments__sex {
  flex: none;
  width: var(--bew-icon-size-sm);
  height: var(--bew-icon-size-sm);
}

.moment-comments__location {
  padding: var(--bew-space-1);
  border-radius: var(--bew-radius-sm);
  color: var(--bew-ip-tag-text);
  background: var(--bew-ip-tag-bg);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-regular);
  line-height: var(--bew-line-height-caption);
}

.moment-comments__host {
  flex: none;
  color: var(--bew-theme-color);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.moment-comments__content {
  margin: var(--bew-space-1) 0;
  font-size: var(--bew-font-size-body);
  font-weight: var(--bew-font-weight-regular);
  line-height: var(--bew-line-height-body);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.moment-comments__emoji {
  display: inline-block;
  width: 24px;
  height: 24px;
  object-fit: contain;
  vertical-align: middle;
}

.moment-comments__pictures {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-2);
  padding-block: var(--bew-space-2);
}

// 评论操作按钮使用共享轻按钮词汇（bew-ghost-button--theme），此处仅补局部密度与字号。
// 文字色由所在容器（meta/footer/status）继承 text-2，避免盖过词汇的悬停色。
.moment-comments .bew-ghost-button {
  justify-content: center;
  min-width: 28px;
  min-height: 28px;
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-medium);
  line-height: var(--bew-line-height-control);
}

.moment-comments button[aria-disabled='true'] {
  cursor: wait;
  opacity: 0.6;
}

.moment-comments button:focus-visible,
.moment-comments a:focus-visible,
.moment-comments__scroller:focus-visible {
  outline: 2px solid var(--bew-theme-color);
  outline-offset: -2px;
}

.moment-comments .moment-comments__pictures button {
  width: 80px;
  max-width: 100%;
  height: 80px;
  padding: 0;
  overflow: hidden;
}

.moment-comments__pictures img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.moment-comments__composer,
.moment-comments__login {
  margin: 0 0 var(--bew-space-4);
}

.moment-comments__login {
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
}

.moment-comments__reply-composer {
  padding-block: var(--bew-space-2) var(--bew-space-3);
  padding-inline-start: calc(var(--bew-space-6) + var(--bew-space-3));
}

.moment-comments__link {
  color: var(--bew-theme-color);
  text-decoration: none;

  &:hover {
    text-decoration: underline;
  }
}

.moment-comments__actions {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--bew-space-1);
}

.moment-comments .is-danger {
  color: var(--bew-error-color);
}

.moment-comments__meta {
  justify-content: space-between;
  flex-wrap: wrap;
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.moment-comments__more-replies,
.moment-comments__status {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: var(--bew-space-2);
  padding-block: var(--bew-space-2);
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
  overflow-wrap: anywhere;
}

.moment-comments__more-replies {
  justify-content: flex-start;
  padding-inline-start: calc(var(--bew-space-6) + var(--bew-space-3));
}

.moment-comments__more-replies > [role='alert'] {
  flex-basis: 100%;
}

.moment-comments .moment-comments__more-replies > button {
  justify-content: flex-start;
  padding-inline: 0;
  text-align: start;
}
</style>
