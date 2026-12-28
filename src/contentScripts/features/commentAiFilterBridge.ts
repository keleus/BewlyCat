import { watch } from 'vue'

import { settings } from '~/logic'
import type { CommentAiFilterInputItem } from '~/utils/commentAiFilter'
import {
  COMMENT_AI_FILTER_PAGE_ABORT,
  COMMENT_AI_FILTER_PAGE_CACHE_CLEAR,
  COMMENT_AI_FILTER_PAGE_REQUEST,
  COMMENT_AI_FILTER_PAGE_RESPONSE,
  isCommentAiFilterEffective,
} from '~/utils/commentAiFilter'
import {
  classifyCommentsBatch,
  clearCommentAiFilterCache,
  getCommentAiFilterConfigFingerprint,
} from '~/utils/commentAiFilterClient'

let bridgeInstalled = false

interface ActiveBridgeRequest {
  aborted: boolean
  exemptIds: Set<string>
}

export function setupCommentAiFilterBridge() {
  if (bridgeInstalled) return
  bridgeInstalled = true

  const activeRequests = new Map<string, ActiveBridgeRequest>()

  watch(getCommentAiFilterConfigFingerprint, () => {
    clearCommentAiFilterCache()
  })

  watch(
    () => isCommentAiFilterEffective(settings.value),
    (effective) => {
      if (!effective) {
        for (const req of activeRequests.values()) req.aborted = true
        clearCommentAiFilterCache()
      }
    },
  )

  window.addEventListener('message', (event) => {
    if (
      event.source !== window ||
      !event.data ||
      typeof event.data !== 'object' ||
      Array.isArray(event.data)
    )
      return

    const { type } = event.data as { type?: unknown }
    if (type === COMMENT_AI_FILTER_PAGE_CACHE_CLEAR) {
      clearCommentAiFilterCache()
      return
    }

    if (type === COMMENT_AI_FILTER_PAGE_ABORT) {
      const abortPayload = event.data as {
        all?: unknown
        requestIds?: unknown
        exemptIds?: unknown
      }
      if (abortPayload.all === true) {
        for (const req of activeRequests.values()) req.aborted = true
      } else if (Array.isArray(abortPayload.requestIds)) {
        for (const id of abortPayload.requestIds) {
          if (typeof id === 'string') {
            const req = activeRequests.get(id)
            if (req) req.aborted = true
          }
        }
      }
      if (Array.isArray(abortPayload.exemptIds)) {
        for (const exemptId of abortPayload.exemptIds) {
          if (typeof exemptId !== 'string' || !exemptId) continue
          for (const req of activeRequests.values()) req.exemptIds.add(exemptId)
        }
      }
      return
    }

    if (type !== COMMENT_AI_FILTER_PAGE_REQUEST) return

    const payload = event.data as {
      requestId?: unknown
      comments?: unknown
      context?: { title?: unknown; source?: unknown }
      bypassCache?: unknown
    }
    const requestId = typeof payload.requestId === 'string' ? payload.requestId : ''
    if (!requestId) return

    const reply = (body: Record<string, unknown>) => {
      try {
        window.postMessage(
          {
            type: COMMENT_AI_FILTER_PAGE_RESPONSE,
            requestId,
            ...body,
          },
          window.location.origin,
        )
      } catch {
        // 忽略不透明来源或已卸载窗口的 postMessage 异常
      }
    }

    if (!isCommentAiFilterEffective(settings.value)) {
      reply({ partial: false, ok: true, results: [] })
      return
    }

    const rawComments = Array.isArray(payload.comments) ? payload.comments : []
    const comments: CommentAiFilterInputItem[] = []
    for (const item of rawComments) {
      if (!item || typeof item !== 'object') continue
      const record = item as Record<string, unknown>
      if (typeof record.id !== 'string' || !record.id.trim() || typeof record.text !== 'string')
        continue
      comments.push({
        id: record.id.trim(),
        author: typeof record.author === 'string' ? record.author : undefined,
        text: record.text,
        isReply: record.isReply === true,
        isUp: record.isUp === true,
        isSelf: record.isSelf === true,
        isTop: record.isTop === true,
        upLiked: record.upLiked === true,
        likeCount: typeof record.likeCount === 'number' ? record.likeCount : undefined,
        hasPictures: record.hasPictures === true,
      })
    }

    const reqState: ActiveBridgeRequest = {
      aborted: false,
      exemptIds: new Set(),
    }
    activeRequests.set(requestId, reqState)

    const isRequestActive = () => !reqState.aborted && isCommentAiFilterEffective(settings.value)

    const title =
      typeof payload.context?.title === 'string' ? payload.context.title : document.title
    void classifyCommentsBatch(comments, {
      context: { title, source: 'native' },
      bypassCache: payload.bypassCache === true,
      shouldContinue: isRequestActive,
      isCommentStillEligible: (item) => !reqState.exemptIds.has(item.id),
      onChunkResult: (chunkResults) => {
        if (!isRequestActive()) return
        reply({
          partial: true,
          ok: true,
          results: chunkResults,
        })
      },
    })
      .then((result) => {
        if (!isRequestActive()) {
          reply({ partial: false, ok: true, results: [] })
          return
        }
        reply({
          partial: false,
          ok: result.ok,
          results: result.results,
          error: result.error,
        })
      })
      .catch((error) => {
        if (!isRequestActive()) {
          reply({ partial: false, ok: true, results: [] })
          return
        }
        reply({
          partial: false,
          ok: false,
          results: [],
          error: error instanceof Error ? error.message : String(error),
        })
      })
      .finally(() => {
        activeRequests.delete(requestId)
      })
  })
}
