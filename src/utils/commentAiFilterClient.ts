import { settings } from '~/logic'
import type {
  CommentAiFilterClassifyRequest,
  CommentAiFilterClassifyResponse,
  CommentAiFilterConfigSnapshot,
  CommentAiFilterInputItem,
  CommentAiFilterTestRequest,
  CommentAiFilterTestResponse,
  CommentAiFilterVerdict,
} from '~/utils/commentAiFilter'
import {
  COMMENT_AI_FILTER_CLASSIFY_MESSAGE,
  COMMENT_AI_FILTER_DEFAULT_INDEX_TRANSLATE_MODEL,
  COMMENT_AI_FILTER_PROMPT_VERSION,
  COMMENT_AI_FILTER_TEST_MESSAGE,
  isCommentAiFilterEffective,
  matchLocalCommentAiFilterRule,
  normalizeCommentAiFilterBatchSize,
  normalizeCommentTextForAiFilter,
} from '~/utils/commentAiFilter'
import {
  compileCommentStaticFilter,
  isExemptCommentAuthor,
  matchStaticCommentFilter,
} from '~/utils/commentStaticFilter'
import { sendMessage } from '~/utils/messaging'

const MAX_CACHE_ENTRIES = 1200
const MAX_CONCURRENT_REQUESTS = 2
const TRANSIENT_RETRY_DELAY_MS = 800

function isRetryableTransientError(message: string | undefined): boolean {
  if (!message) return false
  // 仅对限流或网关瞬态 502/503/504 做一次有界重试，不对已超时请求叠加重试放大拥堵。
  return /HTTP (?:429|502|503|504)\b/iu.test(message)
}

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

interface CachedVerdict {
  lowQuality: boolean
  category?: string
  reason?: string
}

const verdictCache = new Map<string, CachedVerdict>()
const inFlightByKey = new Map<string, Promise<CachedVerdict | null>>()

let activeRequestCount = 0
const requestSlotWaiters: Array<() => void> = []

async function acquireRequestSlot() {
  if (activeRequestCount < MAX_CONCURRENT_REQUESTS) {
    activeRequestCount += 1
    return
  }
  await new Promise<void>((resolve) => requestSlotWaiters.push(resolve))
  activeRequestCount += 1
}

function releaseRequestSlot() {
  activeRequestCount = Math.max(0, activeRequestCount - 1)
  const next = requestSlotWaiters.shift()
  if (next) next()
}

export function getCommentAiFilterConfigFingerprint(): string {
  const s = settings.value
  const dims = [...(s.commentAiFilterDimensions || [])].sort().join(',')
  const staticGuard = s.enableCommentStaticFilter
    ? `S1:${s.commentStaticFilterIncludeReplies ? 'R1' : 'R0'}`
    : 'S0'
  return `${COMMENT_AI_FILTER_PROMPT_VERSION}|${COMMENT_AI_FILTER_DEFAULT_INDEX_TRANSLATE_MODEL}|${dims}|${staticGuard}|${s.commentAiFilterCustomPrompt.trim()}`
}

interface CacheKeyCommentMeta {
  author?: string
  isReply?: boolean
  isUp?: boolean
  isSelf?: boolean
  isTop?: boolean
  upLiked?: boolean
  hasPictures?: boolean
}

function normalizeContextKey(context?: CommentAiFilterClassifyRequest['context']): string {
  const source = context?.source ?? ''
  const title = context?.title?.replace(/\s+/gu, ' ').trim().slice(0, 120) ?? ''
  return `${source}|${title}`
}

function buildCacheKey(
  fingerprint: string,
  normalizedText: string,
  meta?: CacheKeyCommentMeta,
  context?: CommentAiFilterClassifyRequest['context'],
): string {
  const cleanAuthor = meta?.author?.trim() ?? ''
  const flags = [
    meta?.isReply ? 'R' : 'M',
    meta?.isTop ? 'T' : '',
    meta?.upLiked ? 'L' : '',
    meta?.hasPictures ? 'P' : '',
  ].join('')
  return `${fingerprint}\n${normalizeContextKey(context)}\n${flags}\n${cleanAuthor}\n${normalizedText}`
}

function setCacheEntry(key: string, value: CachedVerdict) {
  if (verdictCache.has(key)) verdictCache.delete(key)
  verdictCache.set(key, value)
  if (verdictCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = verdictCache.keys().next().value
    if (oldestKey !== undefined) verdictCache.delete(oldestKey)
  }
}

export function clearCommentAiFilterCache(
  comments?: CommentAiFilterInputItem[],
  context?: CommentAiFilterClassifyRequest['context'],
) {
  if (!comments?.length) {
    verdictCache.clear()
    return
  }

  const fingerprint = getCommentAiFilterConfigFingerprint()
  for (const comment of comments) {
    const normalized = normalizeCommentTextForAiFilter(comment.text)
    if (normalized) verdictCache.delete(buildCacheKey(fingerprint, normalized, comment, context))
  }
}

export function getCachedCommentVerdict(
  text: string,
  meta?: CacheKeyCommentMeta,
  context?: CommentAiFilterClassifyRequest['context'],
): CachedVerdict | undefined {
  if (!isCommentAiFilterEffective(settings.value)) return undefined
  if (meta && isExemptCommentAuthor(meta)) return undefined

  const normalized = normalizeCommentTextForAiFilter(text)
  if (!normalized) return undefined
  const key = buildCacheKey(getCommentAiFilterConfigFingerprint(), normalized, meta, context)
  const hit = verdictCache.get(key)
  if (!hit) return undefined
  // Refresh LRU order
  verdictCache.delete(key)
  verdictCache.set(key, hit)
  return hit
}

export interface ClassifyBatchResult {
  ok: boolean
  results: CommentAiFilterVerdict[]
  error?: string
}

function stripLocalOnlyFields(item: CommentAiFilterInputItem): CommentAiFilterInputItem {
  return {
    id: item.id,
    author: item.author,
    text: item.text,
    isReply: item.isReply,
    isTop: item.isTop,
    upLiked: item.upLiked,
    likeCount: item.likeCount,
    hasPictures: item.hasPictures,
  }
}

export async function classifyCommentsBatch(
  comments: CommentAiFilterInputItem[],
  options?: {
    context?: CommentAiFilterClassifyRequest['context']
    bypassCache?: boolean
    onChunkResult?: (verdicts: CommentAiFilterVerdict[]) => void
  },
): Promise<ClassifyBatchResult> {
  if (!comments.length) return { ok: true, results: [] }
  if (!isCommentAiFilterEffective(settings.value)) return { ok: true, results: [] }

  const fingerprint = getCommentAiFilterConfigFingerprint()
  const isCurrentActive = () =>
    isCommentAiFilterEffective(settings.value) &&
    getCommentAiFilterConfigFingerprint() === fingerprint

  const resultsById = new Map<string, CommentAiFilterVerdict>()
  const initialHits: CommentAiFilterVerdict[] = []

  // 相同正文（含同上下文与元数据）合并去重，只向模型发送一次，结果回填给所有同文案评论。
  const uncachedByKey = new Map<string, CommentAiFilterInputItem[]>()
  const uniqueUncachedItems: Array<{ key: string; item: CommentAiFilterInputItem }> = []
  const awaitedInFlight: Array<{
    key: string
    promise: Promise<CachedVerdict | null>
    members: CommentAiFilterInputItem[]
  }> = []
  const awaitedInFlightByKey = new Map<string, CommentAiFilterInputItem[]>()

  const dimensions = settings.value.commentAiFilterDimensions || []
  const customPrompt = settings.value.commentAiFilterCustomPrompt.trim()
  const staticIncludeReplies = settings.value.commentStaticFilterIncludeReplies !== false
  const compiledStaticFilter = compileCommentStaticFilter(
    settings.value.commentStaticFilterPresets,
    settings.value.commentStaticFilterRules,
  )

  for (const comment of comments) {
    // UP 主与当前登录者本人评论始终最优先放行，跳过静态规则、本地快筛、缓存与模型请求。
    if (isExemptCommentAuthor(comment)) {
      const verdict: CommentAiFilterVerdict = { id: comment.id, lowQuality: false }
      resultsById.set(comment.id, verdict)
      initialHits.push(verdict)
      continue
    }

    const staticCoversComment = !comment.isReply || staticIncludeReplies
    // 静态过滤是 AI 过滤前提且始终优先执行，命中的评论直接本地判定并跳过 AI 请求。
    if (staticCoversComment && compiledStaticFilter.hasAnyRule) {
      const staticMatch = matchStaticCommentFilter(comment, compiledStaticFilter)
      if (staticMatch) {
        resultsById.set(comment.id, staticMatch)
        initialHits.push(staticMatch)
        continue
      }
    }

    if (dimensions.length === 0 && !customPrompt) {
      const verdict: CommentAiFilterVerdict = { id: comment.id, lowQuality: false }
      resultsById.set(comment.id, verdict)
      initialHits.push(verdict)
      continue
    }

    const normalized = normalizeCommentTextForAiFilter(comment.text)
    if (!normalized) {
      const verdict: CommentAiFilterVerdict = { id: comment.id, lowQuality: false }
      resultsById.set(comment.id, verdict)
      initialHits.push(verdict)
      continue
    }

    // 静态过滤已接管该评论时，跳过与其重叠的 lowEffort（纯表情/打卡等）本地快筛，
    // 仍保留 AI 侧独有的 aiSlop 快筛，避免与用户的静态预设开关冲突。
    const localDimensions = staticCoversComment
      ? dimensions.filter((dim) => dim !== 'lowEffort')
      : dimensions
    const localMatch = matchLocalCommentAiFilterRule(comment, localDimensions)
    if (localMatch) {
      resultsById.set(comment.id, localMatch)
      initialHits.push(localMatch)
      continue
    }

    const cacheKey = buildCacheKey(fingerprint, normalized, comment, options?.context)
    if (!options?.bypassCache) {
      const cached = verdictCache.get(cacheKey)
      if (cached) {
        const verdict: CommentAiFilterVerdict = {
          id: comment.id,
          lowQuality: cached.lowQuality,
          category: cached.category,
          reason: cached.reason,
        }
        resultsById.set(comment.id, verdict)
        initialHits.push(verdict)
        continue
      }

      const existingInFlight = inFlightByKey.get(cacheKey)
      if (existingInFlight) {
        const existingMembers = awaitedInFlightByKey.get(cacheKey)
        if (existingMembers) {
          existingMembers.push(comment)
        } else {
          const members = [comment]
          awaitedInFlightByKey.set(cacheKey, members)
          awaitedInFlight.push({ key: cacheKey, promise: existingInFlight, members })
        }
        continue
      }
    }

    const bucket = uncachedByKey.get(cacheKey)
    if (bucket) {
      bucket.push(comment)
    } else {
      uncachedByKey.set(cacheKey, [comment])
      uniqueUncachedItems.push({
        key: cacheKey,
        item: {
          ...stripLocalOnlyFields(comment),
          text: normalized,
        },
      })
    }
  }

  if (initialHits.length > 0 && isCurrentActive()) options?.onChunkResult?.(initialHits)

  if (!uniqueUncachedItems.length && !awaitedInFlight.length) {
    return {
      ok: true,
      results: comments
        .map((c) => resultsById.get(c.id))
        .filter((v): v is CommentAiFilterVerdict => Boolean(v)),
    }
  }

  // 为本批次新建的唯一去重项注册在途 Promise，避免并发调用重复发送同文案请求。
  const keyResolvers = new Map<string, (value: CachedVerdict | null) => void>()
  const registeredInFlightKeys: string[] = []
  for (const entry of uniqueUncachedItems) {
    if (!inFlightByKey.has(entry.key)) {
      let resolveFn: (value: CachedVerdict | null) => void = () => {}
      const promise = new Promise<CachedVerdict | null>((resolve) => {
        resolveFn = resolve
      })
      inFlightByKey.set(entry.key, promise)
      keyResolvers.set(entry.key, resolveFn)
      registeredInFlightKeys.push(entry.key)
    }
  }

  const settleKey = (key: string, value: CachedVerdict | null) => {
    const resolveFn = keyResolvers.get(key)
    if (resolveFn) {
      keyResolvers.delete(key)
      inFlightByKey.delete(key)
      resolveFn(value)
    }
  }

  const batchSize = normalizeCommentAiFilterBatchSize(settings.value.commentAiFilterBatchSize)
  const chunks: Array<Array<{ key: string; item: CommentAiFilterInputItem }>> = []
  for (let i = 0; i < uniqueUncachedItems.length; i += batchSize)
    chunks.push(uniqueUncachedItems.slice(i, i + batchSize))

  let lastError: string | undefined
  let stopBatch = false
  let cursor = 0

  async function requestChunk(
    chunkItems: CommentAiFilterInputItem[],
  ): Promise<CommentAiFilterClassifyResponse> {
    await acquireRequestSlot()
    try {
      if (!isCurrentActive()) {
        return { ok: false, disabled: true, error: 'AI comment filter is disabled.' }
      }
      let response = await sendMessage<
        CommentAiFilterClassifyRequest,
        CommentAiFilterClassifyResponse
      >(COMMENT_AI_FILTER_CLASSIFY_MESSAGE, {
        comments: chunkItems,
        context: options?.context,
      })
      if (
        response &&
        !response.ok &&
        !response.disabled &&
        !response.fatal &&
        isRetryableTransientError(response.error) &&
        isCurrentActive()
      ) {
        await delay(TRANSIENT_RETRY_DELAY_MS)
        if (!isCurrentActive()) {
          return { ok: false, disabled: true, error: 'AI comment filter is disabled.' }
        }
        response = await sendMessage<
          CommentAiFilterClassifyRequest,
          CommentAiFilterClassifyResponse
        >(COMMENT_AI_FILTER_CLASSIFY_MESSAGE, {
          comments: chunkItems,
          context: options?.context,
        })
      }
      return response
    } finally {
      releaseRequestSlot()
    }
  }

  async function runWorker() {
    while (cursor < chunks.length && !stopBatch) {
      const chunkIndex = cursor
      cursor += 1
      const chunk = chunks[chunkIndex]
      if (!chunk?.length) continue

      if (!isCurrentActive()) {
        stopBatch = true
        for (const entry of chunk) settleKey(entry.key, null)
        break
      }

      try {
        const response = await requestChunk(chunk.map((entry) => entry.item))

        if (!response || !response.ok) {
          for (const entry of chunk) settleKey(entry.key, null)
          if (response?.disabled) {
            stopBatch = true
            break
          }
          lastError = response?.error || 'AI classification failed.'
          if (response?.fatal) stopBatch = true
          continue
        }

        if (!isCurrentActive()) {
          stopBatch = true
          for (const entry of chunk) settleKey(entry.key, null)
          break
        }

        const verdictByRepresentativeId = new Map(response.results.map((item) => [item.id, item]))
        const chunkVerdicts: CommentAiFilterVerdict[] = []
        for (const { key, item: representative } of chunk) {
          const verdict = verdictByRepresentativeId.get(representative.id) ?? {
            id: representative.id,
            lowQuality: false,
          }
          const cacheValue: CachedVerdict = {
            lowQuality: verdict.lowQuality,
            category: verdict.category,
            reason: verdict.reason,
          }
          setCacheEntry(key, cacheValue)
          settleKey(key, cacheValue)

          const group = uncachedByKey.get(key) ?? [representative]
          for (const member of group) {
            const resolved: CommentAiFilterVerdict = {
              id: member.id,
              lowQuality: verdict.lowQuality,
              category: verdict.category,
              reason: verdict.reason,
            }
            resultsById.set(member.id, resolved)
            chunkVerdicts.push(resolved)
          }
        }

        if (chunkVerdicts.length > 0 && isCurrentActive()) options?.onChunkResult?.(chunkVerdicts)
      } catch (error) {
        for (const entry of chunk) settleKey(entry.key, null)
        lastError = error instanceof Error ? error.message : String(error)
      }
    }
  }

  try {
    const workerCount = Math.min(MAX_CONCURRENT_REQUESTS, chunks.length)
    await Promise.all([
      ...Array.from({ length: workerCount }, () => runWorker()),
      ...awaitedInFlight.map(async ({ promise, members }) => {
        const shared = await promise
        if (!shared || !isCurrentActive()) return
        const verdicts: CommentAiFilterVerdict[] = members.map((member) => {
          const resolved: CommentAiFilterVerdict = {
            id: member.id,
            lowQuality: shared.lowQuality,
            category: shared.category,
            reason: shared.reason,
          }
          resultsById.set(member.id, resolved)
          return resolved
        })
        if (verdicts.length > 0 && isCurrentActive()) options?.onChunkResult?.(verdicts)
      }),
    ])
  } finally {
    for (const key of registeredInFlightKeys) settleKey(key, null)
  }

  if (!isCurrentActive()) return { ok: true, results: [] }

  const orderedResults = comments
    .map((c) => resultsById.get(c.id))
    .filter((v): v is CommentAiFilterVerdict => Boolean(v))

  return {
    ok: !lastError,
    results: orderedResults,
    error: lastError,
  }
}

export function testCommentAiFilterConnection(
  configOverride?: Partial<CommentAiFilterConfigSnapshot>,
): Promise<CommentAiFilterTestResponse> {
  return sendMessage<CommentAiFilterTestRequest, CommentAiFilterTestResponse>(
    COMMENT_AI_FILTER_TEST_MESSAGE,
    configOverride ? { config: configOverride } : {},
  )
}
