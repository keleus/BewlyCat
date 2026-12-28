import browser from 'webextension-polyfill'

import type {
  CommentAiFilterClassifyRequest,
  CommentAiFilterClassifyResponse,
  CommentAiFilterConfigSnapshot,
  CommentAiFilterInputItem,
  CommentAiFilterModelAttempt,
  CommentAiFilterTestRequest,
  CommentAiFilterTestResponse,
  CommentAiFilterVerdict,
} from '~/utils/commentAiFilter'
import {
  buildCommentAiFilterMessages,
  COMMENT_AI_FILTER_CLASSIFY_MESSAGE,
  COMMENT_AI_FILTER_DEFAULT_DIMENSIONS,
  COMMENT_AI_FILTER_DEFAULT_INDEX_TRANSLATE_MODEL,
  COMMENT_AI_FILTER_FALLBACK_INDEX_TRANSLATE_MODELS,
  COMMENT_AI_FILTER_INDEX_TRANSLATE_BASE_URL,
  COMMENT_AI_FILTER_TEST_MESSAGE,
  isCommentAiFilterEffective,
  isCommentStaticFilterEffective,
  normalizeCommentAiFilterDimensions,
  parseCommentAiFilterResponse,
  resolveChatCompletionsUrl,
} from '~/utils/commentAiFilter'
import type { CommentStaticFilterPreset } from '~/utils/commentStaticFilter'
import {
  compileCommentStaticFilter,
  isExemptCommentAuthor,
  matchStaticCommentFilter,
  normalizeCommentStaticFilterPresets,
} from '~/utils/commentStaticFilter'
import { onMessage } from '~/utils/messaging'

const REQUEST_TIMEOUT_MS = 25_000
const MAX_COMMENTS_PER_CALL = 40
const FALLBACK_UNAVAILABLE_COOLDOWN_MS = 10 * 60_000
const FALLBACK_TRANSIENT_COOLDOWN_MS = 2 * 60_000
const INDEX_TRANSLATE_HEADER_RULE_ID = 1005
const INDEX_TRANSLATE_ORIGIN = 'https://index-translate.bilibili.com'

let indexTranslateHeaderRuleReady: Promise<void> | null = null
const fallbackModelCooldownUntil = new Map<string, number>()

interface StoredCommentAiFilterConfig extends CommentAiFilterConfigSnapshot {
  enabled: boolean
  staticEnabled: boolean
  aiIncludeReplies: boolean
  staticIncludeReplies: boolean
  staticPresets: CommentStaticFilterPreset[]
  staticRules: string
}

/**
 * Chromium 后台 Service Worker 发起 POST 请求会自动附带 `Origin: chrome-extension://...`，
 * 会被 B 站 WAF（openresty）直接拦截并返回 HTTP 412。
 * 用仅作用于非标签页（后台自身）的会话规则把 Origin/Referer 改写为目标站，避免 412。
 */
function ensureIndexTranslateHeaderRule(): Promise<void> {
  if (
    process.env.FIREFOX ||
    typeof browser.declarativeNetRequest?.updateSessionRules !== 'function'
  )
    return Promise.resolve()

  indexTranslateHeaderRuleReady ??= browser.declarativeNetRequest
    .updateSessionRules({
      removeRuleIds: [INDEX_TRANSLATE_HEADER_RULE_ID],
      addRules: [
        {
          id: INDEX_TRANSLATE_HEADER_RULE_ID,
          priority: 2,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              { header: 'origin', operation: 'set', value: INDEX_TRANSLATE_ORIGIN },
              { header: 'referer', operation: 'set', value: `${INDEX_TRANSLATE_ORIGIN}/` },
            ],
          },
          condition: {
            urlFilter: '||index-translate.bilibili.com',
            resourceTypes: ['xmlhttprequest'],
            requestMethods: ['post'],
            tabIds: [-1],
          },
        },
      ],
    })
    .catch((error) => {
      indexTranslateHeaderRuleReady = null
      console.warn('[BewlyCat] Failed to register Index-Translate header rule:', error)
    })

  return indexTranslateHeaderRuleReady
}

function parseStoredObject(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
        return parsed as Record<string, unknown>
    } catch {
      return {}
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value))
    return value as Record<string, unknown>
  return {}
}

async function readCommentAiFilterConfig(
  override?: Partial<CommentAiFilterConfigSnapshot>,
): Promise<StoredCommentAiFilterConfig> {
  const stored = await browser.storage.local.get(['settings'])
  const settingsObj = parseStoredObject(stored.settings)

  const settingsLike = {
    enableCommentEnhancements: settingsObj.enableCommentEnhancements !== false,
    enableCommentStaticFilter: settingsObj.enableCommentStaticFilter === true,
    enableCommentAiFilter: settingsObj.enableCommentAiFilter === true,
  }
  const staticEnabled = isCommentStaticFilterEffective(settingsLike)
  const enabled = isCommentAiFilterEffective(settingsLike)

  const base: StoredCommentAiFilterConfig = {
    enabled,
    staticEnabled,
    dimensions: normalizeCommentAiFilterDimensions(
      settingsObj.commentAiFilterDimensions ?? COMMENT_AI_FILTER_DEFAULT_DIMENSIONS,
    ),
    customPrompt:
      typeof settingsObj.commentAiFilterCustomPrompt === 'string'
        ? settingsObj.commentAiFilterCustomPrompt.trim()
        : '',
    aiIncludeReplies: settingsObj.commentAiFilterIncludeReplies !== false,
    staticIncludeReplies: settingsObj.commentStaticFilterIncludeReplies !== false,
    staticPresets: normalizeCommentStaticFilterPresets(settingsObj.commentStaticFilterPresets),
    staticRules:
      typeof settingsObj.commentStaticFilterRules === 'string'
        ? settingsObj.commentStaticFilterRules.trim()
        : '',
  }

  if (!override) return base

  return {
    ...base,
    dimensions:
      override.dimensions !== undefined
        ? normalizeCommentAiFilterDimensions(override.dimensions)
        : base.dimensions,
    customPrompt:
      typeof override.customPrompt === 'string' ? override.customPrompt.trim() : base.customPrompt,
  }
}

function resolveEndpoint():
  | {
      url: string
      primaryModel: string
      fallbackModels: readonly string[]
      apiKey: string
    }
  | {
      error: string
    } {
  const url = resolveChatCompletionsUrl(COMMENT_AI_FILTER_INDEX_TRANSLATE_BASE_URL)
  if (!url) return { error: 'Failed to resolve Index-Translate endpoint URL.' }

  // 暂不开放外部供应商配置，固定使用 B 站内置免费 Index-Translate 接口：
  // 规则过滤前置后，剩余评论直接由 Index-Translate-9B 判定；仅在 9B 非致命异常时
  // 按冷却窗口有界尝试升级回退，绝不降档至 Index-Translate-2B。
  return {
    url,
    primaryModel: COMMENT_AI_FILTER_DEFAULT_INDEX_TRANSLATE_MODEL,
    fallbackModels: COMMENT_AI_FILTER_FALLBACK_INDEX_TRANSLATE_MODELS,
    apiKey: 'index',
  }
}

function extractMessageContent(data: unknown): string {
  if (!data || typeof data !== 'object') return ''

  const choices = (data as { choices?: unknown }).choices
  if (!Array.isArray(choices) || choices.length === 0) return ''

  const first = choices[0] as { message?: { content?: unknown }; text?: unknown } | undefined
  const content = first?.message?.content ?? first?.text
  if (typeof content === 'string') return content

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (
          part &&
          typeof part === 'object' &&
          typeof (part as { text?: unknown }).text === 'string'
        )
          return (part as { text: string }).text
        return ''
      })
      .join('\n')
  }

  return ''
}

function extractApiErrorMessage(status: number, statusText: string, bodyText: string): string {
  if (bodyText) {
    try {
      const parsed = JSON.parse(bodyText) as {
        error?: { message?: unknown } | string
        message?: unknown
        detail?: unknown
      }
      const detail =
        typeof parsed.error === 'string'
          ? parsed.error
          : typeof parsed.error?.message === 'string'
            ? parsed.error.message
            : typeof parsed.message === 'string'
              ? parsed.message
              : typeof parsed.detail === 'string'
                ? parsed.detail
                : ''
      if (detail) return `HTTP ${status}: ${detail.slice(0, 180)}`
    } catch {
      const trimmed = bodyText.replace(/\s+/gu, ' ').trim()
      if (/^<!doctype\s+html|^<html\b/iu.test(trimmed))
        return `HTTP ${status}: 请求被服务端风控/网关拦截（返回了 HTML 页面）`
      if (trimmed) return `HTTP ${status}: ${trimmed.slice(0, 160)}`
    }
  }
  return `HTTP ${status}${statusText ? ` ${statusText}` : ''}`
}

async function callSingleModel(
  url: string,
  model: string,
  headers: Record<string, string>,
  messages: Array<{ role: 'system' | 'user'; content: string }>,
  comments: CommentAiFilterInputItem[],
  config: CommentAiFilterConfigSnapshot,
): Promise<CommentAiFilterClassifyResponse & { fatal?: boolean; modelUnsupported?: boolean }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      // 不携带 B 站登录 Cookie，避免凭据泄露给外部模型接口。
      credentials: 'omit',
      signal: controller.signal,
      body: JSON.stringify({
        model,
        messages,
        temperature: 0,
        max_tokens: Math.min(768, 128 + comments.length * 96),
        stream: false,
      }),
    })

    const bodyText = await response.text()
    if (!response.ok) {
      const fatal = response.status === 401 || response.status === 403 || response.status === 412
      const modelUnsupported =
        response.status === 400 || response.status === 404 || response.status === 422
      return {
        ok: false,
        fatal,
        modelUnsupported,
        error: extractApiErrorMessage(response.status, response.statusText, bodyText),
      }
    }

    let parsedBody: unknown
    try {
      parsedBody = JSON.parse(bodyText)
    } catch {
      return {
        ok: false,
        error: 'API returned non-JSON response.',
      }
    }

    const content = extractMessageContent(parsedBody)
    const verdicts = parseCommentAiFilterResponse(content, comments, {
      enabledDimensions: config.dimensions,
      hasCustomPrompt: Boolean(config.customPrompt),
    })
    if (!verdicts) {
      const preview = content.replace(/\s+/gu, ' ').trim().slice(0, 120)
      return {
        ok: false,
        error: preview
          ? `Unexpected model output format: ${preview}`
          : 'Model returned an empty response.',
      }
    }

    return {
      ok: true,
      results: verdicts,
      model,
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError')
      return { ok: false, error: `Request timed out (${REQUEST_TIMEOUT_MS / 1000}s).` }

    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, error: message || 'Network request failed.' }
  } finally {
    clearTimeout(timer)
  }
}

function getBackgroundConfigSignature(config: StoredCommentAiFilterConfig): string {
  const dims = [...config.dimensions].sort().join(',')
  const aiReplies = config.aiIncludeReplies ? 'AR1' : 'AR0'
  const staticReplies = config.staticIncludeReplies ? 'SR1' : 'SR0'
  const presets = [...config.staticPresets].sort().join(',')
  return `${config.enabled ? '1' : '0'}|${dims}|${aiReplies}|${staticReplies}|${presets}|${config.staticRules}|${config.customPrompt}`
}

function hasAvailableFallbackModel(fallbackModels: readonly string[]): boolean {
  const now = Date.now()
  return fallbackModels.some((model) => now >= (fallbackModelCooldownUntil.get(model) ?? 0))
}

async function callCommentAiFilterApi(
  comments: CommentAiFilterInputItem[],
  config: StoredCommentAiFilterConfig,
  contextTitle: string | undefined,
  readLatestConfig: () => Promise<StoredCommentAiFilterConfig>,
  modelAttempt: CommentAiFilterModelAttempt = 'auto',
): Promise<CommentAiFilterClassifyResponse> {
  if (!comments.length) return { ok: true, results: [], model: '' }

  if (config.dimensions.length === 0 && !config.customPrompt) {
    return {
      ok: true,
      results: comments.map((c) => ({ id: c.id, lowQuality: false })),
      model: '',
    }
  }

  const endpoint = resolveEndpoint()
  if ('error' in endpoint) return { ok: false, error: endpoint.error }

  const initialSignature = getBackgroundConfigSignature(config)
  const checkStillActive = async (): Promise<CommentAiFilterClassifyResponse | null> => {
    const latest = await readLatestConfig()
    if (!latest.enabled) {
      return {
        ok: false,
        disabled: true,
        error: 'AI comment filter is disabled.',
      }
    }
    if (getBackgroundConfigSignature(latest) !== initialSignature) {
      return {
        ok: false,
        disabled: true,
        error: 'AI comment filter configuration changed.',
      }
    }
    return null
  }

  await ensureIndexTranslateHeaderRule()

  const messages = buildCommentAiFilterMessages(comments, {
    dimensions: config.dimensions,
    customPrompt: config.customPrompt,
    contextTitle,
  })

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (endpoint.apiKey) headers.Authorization = `Bearer ${endpoint.apiKey}`

  let lastError = 'No fallback model currently available.'

  if (modelAttempt !== 'fallback') {
    const abortedBeforePrimary = await checkStillActive()
    if (abortedBeforePrimary) return abortedBeforePrimary

    const primaryResult = await callSingleModel(
      endpoint.url,
      endpoint.primaryModel,
      headers,
      messages,
      comments,
      config,
    )

    // 主模型返回后立即重查最新开关与全量过滤配置：中途关闭或改规则/预设/范围时丢弃迟到结果，严禁继续回退。
    const abortedAfterPrimary = await checkStillActive()
    if (abortedAfterPrimary) return abortedAfterPrimary

    if (primaryResult.ok || primaryResult.fatal) {
      return primaryResult.ok
        ? primaryResult
        : { ok: false, error: primaryResult.error, fatal: primaryResult.fatal }
    }

    if (modelAttempt === 'primary') {
      return {
        ok: false,
        error: primaryResult.error,
        fallbackAvailable: hasAvailableFallbackModel(endpoint.fallbackModels),
      }
    }

    lastError = primaryResult.error
  }

  let isFatal = false
  const now = Date.now()
  for (const fallbackModel of endpoint.fallbackModels) {
    if (now < (fallbackModelCooldownUntil.get(fallbackModel) ?? 0)) continue

    const abortedBeforeFallback = await checkStillActive()
    if (abortedBeforeFallback) return abortedBeforeFallback

    const fallbackResult = await callSingleModel(
      endpoint.url,
      fallbackModel,
      headers,
      messages,
      comments,
      config,
    )

    const abortedAfterFallback = await checkStillActive()
    if (abortedAfterFallback) return abortedAfterFallback

    if (fallbackResult.ok) {
      fallbackModelCooldownUntil.delete(fallbackModel)
      return fallbackResult
    }

    fallbackModelCooldownUntil.set(
      fallbackModel,
      Date.now() +
        (fallbackResult.modelUnsupported
          ? FALLBACK_UNAVAILABLE_COOLDOWN_MS
          : FALLBACK_TRANSIENT_COOLDOWN_MS),
    )
    lastError = fallbackResult.error
    if (fallbackResult.fatal) {
      isFatal = true
      break
    }
  }

  return {
    ok: false,
    error: lastError,
    fatal: isFatal,
  }
}

async function handleClassifyRequest(
  request: CommentAiFilterClassifyRequest,
): Promise<CommentAiFilterClassifyResponse> {
  if (!request || !Array.isArray(request.comments))
    return { ok: false, error: 'Invalid comment batch payload.' }

  const config = await readCommentAiFilterConfig()
  if (!config.enabled) {
    return {
      ok: false,
      disabled: true,
      error: 'AI comment filter is disabled.',
    }
  }

  const compiledStaticFilter = compileCommentStaticFilter(config.staticPresets, config.staticRules)
  const orderedIds: string[] = []
  const localVerdicts = new Map<string, CommentAiFilterVerdict>()
  const modelItems: CommentAiFilterInputItem[] = []

  for (const item of request.comments.slice(0, MAX_COMMENTS_PER_CALL)) {
    if (!item || typeof item.id !== 'string' || !item.id.trim() || typeof item.text !== 'string')
      continue
    const id = item.id.trim()
    const text = item.text.trim()
    if (!text) continue

    orderedIds.push(id)
    if (isExemptCommentAuthor(item)) {
      localVerdicts.set(id, { id, lowQuality: false })
      continue
    }

    const staticCoversComment = !item.isReply || config.staticIncludeReplies
    if (staticCoversComment && compiledStaticFilter.hasAnyRule) {
      const staticMatch = matchStaticCommentFilter({ ...item, id, text }, compiledStaticFilter)
      if (staticMatch) {
        localVerdicts.set(id, staticMatch)
        continue
      }
    }

    if (item.isReply && !config.aiIncludeReplies) {
      localVerdicts.set(id, { id, lowQuality: false })
      continue
    }

    // 仅传递审核所需的非敏感评论字段，绝不传递用户 ID / isSelf / Cookie。
    modelItems.push({
      id,
      author: typeof item.author === 'string' ? item.author : undefined,
      text,
      isReply: Boolean(item.isReply),
      isTop: item.isTop === true,
      upLiked: item.upLiked === true,
      likeCount: typeof item.likeCount === 'number' ? item.likeCount : undefined,
      hasPictures: item.hasPictures === true,
    })
  }

  if (!orderedIds.length) return { ok: true, results: [], model: '' }
  if (!modelItems.length) {
    return {
      ok: true,
      results: orderedIds.map((id) => localVerdicts.get(id) ?? { id, lowQuality: false }),
      model: '',
    }
  }

  const modelAttempt: CommentAiFilterModelAttempt =
    request.modelAttempt === 'primary' || request.modelAttempt === 'fallback'
      ? request.modelAttempt
      : 'auto'

  const response = await callCommentAiFilterApi(
    modelItems,
    config,
    request.context?.title,
    () => readCommentAiFilterConfig(),
    modelAttempt,
  )
  if (!response.ok) return response

  const modelVerdictById = new Map(response.results.map((verdict) => [verdict.id, verdict]))
  return {
    ok: true,
    model: response.model,
    results: orderedIds.map(
      (id) => localVerdicts.get(id) ?? modelVerdictById.get(id) ?? { id, lowQuality: false },
    ),
  }
}

async function handleTestRequest(
  request?: CommentAiFilterTestRequest,
): Promise<CommentAiFilterTestResponse> {
  const startedAt = Date.now()
  const readTestConfig = async (): Promise<StoredCommentAiFilterConfig> => {
    const raw = await readCommentAiFilterConfig(request?.config)
    return raw.dimensions.length === 0 && !raw.customPrompt
      ? { ...raw, dimensions: [...COMMENT_AI_FILTER_DEFAULT_DIMENSIONS] }
      : raw
  }

  const config = await readTestConfig()
  if (!config.enabled) {
    return {
      ok: false,
      error: 'Static and AI comment filters must be enabled before testing.',
      latencyMs: Date.now() - startedAt,
    }
  }

  const sampleComments: CommentAiFilterInputItem[] = [
    {
      id: 'sample-normal',
      text: '剪辑节奏很舒服，细节讲解得很清楚，学到了不少东西！',
    },
    {
      id: 'sample-spam',
      text: '加V免费领全套资源，点我主页简介限时福利先到先得！',
    },
  ]

  // 单次批量请求验证完整批量 JSON 协议，避免测试连接产生双倍调用。
  const response = await callCommentAiFilterApi(
    sampleComments,
    config,
    'AI 评论过滤连通性测试',
    readTestConfig,
  )
  const latencyMs = Date.now() - startedAt
  if (!response.ok) {
    return {
      ok: false,
      error: response.error,
      latencyMs,
    }
  }

  const flagged = response.results.filter((item) => item.lowQuality)
  return {
    ok: true,
    latencyMs,
    model: response.model,
    flaggedCount: flagged.length,
    sampleReason: flagged[0]?.reason || flagged[0]?.category,
  }
}

export function setupCommentAiFilter() {
  void ensureIndexTranslateHeaderRule()
  onMessage<CommentAiFilterClassifyRequest, CommentAiFilterClassifyResponse>(
    COMMENT_AI_FILTER_CLASSIFY_MESSAGE,
    (request) => handleClassifyRequest(request),
  )
  onMessage<CommentAiFilterTestRequest | undefined, CommentAiFilterTestResponse>(
    COMMENT_AI_FILTER_TEST_MESSAGE,
    (request) => handleTestRequest(request),
  )
}
