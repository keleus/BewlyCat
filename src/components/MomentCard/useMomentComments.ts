import { onScopeDispose } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import { momentCommentSort } from '~/logic'
import type { CommentReplyPaginationMode } from '~/logic/storage'
import api from '~/utils/api'
import { getCSRF, getUserID } from '~/utils/main'

import type {
  CommentPageData,
  CommentPreviewState,
  CommentReplyTarget,
  CommentSort,
  CommentTarget,
  PreviewComment,
  RawCommentData,
} from './commentPreview'
import {
  extractTopComments,
  INITIAL_VISIBLE_COMMENTS,
  isCommentPageDone,
  mergeComments,
  normalizeComment,
  normalizeComments,
  SUB_REPLY_LOAD_MORE_PAGE_SIZE,
  SUB_REPLY_PAGE_SIZE,
  VISIBLE_COMMENTS_STEP,
} from './commentPreview'
import type { DisplayMoment } from './types'

export interface CommentPicture {
  img_src: string
  img_width: number
  img_height: number
  img_size: number
}

export interface CommentSubmission {
  message: string
  /** 正文中 @ 的用户，键为不带 @ 的用户名 */
  atNameToMid: Record<string, number>
  pictures: CommentPicture[]
  /** 同时转发到自己的动态（接口参数 sync_to_dynamic），仅一级评论使用 */
  syncToDynamic?: boolean
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

// 仅签名/风控等接口级异常触发降级；评论区已关闭（12002）或资源不存在（-404）直接透传错误。
function shouldFallbackToLegacyApi(code?: number) {
  if (code === undefined) return true
  return code === -403 || code === -352 || code === -412 || code === -400
}

// 评论收起或卡片卸载后清空数据，并忽略尚未完成的请求。
export function useMomentComments(
  moment: DisplayMoment,
  state: CommentPreviewState,
  onCountChange?: (delta: number) => void,
  onReposted?: () => void,
) {
  const { t } = useI18n()
  const toast = useToast()
  let disposed = false
  let loadGeneration = 0
  // 评论区每次重新挂载都会清空数据，此时沿用上次选择的排序。
  if (
    !state.comments.length &&
    !state.page &&
    (momentCommentSort.value === 0 || momentCommentSort.value === 1)
  )
    state.sort = momentCommentSort.value
  onScopeDispose(() => {
    disposed = true
    loadGeneration += 1
    state.comments = []
    state.target = undefined
    state.upperMid = ''
    state.totalCount = undefined
    state.nextOffset = ''
    state.useLegacyApi = false
    state.visibleCount = INITIAL_VISIBLE_COMMENTS
    state.page = 0
    state.loading = false
    state.error = ''
    state.done = false
    state.inputDisabled = false
    state.rootPlaceholder = ''
    state.childPlaceholder = ''
    state.replyTarget = undefined
  })

  async function resolveTarget(): Promise<CommentTarget | undefined> {
    if (state.target) return state.target
    if (moment.commentTarget) return (state.target = moment.commentTarget)
    // 缺少 basic 时向当前动态详情补取，不能用动态 id 猜相簿、视频或专栏的 oid。
    const response = await api.moment.getMomentDetail({ id: moment.id })
    if (disposed) return
    const basic = response?.data?.item?.basic
    if (response?.code !== 0 || !basic?.comment_id_str || !(Number(basic.comment_type) > 0))
      throw new Error(t('moment_card.comments_unavailable'))
    state.target = { oid: String(basic.comment_id_str), type: Number(basic.comment_type) }
    return state.target
  }

  async function fetchCommentPage(target: CommentTarget, page: number, currentGen: number) {
    if (!state.useLegacyApi) {
      try {
        const mode = state.sort === 1 ? 3 : 2
        const paginationStr = JSON.stringify({ offset: page === 1 ? '' : state.nextOffset })
        const response = await api.moment.getMomentCommentsMain({
          ...target,
          mode,
          pagination_str: paginationStr,
        })
        if (disposed || currentGen !== loadGeneration) return undefined
        if (response?.code === 0 && response.data) return response
        if (page > 1 || !shouldFallbackToLegacyApi(response?.code)) return response
      } catch (error) {
        if (disposed || currentGen !== loadGeneration) return undefined
        if (page > 1) throw error
      }
      if (disposed || currentGen !== loadGeneration) return undefined
      state.useLegacyApi = true
    }
    return api.moment.getMomentComments({ ...target, pn: page, sort: state.sort })
  }

  async function loadComments() {
    if (disposed || !state.expanded || state.loading || state.done) return
    const currentGen = loadGeneration
    state.loading = true
    state.error = ''
    try {
      const target = await resolveTarget()
      if (disposed || currentGen !== loadGeneration || !target) return
      const page = state.page + 1
      const response = await fetchCommentPage(target, page, currentGen)
      if (disposed || currentGen !== loadGeneration || !response) return
      if (response?.code !== 0 || !response.data)
        throw new Error(response?.message || t('moment_card.comments_load_failed'))
      const data = response.data as CommentPageData
      if (page === 1) {
        state.inputDisabled = Boolean(data.control?.input_disable)
        state.rootPlaceholder = data.control?.root_input_text || ''
        state.childPlaceholder = data.control?.child_input_text || ''
        state.upperMid = String(data.upper?.mid || moment.author.mid || '')
        const reportedTotal = data.cursor?.all_count ?? data.page?.acount ?? data.page?.count
        if (reportedTotal !== undefined && Number.isFinite(Number(reportedTotal)))
          state.totalCount = Math.max(0, Number(reportedTotal))
      }
      if (data.cursor) state.nextOffset = String(data.cursor.pagination_reply?.next_offset || '')

      const topComments = page === 1 ? extractTopComments(data) : []
      const regularComments = normalizeComments(data.replies)
      const incoming = page === 1 ? mergeComments(topComments, regularComments) : regularComments
      state.comments = mergeComments(state.comments, incoming)
      state.page = page
      state.done = isCommentPageDone(data, page)
    } catch (error) {
      if (!disposed && currentGen === loadGeneration)
        state.error = error instanceof Error ? error.message : t('moment_card.comments_load_failed')
    } finally {
      if (!disposed && currentGen === loadGeneration) state.loading = false
    }
  }

  /**
   * B 站动态流式分页展开：优先展示首屏缓存的下一批可见评论，余量不足时同步拉取下一页。
   */
  async function loadMoreComments(hiddenVisibleCount?: number) {
    if (disposed || !state.expanded || state.loading) return
    const hiddenLoaded =
      hiddenVisibleCount ?? Math.max(0, state.comments.length - state.visibleCount)
    if (hiddenLoaded >= VISIBLE_COMMENTS_STEP) {
      state.visibleCount += VISIBLE_COMMENTS_STEP
      return
    }
    state.visibleCount += VISIBLE_COMMENTS_STEP
    if (!state.done) await loadComments()
  }

  function revealCommentCount(minCount: number) {
    if (!disposed && minCount > state.visibleCount) state.visibleCount = minCount
  }

  async function changeSort(sort: CommentSort, persist = true) {
    if (disposed || state.sort === sort) return
    loadGeneration += 1
    state.sort = sort
    // 点击热评定位时临时切到热度排序，不覆盖用户手动选择的默认排序。
    if (persist) momentCommentSort.value = sort
    state.comments = []
    state.page = 0
    state.nextOffset = ''
    state.useLegacyApi = false
    state.visibleCount = INITIAL_VISIBLE_COMMENTS
    state.done = false
    state.error = ''
    state.loading = false
    state.replyTarget = undefined
    await loadComments()
  }

  async function loadReplies(root: PreviewComment) {
    if (disposed || root.repliesLoading || root.repliesDone || !state.target) return
    const currentGen = loadGeneration
    root.repliesLoading = true
    root.repliesError = ''
    try {
      const page = root.replyPage + 1
      const response = await api.moment.getMomentCommentReplies({
        ...state.target,
        root: root.id,
        pn: page,
        ps: SUB_REPLY_LOAD_MORE_PAGE_SIZE,
      })
      if (disposed || currentGen !== loadGeneration) return
      if (response?.code !== 0 || !response.data)
        throw new Error(response?.message || t('moment_card.comments_load_failed'))
      const data = response.data as CommentPageData
      // 首页的楼中楼摘要可能不连续；第一次完整加载以第一页顺序替换摘要。
      const incoming = mergeComments(
        [...root.hotReplies, ...root.replies, ...Object.values(root.replyPages).flat()],
        normalizeComments(data.replies),
        true,
      )
      root.replies = mergeComments(root.replies, incoming, page === 1)
      root.replyPage = page
      root.repliesDone = isCommentPageDone(data, page)
      if (data.page?.count !== undefined) {
        root.replyCount = Math.max(0, Number(data.page.count) || 0)
        root.replyTotalPages = Math.max(1, Math.ceil(root.replyCount / SUB_REPLY_PAGE_SIZE))
      }
    } catch (error) {
      if (!disposed && currentGen === loadGeneration)
        root.repliesError =
          error instanceof Error ? error.message : t('moment_card.comments_load_failed')
    } finally {
      if (!disposed && currentGen === loadGeneration) root.repliesLoading = false
    }
  }

  /** 页码分页模式：按 B 站原生每页 10 条拉取并缓存指定页楼中楼。 */
  async function loadReplyPage(root: PreviewComment, page: number) {
    if (disposed || !state.target || page < 1) return
    if (root.replyPages[page]) {
      root.replyCurrentPage = page
      root.repliesError = ''
      root.replyFailedPage = undefined
      return
    }
    if (root.repliesLoading) return
    const currentGen = loadGeneration
    root.repliesLoading = true
    root.repliesError = ''
    root.replyFailedPage = undefined
    try {
      const response = await api.moment.getMomentCommentReplies({
        ...state.target,
        root: root.id,
        pn: page,
        ps: SUB_REPLY_PAGE_SIZE,
      })
      if (disposed || currentGen !== loadGeneration) return
      if (response?.code !== 0 || !response.data)
        throw new Error(response?.message || t('moment_card.comments_load_failed'))
      const data = response.data as CommentPageData
      const existingPool = [
        ...root.hotReplies,
        ...root.replies,
        ...Object.values(root.replyPages).flat(),
      ]
      const pageReplies = mergeComments(existingPool, normalizeComments(data.replies), true)
      root.replyPages[page] = pageReplies
      root.replyCurrentPage = page
      root.replyFailedPage = undefined
      if (data.page?.count !== undefined) {
        root.replyCount = Math.max(0, Number(data.page.count) || 0)
        root.replyTotalPages = Math.max(1, Math.ceil(root.replyCount / SUB_REPLY_PAGE_SIZE))
      } else {
        root.replyTotalPages = Math.max(
          root.replyTotalPages,
          page + (pageReplies.length >= SUB_REPLY_PAGE_SIZE ? 1 : 0),
        )
      }
    } catch (error) {
      if (!disposed && currentGen === loadGeneration) {
        root.replyFailedPage = page
        root.repliesError =
          error instanceof Error ? error.message : t('moment_card.comments_load_failed')
      }
    } finally {
      if (!disposed && currentGen === loadGeneration) root.repliesLoading = false
    }
  }

  function toggleReplies(
    root: PreviewComment,
    paginationMode: CommentReplyPaginationMode = 'loadMore',
  ) {
    if (disposed) return
    root.repliesExpanded = !root.repliesExpanded
    root.collapsed = false
    if (root.repliesExpanded) {
      if (paginationMode === 'pagination') {
        void loadReplyPage(root, root.replyCurrentPage || 1)
      } else if (!root.replyPage) {
        void loadReplies(root)
      }
    }
  }

  async function toggleLike(comment: PreviewComment) {
    if (disposed || comment.liking || !state.target) return
    const csrf = getCSRF()
    if (!csrf || !getUserID()) {
      toast.warning(t('common.please_log_in_first'))
      return
    }
    comment.liking = true
    const liked = !comment.liked
    try {
      const response = await api.moment.setMomentCommentLike({
        ...state.target,
        rpid: comment.id,
        action: liked ? 1 : 0,
        csrf,
      })
      if (disposed) return
      if (response?.code !== 0)
        throw new Error(response?.message || t('moment_card.comment_like_failed'))
      comment.liked = liked
      comment.likeCount = Math.max(0, comment.likeCount + (liked ? 1 : -1))
    } catch (error) {
      if (!disposed)
        toast.error(error instanceof Error ? error.message : t('moment_card.comment_like_failed'))
    } finally {
      if (!disposed) comment.liking = false
    }
  }

  function requireLogin() {
    const csrf = getCSRF()
    if (!csrf || !getUserID()) throw new Error(t('common.please_log_in_first'))
    return csrf
  }

  async function uploadImage(file: File): Promise<CommentPicture> {
    const csrf = requireLogin()
    const response = await api.moment.uploadMomentCommentImage({
      file_up: await readFileAsDataUrl(file),
      file_name: file.name || 'image',
      csrf,
    })
    if (response?.code !== 0 || !response.data?.image_url)
      throw new Error(response?.message || t('moment_card.comment_image_upload_failed'))
    return {
      img_src: String(response.data.image_url),
      img_width: Number(response.data.image_width) || 0,
      img_height: Number(response.data.image_height) || 0,
      img_size: Number(response.data.img_size) || file.size / 1024,
    }
  }

  /** 发表成功后把接口返回的评论插入当前列表，不重新拉取以免丢失滚动和展开状态。 */
  async function addComment(submission: CommentSubmission, replyTo?: CommentReplyTarget) {
    const csrf = requireLogin()
    const target = await resolveTarget()
    if (disposed || !target) return
    // 回复楼中楼时与原生评论一致，在正文前标注被回复者，服务端据此生成提醒。
    const nested = replyTo && replyTo.comment !== replyTo.root
    const response = await api.moment.addMomentComment({
      ...target,
      root: replyTo?.root.id || '',
      parent: replyTo?.comment.id || '',
      message: nested
        ? `回复 @${replyTo.comment.author} :${submission.message}`
        : submission.message,
      at_name_to_mid: Object.keys(submission.atNameToMid).length
        ? JSON.stringify(submission.atNameToMid)
        : '',
      pictures: submission.pictures.length ? JSON.stringify(submission.pictures) : '',
      sync_to_dynamic: submission.syncToDynamic && !replyTo ? 1 : '',
      csrf,
    })
    if (response?.code !== 0)
      throw new Error(response?.message || t('moment_card.comment_send_failed'))
    if (state.totalCount !== undefined) state.totalCount += 1
    onCountChange?.(1)
    if (submission.syncToDynamic && !replyTo) onReposted?.()
    const raw = response.data?.reply as RawCommentData | undefined
    if (disposed || !raw) return
    const comment = normalizeComment(raw)
    if (!comment.id) return
    if (!replyTo) {
      // 置顶评论固定在最顶部，新发表的评论紧随置顶评论之后插入（与 B 站原生一致）。
      const deduped = state.comments.filter((item) => item.id !== comment.id)
      const insertIndex = deduped.findIndex((item) => !item.isTop)
      if (insertIndex === -1) state.comments = [...deduped, comment]
      else {
        deduped.splice(insertIndex, 0, comment)
        state.comments = deduped
      }
      state.visibleCount += 1
      return
    }
    const { root } = replyTo
    root.hotReplies = [...root.hotReplies.filter((item) => item.id !== comment.id), comment]
    if (root.replyPage > 0)
      root.replies = [...root.replies.filter((item) => item.id !== comment.id), comment]
    if (root.replyPages[root.replyCurrentPage]) {
      root.replyPages[root.replyCurrentPage] = [
        ...root.replyPages[root.replyCurrentPage].filter((item) => item.id !== comment.id),
        comment,
      ]
    }
    root.replyCount++
    root.replyTotalPages = Math.max(1, Math.ceil(root.replyCount / SUB_REPLY_PAGE_SIZE))
    root.collapsed = false
    if (replyTo.comment !== root) replyTo.comment.collapsed = false
  }

  async function deleteComment(comment: PreviewComment, root?: PreviewComment) {
    if (disposed || comment.deleting || !state.target) return
    comment.deleting = true
    try {
      const response = await api.moment.deleteMomentComment({
        ...state.target,
        rpid: comment.id,
        csrf: requireLogin(),
      })
      if (disposed) return
      if (response?.code !== 0)
        throw new Error(response?.message || t('moment_card.comment_delete_failed'))
      if (!root || root === comment) {
        const delta = -1 - comment.replyCount
        state.comments = state.comments.filter((item) => item !== comment)
        if (state.replyTarget?.root === comment) state.replyTarget = undefined
        if (state.totalCount !== undefined) state.totalCount = Math.max(0, state.totalCount + delta)
        onCountChange?.(delta)
      } else {
        // 删除楼中楼时其下级回复一并失效，只能确定移除当前这一条。
        root.hotReplies = root.hotReplies.filter((item) => item !== comment)
        root.replies = root.replies.filter((item) => item !== comment)
        const hadPaginationCache = Object.keys(root.replyPages).length > 0
        for (const pageKey of Object.keys(root.replyPages)) {
          const pageNumber = Number(pageKey)
          root.replyPages[pageNumber] = root.replyPages[pageNumber].filter(
            (item) => item !== comment,
          )
        }
        root.replyCount = Math.max(0, root.replyCount - 1)
        root.replyTotalPages = Math.max(1, Math.ceil(root.replyCount / SUB_REPLY_PAGE_SIZE))
        root.replyCurrentPage = Math.min(root.replyCurrentPage, root.replyTotalPages)
        if (root.repliesExpanded && hadPaginationCache && !root.replyPages[root.replyCurrentPage])
          void loadReplyPage(root, root.replyCurrentPage)
        if (state.replyTarget?.comment === comment) state.replyTarget = undefined
        if (state.totalCount !== undefined) state.totalCount = Math.max(0, state.totalCount - 1)
        onCountChange?.(-1)
      }
    } catch (error) {
      if (!disposed)
        toast.error(error instanceof Error ? error.message : t('moment_card.comment_delete_failed'))
    } finally {
      if (!disposed) comment.deleting = false
    }
  }

  function setReplyTarget(target?: CommentReplyTarget) {
    if (!disposed) state.replyTarget = target
  }

  return {
    loadComments,
    loadMoreComments,
    revealCommentCount,
    changeSort,
    loadReplies,
    loadReplyPage,
    toggleReplies,
    toggleLike,
    uploadImage,
    addComment,
    deleteComment,
    setReplyTarget,
  }
}
