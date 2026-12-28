import type { Ref } from 'vue'
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'

import { settings } from '~/logic'
import { useTopBarStore } from '~/stores/topBarStore'
import type {
  CommentAiFilterDisplayMode,
  CommentAiFilterInputItem,
  CommentAiFilterVerdict,
} from '~/utils/commentAiFilter'
import {
  isCommentAiFilterEffective,
  isCommentStaticFilterEffective,
  normalizeCommentTextForAiFilter,
} from '~/utils/commentAiFilter'
import {
  classifyCommentsBatch,
  clearCommentAiFilterCache,
  getCachedCommentVerdict,
  getCommentAiFilterConfigFingerprint,
} from '~/utils/commentAiFilterClient'
import {
  compileCommentStaticFilter,
  isExemptCommentAuthor,
  matchStaticCommentFilter,
  normalizePositiveMid,
} from '~/utils/commentStaticFilter'
import { getUserID } from '~/utils/main'

import type { CommentPreviewState, PreviewComment } from './commentPreview'
import { getActiveSubReplies } from './commentPreview'
import type { DisplayMoment } from './types'

const AUTO_SCAN_DEBOUNCE_MS = 350

function extractCommentText(comment: PreviewComment): string {
  return comment.content.map((part) => part.text).join('')
}

export function useMomentCommentAiFilter(
  moment: DisplayMoment,
  state: CommentPreviewState,
  scrollerRef?: Ref<HTMLElement | undefined>,
) {
  const account = useTopBarStore()
  const staticEnabled = computed(() => isCommentStaticFilterEffective(settings.value))
  const aiEnabled = computed(() => isCommentAiFilterEffective(settings.value))
  const enabled = computed(() => aiEnabled.value || staticEnabled.value)
  const displayMode = computed(() => settings.value.commentAiFilterDisplayMode)
  const staticDisplayMode = computed(() => settings.value.commentStaticFilterDisplayMode)
  const autoScan = computed(() => settings.value.commentAiFilterAutoScan)
  const includeReplies = computed(() => settings.value.commentAiFilterIncludeReplies)
  const staticIncludeReplies = computed(() => settings.value.commentStaticFilterIncludeReplies)
  const compiledStaticFilter = computed(() =>
    compileCommentStaticFilter(
      settings.value.commentStaticFilterPresets,
      settings.value.commentStaticFilterRules,
    ),
  )
  const effectiveUpperMid = computed(
    () => normalizePositiveMid(state.upperMid) || normalizePositiveMid(moment.author.mid),
  )
  const currentUserMid = computed(() => {
    if (!account.isLogin) return ''
    return normalizePositiveMid(account.userInfo.mid) || normalizePositiveMid(getUserID())
  })
  const filterContext = computed(() => ({
    title: moment.title || moment.author.name || '',
    source: 'moments' as const,
  }))

  const paused = ref(false)
  const scanning = ref(false)
  const error = ref('')

  const verdicts = reactive(new Map<string, CommentAiFilterVerdict>())
  const failedErrors = reactive(new Map<string, string>())
  const expandedIds = reactive(new Set<string>())
  const dismissedIds = reactive(new Set<string>())
  const visibleIds = reactive(new Set<string>())
  const inFlightIds = reactive(new Set<string>())

  let generation = 0
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  let observer: IntersectionObserver | null = null
  let observedElements = new WeakSet<Element>()

  function getCommentAuthorFlags(comment: PreviewComment) {
    const authorMid = normalizePositiveMid(comment.mid)
    const isUp = Boolean(
      effectiveUpperMid.value && authorMid && authorMid === effectiveUpperMid.value,
    )
    const isSelf = Boolean(currentUserMid.value && authorMid && authorMid === currentUserMid.value)
    return { isUp, isSelf }
  }

  function disconnectObserver() {
    observer?.disconnect()
    observer = null
    observedElements = new WeakSet<Element>()
    visibleIds.clear()
  }

  function syncViewportObserver() {
    const scroller = scrollerRef?.value
    if (
      !scroller ||
      !state.expanded ||
      !aiEnabled.value ||
      typeof IntersectionObserver === 'undefined'
    ) {
      disconnectObserver()
      return
    }

    if (!observer) {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const id = (entry.target as HTMLElement).dataset.commentId
            if (!id) continue
            if (entry.isIntersecting) visibleIds.add(id)
            else visibleIds.delete(id)
          }
        },
        {
          // 评论区改为随页面自然流式展开后，相对文档视口判断评论可见性。
          root: null,
          rootMargin: '120px 0px',
          threshold: 0.01,
        },
      )
    }

    const nodes = Array.from(scroller.querySelectorAll<HTMLElement>('[data-comment-id]'))
    for (const node of nodes) {
      if (!observedElements.has(node)) {
        observedElements.add(node)
        observer.observe(node)
      }
    }
  }

  function isCommentVisible(id: string): boolean {
    if (!scrollerRef || typeof IntersectionObserver === 'undefined') return true
    return visibleIds.has(id)
  }

  const exemptIds = computed<Set<string>>(() => {
    const set = new Set<string>()
    const paginationMode = settings.value.commentReplyPaginationMode
    const check = (comment: PreviewComment) => {
      if (!comment.id) return
      const flags = getCommentAuthorFlags(comment)
      if (isExemptCommentAuthor(flags)) set.add(comment.id)
    }
    for (const root of state.comments) {
      check(root)
      const replies = getActiveSubReplies(root, paginationMode)
      for (const reply of replies) check(reply)
    }
    return set
  })

  const staticVerdicts = computed<Map<string, CommentAiFilterVerdict>>(() => {
    const map = new Map<string, CommentAiFilterVerdict>()
    if (!staticEnabled.value || !compiledStaticFilter.value.hasAnyRule) return map

    const paginationMode = settings.value.commentReplyPaginationMode
    const checkComment = (comment: PreviewComment, isReply: boolean) => {
      if (!comment.id || map.has(comment.id)) return
      const { isUp, isSelf } = getCommentAuthorFlags(comment)
      if (isExemptCommentAuthor({ isUp, isSelf })) return
      const text = extractCommentText(comment)
      const hit = matchStaticCommentFilter(
        {
          id: comment.id,
          author: comment.author || undefined,
          text,
          isReply,
          isUp,
          isSelf,
          hasPictures: comment.pictures.length > 0,
        },
        compiledStaticFilter.value,
      )
      if (hit) map.set(comment.id, hit)
    }

    for (const root of state.comments) {
      checkComment(root, false)
      if (staticIncludeReplies.value) {
        const replies = getActiveSubReplies(root, paginationMode)
        for (const reply of replies) checkComment(reply, true)
      }
    }

    return map
  })

  const eligibleComments = computed<CommentAiFilterInputItem[]>(() => {
    if (!aiEnabled.value) return []
    const items: CommentAiFilterInputItem[] = []
    const seen = new Set<string>()
    const paginationMode = settings.value.commentReplyPaginationMode

    const pushComment = (comment: PreviewComment, isReply: boolean) => {
      if (!comment.id || seen.has(comment.id)) return
      const { isUp, isSelf } = getCommentAuthorFlags(comment)
      // UP 主与当前登录者本人评论始终免过滤，直接跳过 AI 候选列表与缓存水合。
      if (isExemptCommentAuthor({ isUp, isSelf })) return
      const text = extractCommentText(comment)
      if (!normalizeCommentTextForAiFilter(text)) return
      seen.add(comment.id)
      items.push({
        id: comment.id,
        author: comment.author || undefined,
        text,
        isReply,
        isUp,
        isSelf,
        isTop: comment.isTop === true,
        upLiked: comment.upLiked === true,
        likeCount: comment.likeCount,
        hasPictures: comment.pictures.length > 0,
      })
    }

    let visibleRootCount = 0
    for (const root of state.comments) {
      pushComment(root, false)
      if (includeReplies.value) {
        const replies = getActiveSubReplies(root, paginationMode)
        for (const reply of replies) pushComment(reply, true)
      }
      if (!isCommentHidden(root.id)) {
        visibleRootCount += 1
        if (visibleRootCount >= state.visibleCount) break
      }
    }

    return items
  })

  const unscannedComments = computed(() =>
    eligibleComments.value.filter(
      (item) =>
        isCommentVisible(item.id) &&
        !exemptIds.value.has(item.id) &&
        !dismissedIds.has(item.id) &&
        !staticVerdicts.value.has(item.id) &&
        !verdicts.has(item.id) &&
        !inFlightIds.has(item.id),
    ),
  )

  const flaggedCount = computed(() => {
    if (!enabled.value || paused.value) return 0

    const flaggedIds = new Set<string>()
    if (staticEnabled.value) {
      for (const id of staticVerdicts.value.keys()) {
        if (!dismissedIds.has(id) && !exemptIds.value.has(id)) flaggedIds.add(id)
      }
    }
    if (aiEnabled.value) {
      for (const item of eligibleComments.value) {
        if (dismissedIds.has(item.id) || exemptIds.value.has(item.id)) continue
        if (verdicts.get(item.id)?.lowQuality) flaggedIds.add(item.id)
      }
    }
    return flaggedIds.size
  })

  function hydrateFromCache(items: CommentAiFilterInputItem[]) {
    if (!aiEnabled.value) return
    for (const item of items) {
      if (isExemptCommentAuthor(item) || verdicts.has(item.id)) continue
      const cached = getCachedCommentVerdict(item.text, item, filterContext.value)
      if (cached) {
        verdicts.set(item.id, {
          id: item.id,
          lowQuality: cached.lowQuality,
          category: cached.category,
          reason: cached.reason,
        })
      }
    }
  }

  function getCommentAiStatus(
    commentId: string,
  ): 'analyzing' | 'passed' | 'flagged' | 'error' | null {
    if (!enabled.value || paused.value || exemptIds.value.has(commentId)) return null
    if (dismissedIds.has(commentId)) return aiEnabled.value ? 'passed' : null
    if (staticEnabled.value && staticVerdicts.value.has(commentId)) return 'flagged'
    if (!aiEnabled.value) return null
    if (inFlightIds.has(commentId)) return 'analyzing'
    const verdict = verdicts.get(commentId)
    if (verdict) return verdict.lowQuality ? 'flagged' : 'passed'
    if (failedErrors.has(commentId)) return 'error'
    return null
  }

  function getCommentError(commentId: string): string {
    return failedErrors.get(commentId) ?? ''
  }

  async function retryComment(commentId: string) {
    if (!aiEnabled.value || paused.value) return
    if (
      exemptIds.value.has(commentId) ||
      dismissedIds.has(commentId) ||
      staticVerdicts.value.has(commentId)
    )
      return
    const target = eligibleComments.value.find((item) => item.id === commentId)
    if (!target || isExemptCommentAuthor(target) || inFlightIds.has(commentId)) return

    const currentGen = generation
    failedErrors.delete(commentId)
    inFlightIds.add(commentId)
    scanning.value = true
    try {
      const response = await classifyCommentsBatch([target], {
        context: filterContext.value,
        bypassCache: true,
        shouldContinue: () => currentGen === generation && aiEnabled.value && !paused.value,
        isCommentStillEligible: (item) =>
          !exemptIds.value.has(item.id) &&
          !dismissedIds.has(item.id) &&
          !staticVerdicts.value.has(item.id),
      })
      if (currentGen !== generation || !aiEnabled.value) return
      for (const item of response.results) {
        if (exemptIds.value.has(item.id)) continue
        verdicts.set(item.id, item)
        failedErrors.delete(item.id)
      }
      if (!response.ok && response.error && !verdicts.has(commentId))
        failedErrors.set(commentId, response.error)
    } catch (err) {
      if (currentGen === generation && aiEnabled.value)
        failedErrors.set(commentId, err instanceof Error ? err.message : String(err))
    } finally {
      if (currentGen === generation) {
        inFlightIds.delete(commentId)
        scanning.value = inFlightIds.size > 0
      }
    }
  }

  function getFlaggedVerdict(commentId: string): CommentAiFilterVerdict | undefined {
    if (
      !enabled.value ||
      paused.value ||
      exemptIds.value.has(commentId) ||
      dismissedIds.has(commentId)
    )
      return undefined
    if (staticEnabled.value) {
      const staticHit = staticVerdicts.value.get(commentId)
      if (staticHit) return staticHit
    }
    if (!aiEnabled.value) return undefined
    const verdict = verdicts.get(commentId)
    return verdict?.lowQuality ? verdict : undefined
  }

  function getEffectiveDisplayMode(commentId: string): CommentAiFilterDisplayMode {
    return getFlaggedVerdict(commentId)?.source === 'static'
      ? staticDisplayMode.value
      : displayMode.value
  }

  function isCommentHidden(commentId: string): boolean {
    return Boolean(getFlaggedVerdict(commentId)) && getEffectiveDisplayMode(commentId) === 'hide'
  }

  function isCommentCollapsed(commentId: string): boolean {
    return (
      Boolean(getFlaggedVerdict(commentId)) &&
      getEffectiveDisplayMode(commentId) === 'collapse' &&
      !expandedIds.has(commentId)
    )
  }

  function isCommentExpanded(commentId: string): boolean {
    return expandedIds.has(commentId)
  }

  function toggleExpand(commentId: string) {
    if (expandedIds.has(commentId)) expandedIds.delete(commentId)
    else expandedIds.add(commentId)
  }

  function dismissComment(commentId: string) {
    dismissedIds.add(commentId)
  }

  async function scanNow(forceRescan = false) {
    if (!aiEnabled.value) return
    paused.value = false
    error.value = ''

    if (forceRescan) {
      generation += 1
      verdicts.clear()
      failedErrors.clear()
      dismissedIds.clear()
      inFlightIds.clear()
      clearCommentAiFilterCache(eligibleComments.value, filterContext.value)
    } else {
      hydrateFromCache(eligibleComments.value)
    }

    const visibleTargets = eligibleComments.value.filter(
      (item) =>
        isCommentVisible(item.id) &&
        !isExemptCommentAuthor(item) &&
        !exemptIds.value.has(item.id) &&
        !staticVerdicts.value.has(item.id),
    )
    const targets = forceRescan ? visibleTargets : [...unscannedComments.value]
    if (!targets.length) return

    const currentGen = generation
    for (const item of targets) {
      inFlightIds.add(item.id)
      failedErrors.delete(item.id)
    }
    scanning.value = true

    try {
      const response = await classifyCommentsBatch(targets, {
        context: filterContext.value,
        bypassCache: forceRescan,
        shouldContinue: () => currentGen === generation && aiEnabled.value && !paused.value,
        isCommentStillEligible: (item) =>
          !exemptIds.value.has(item.id) &&
          !dismissedIds.has(item.id) &&
          !staticVerdicts.value.has(item.id),
        onChunkResult: (chunkResults) => {
          if (currentGen !== generation || !aiEnabled.value) return
          for (const item of chunkResults) {
            if (exemptIds.value.has(item.id)) continue
            verdicts.set(item.id, item)
            failedErrors.delete(item.id)
            inFlightIds.delete(item.id)
          }
        },
      })

      if (currentGen !== generation || !aiEnabled.value) return

      for (const item of response.results) {
        if (exemptIds.value.has(item.id)) continue
        verdicts.set(item.id, item)
        failedErrors.delete(item.id)
      }

      if (!response.ok && response.error) {
        error.value = response.error
        for (const item of targets) {
          if (!verdicts.has(item.id) && !exemptIds.value.has(item.id))
            failedErrors.set(item.id, response.error)
        }
      }
    } catch (err) {
      if (currentGen === generation && aiEnabled.value) {
        const message = err instanceof Error ? err.message : String(err)
        error.value = message
        for (const item of targets) {
          if (!verdicts.has(item.id) && !exemptIds.value.has(item.id))
            failedErrors.set(item.id, message)
        }
      }
    } finally {
      if (currentGen === generation) {
        for (const item of targets) inFlightIds.delete(item.id)
        scanning.value = inFlightIds.size > 0
      }
    }
  }

  function togglePaused() {
    paused.value = !paused.value
    if (paused.value) {
      clearTimeout(debounceTimer)
      debounceTimer = undefined
      generation += 1
      inFlightIds.clear()
      scanning.value = false
    } else if (aiEnabled.value && autoScan.value) {
      void scanNow(false)
    }
  }

  function scheduleAutoScan() {
    clearTimeout(debounceTimer)
    if (!state.expanded || !aiEnabled.value || paused.value || !autoScan.value) return

    hydrateFromCache(eligibleComments.value)
    if (!unscannedComments.value.length) return

    debounceTimer = setTimeout(() => {
      debounceTimer = undefined
      if (state.expanded && aiEnabled.value && !paused.value && autoScan.value) void scanNow(false)
    }, AUTO_SCAN_DEBOUNCE_MS)
  }

  watch(aiEnabled, (isActive) => {
    clearTimeout(debounceTimer)
    debounceTimer = undefined
    generation += 1
    inFlightIds.clear()
    scanning.value = false
    error.value = ''
    if (!isActive) {
      verdicts.clear()
      failedErrors.clear()
      clearCommentAiFilterCache()
      disconnectObserver()
    } else {
      scheduleAutoScan()
    }
  })

  watch(staticEnabled, (isActive) => {
    if (!isActive) {
      paused.value = false
      expandedIds.clear()
      dismissedIds.clear()
    }
  })

  watch([effectiveUpperMid, currentUserMid], () => {
    for (const id of exemptIds.value) {
      verdicts.delete(id)
      failedErrors.delete(id)
      inFlightIds.delete(id)
    }
    scheduleAutoScan()
  })

  const aiSemanticFingerprint = computed(() => {
    const s = settings.value
    const dims = [...(s.commentAiFilterDimensions || [])].sort().join(',')
    const staticCoverage = s.enableCommentStaticFilter
      ? `S1:${s.commentStaticFilterIncludeReplies !== false ? 'R1' : 'R0'}`
      : 'S0'
    return `${dims}|${staticCoverage}|${s.commentAiFilterCustomPrompt.trim()}`
  })

  watch(
    [getCommentAiFilterConfigFingerprint, aiSemanticFingerprint],
    ([, nextSemantic], [, prevSemantic]) => {
      generation += 1
      failedErrors.clear()
      inFlightIds.clear()
      error.value = ''
      scanning.value = false
      if (nextSemantic !== prevSemantic) {
        verdicts.clear()
      } else {
        // 仅静态规则/预设或回复范围变化时，仅移除新命中静态规则或不再符合范围的旧判定，避免不必要全量重扫。
        const eligibleIdSet = new Set(eligibleComments.value.map((item) => item.id))
        for (const id of Array.from(verdicts.keys())) {
          if (staticVerdicts.value.has(id) || !eligibleIdSet.has(id)) verdicts.delete(id)
        }
      }
      clearCommentAiFilterCache()
      scheduleAutoScan()
    },
  )

  watch(
    () => [
      state.expanded,
      aiEnabled.value,
      scrollerRef?.value,
      eligibleComments.value.map((item) => item.id).join(','),
    ],
    () => {
      void nextTick(() => syncViewportObserver())
    },
    { immediate: true },
  )

  watch(
    () => [
      state.expanded,
      aiEnabled.value,
      paused.value,
      autoScan.value,
      unscannedComments.value.map((item) => item.id).join(','),
    ],
    () => {
      scheduleAutoScan()
    },
    { immediate: true },
  )

  onBeforeUnmount(() => {
    clearTimeout(debounceTimer)
    disconnectObserver()
    generation += 1
  })

  return {
    aiEnabled,
    staticEnabled,
    enabled,
    displayMode,
    staticDisplayMode,
    autoScan,
    paused,
    scanning,
    error,
    eligibleComments,
    unscannedComments,
    flaggedCount,
    getCommentAiStatus,
    getCommentError,
    retryComment,
    getFlaggedVerdict,
    getEffectiveDisplayMode,
    isCommentHidden,
    isCommentCollapsed,
    isCommentExpanded,
    toggleExpand,
    dismissComment,
    togglePaused,
    scanNow,
  }
}
