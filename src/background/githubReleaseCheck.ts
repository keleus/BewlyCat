import type Browser from 'webextension-polyfill'
import browser from 'webextension-polyfill'

import { isContentScriptTargetUrl } from '~/constants/contentScript'
import { waitWithSignal } from '~/utils/abort'
import type { GitHubReleaseCheckResult } from '~/utils/githubReleaseCheck'
import {
  GET_LATEST_GITHUB_RELEASE_MESSAGE,
  GITHUB_LATEST_RELEASE_API_URL,
  GITHUB_RELEASE_CACHE_STORAGE_KEY,
  GITHUB_RELEASE_CACHE_TTL_MS,
  isValidReleaseTag,
} from '~/utils/githubReleaseCheck'
import { onMessage } from '~/utils/messaging'

export interface GitHubReleaseCacheRecord {
  latestTag?: string
  checkedAt?: number
  cooldownUntil?: number
  cooldownSetAt?: number
}

export interface GitHubReleaseCheckerDeps {
  storage?: Pick<Browser.Storage.StorageArea, 'get' | 'set'>
  fetch?: typeof fetch
  now?: () => number
  runtime?: Pick<Browser.Runtime.Static, 'id' | 'getURL'>
  cacheTtlMs?: number
  requestTimeoutMs?: number
  defaultErrorCooldownMs?: number
  defaultRateLimitCooldownMs?: number
  minCooldownMs?: number
  maxCooldownMs?: number
  clockSkewToleranceMs?: number
}

export const GITHUB_RELEASE_REQUEST_TIMEOUT_MS = 15_000
export const GITHUB_RELEASE_DEFAULT_ERROR_COOLDOWN_MS = 10 * 60 * 1000
export const GITHUB_RELEASE_DEFAULT_RATE_LIMIT_COOLDOWN_MS = 60 * 60 * 1000
export const GITHUB_RELEASE_MIN_COOLDOWN_MS = 60 * 1000
export const GITHUB_RELEASE_MAX_COOLDOWN_MS = GITHUB_RELEASE_CACHE_TTL_MS
export const GITHUB_RELEASE_CLOCK_SKEW_TOLERANCE_MS = 60 * 1000

const DECIMAL_SECONDS_PATTERN = /^\d+(?:\.\d+)?$/
const INTEGER_SECONDS_PATTERN = /^\d+$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isValidTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export function sanitizeGitHubReleaseCacheRecord(raw: unknown): GitHubReleaseCacheRecord {
  if (!isRecord(raw)) return {}

  const record: GitHubReleaseCacheRecord = {}
  if (isValidReleaseTag(raw.latestTag) && isValidTimestamp(raw.checkedAt)) {
    record.latestTag = raw.latestTag
    record.checkedAt = raw.checkedAt
  }

  if (isValidTimestamp(raw.cooldownUntil)) {
    record.cooldownUntil = raw.cooldownUntil
    if (isValidTimestamp(raw.cooldownSetAt)) record.cooldownSetAt = raw.cooldownSetAt
  }

  return record
}

export function isAuthorizedGitHubReleaseSender(
  sender: Browser.Runtime.MessageSender | undefined,
  runtime: Pick<Browser.Runtime.Static, 'id' | 'getURL'> = browser.runtime,
): boolean {
  if (
    !sender ||
    typeof runtime.id !== 'string' ||
    runtime.id.length === 0 ||
    sender.id !== runtime.id
  ) {
    return false
  }
  if (typeof sender.url !== 'string' || !sender.url) return false
  if (sender.frameId !== undefined && sender.frameId !== 0) return false

  let senderUrl: URL
  let extensionUrl: URL
  try {
    senderUrl = new URL(sender.url)
    extensionUrl = new URL(runtime.getURL(''))
  } catch {
    return false
  }

  if (
    extensionUrl.host.length > 0 &&
    senderUrl.protocol === extensionUrl.protocol &&
    senderUrl.host === extensionUrl.host
  ) {
    return true
  }

  return (
    sender.tab?.id !== undefined && sender.frameId === 0 && isContentScriptTargetUrl(sender.url)
  )
}

function parseRetryAfterMs(headerValue: string | null, nowMs: number): number | null {
  if (!headerValue) return null
  const trimmed = headerValue.trim()
  if (!trimmed) return null

  if (DECIMAL_SECONDS_PATTERN.test(trimmed)) {
    const seconds = Number(trimmed)
    if (!Number.isFinite(seconds) || seconds <= 0) return null
    return seconds * 1000
  }

  const targetMs = Date.parse(trimmed)
  if (!Number.isFinite(targetMs)) return null
  const delayMs = targetMs - nowMs
  return delayMs > 0 ? delayMs : null
}

function parseRateLimitResetMs(
  resetHeader: string | null,
  remainingHeader: string | null,
  nowMs: number,
): number | null {
  if (!resetHeader) return null
  const remainingTrimmed = remainingHeader?.trim()
  if (
    remainingTrimmed !== undefined &&
    remainingTrimmed !== '' &&
    INTEGER_SECONDS_PATTERN.test(remainingTrimmed) &&
    Number(remainingTrimmed) > 0
  ) {
    return null
  }

  const trimmed = resetHeader.trim()
  if (!INTEGER_SECONDS_PATTERN.test(trimmed)) return null
  const resetAtMs = Number(trimmed) * 1000
  if (!Number.isFinite(resetAtMs)) return null
  const delayMs = resetAtMs - nowMs
  return delayMs > 0 ? delayMs : null
}

export function computeFailureCooldownMs(
  response: Pick<Response, 'status' | 'headers'> | undefined,
  nowMs: number,
  options: {
    defaultErrorCooldownMs?: number
    defaultRateLimitCooldownMs?: number
    minCooldownMs?: number
    maxCooldownMs?: number
  } = {},
): number {
  const defaultErrorCooldownMs =
    options.defaultErrorCooldownMs ?? GITHUB_RELEASE_DEFAULT_ERROR_COOLDOWN_MS
  const defaultRateLimitCooldownMs =
    options.defaultRateLimitCooldownMs ?? GITHUB_RELEASE_DEFAULT_RATE_LIMIT_COOLDOWN_MS
  const minCooldownMs = options.minCooldownMs ?? GITHUB_RELEASE_MIN_COOLDOWN_MS
  const maxCooldownMs = options.maxCooldownMs ?? GITHUB_RELEASE_MAX_COOLDOWN_MS

  if (!response || response.status < 400)
    return clamp(defaultErrorCooldownMs, minCooldownMs, maxCooldownMs)

  const isRateLimitStatus = response.status === 403 || response.status === 429
  const retryAfterMs = parseRetryAfterMs(response.headers?.get('retry-after') ?? null, nowMs)
  const rateLimitResetMs = isRateLimitStatus
    ? parseRateLimitResetMs(
        response.headers?.get('x-ratelimit-reset') ?? null,
        response.headers?.get('x-ratelimit-remaining') ?? null,
        nowMs,
      )
    : null

  const headerDelayCandidates = [retryAfterMs, rateLimitResetMs].filter(
    (value): value is number => value !== null && Number.isFinite(value) && value > 0,
  )
  if (headerDelayCandidates.length > 0) {
    return clamp(Math.max(...headerDelayCandidates), minCooldownMs, maxCooldownMs)
  }

  const fallback = isRateLimitStatus ? defaultRateLimitCooldownMs : defaultErrorCooldownMs
  return clamp(fallback, minCooldownMs, maxCooldownMs)
}

function parseReleaseTagFromPayload(payload: unknown): string | null {
  if (!isRecord(payload)) return null
  if (payload.draft === true || payload.prerelease === true) return null
  return isValidReleaseTag(payload.tag_name) ? payload.tag_name : null
}

async function fetchWithTimeout<T>(
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort(new DOMException('GitHub release check timed out', 'TimeoutError'))
  }, timeoutMs)

  try {
    controller.signal.throwIfAborted()
    return await waitWithSignal(
      Promise.resolve().then(() => {
        controller.signal.throwIfAborted()
        return run(controller.signal)
      }),
      controller.signal,
    )
  } finally {
    clearTimeout(timer)
  }
}

export function createGitHubReleaseChecker(deps: GitHubReleaseCheckerDeps = {}) {
  const storage = deps.storage ?? browser.storage.local
  const fetchImpl = deps.fetch ?? ((input, init) => fetch(input, init))
  const now = deps.now ?? (() => Date.now())
  const runtime = deps.runtime ?? browser.runtime
  const cacheTtlMs = deps.cacheTtlMs ?? GITHUB_RELEASE_CACHE_TTL_MS
  const requestTimeoutMs = deps.requestTimeoutMs ?? GITHUB_RELEASE_REQUEST_TIMEOUT_MS
  const defaultErrorCooldownMs =
    deps.defaultErrorCooldownMs ?? GITHUB_RELEASE_DEFAULT_ERROR_COOLDOWN_MS
  const defaultRateLimitCooldownMs =
    deps.defaultRateLimitCooldownMs ?? GITHUB_RELEASE_DEFAULT_RATE_LIMIT_COOLDOWN_MS
  const minCooldownMs = deps.minCooldownMs ?? GITHUB_RELEASE_MIN_COOLDOWN_MS
  const maxCooldownMs = deps.maxCooldownMs ?? GITHUB_RELEASE_MAX_COOLDOWN_MS
  const clockSkewToleranceMs = deps.clockSkewToleranceMs ?? GITHUB_RELEASE_CLOCK_SKEW_TOLERANCE_MS

  let inFlightCheck: Promise<GitHubReleaseCheckResult> | null = null
  // 当 browser.storage.local 暂时不可读或不可写时保留内存兜底，避免后台存活期内发生重试风暴。
  let lastKnownRecord: GitHubReleaseCacheRecord | null = null
  let storageWriteDirty = false

  function isCacheFresh(record: GitHubReleaseCacheRecord, currentMs: number): boolean {
    if (record.latestTag === undefined || record.checkedAt === undefined) return false
    const age = currentMs - record.checkedAt
    return age >= 0 && age < cacheTtlMs
  }

  function isCooldownActive(record: GitHubReleaseCacheRecord, currentMs: number): boolean {
    if (record.cooldownUntil === undefined) return false
    const remaining = record.cooldownUntil - currentMs
    if (remaining <= 0 || remaining > maxCooldownMs) return false
    if (record.cooldownSetAt !== undefined) {
      if (record.cooldownSetAt > currentMs + clockSkewToleranceMs) return false
      if (record.cooldownUntil < record.cooldownSetAt) return false
    }
    return true
  }

  async function readCacheRecord(): Promise<GitHubReleaseCacheRecord> {
    try {
      const stored = await storage.get(GITHUB_RELEASE_CACHE_STORAGE_KEY)
      if (storageWriteDirty && lastKnownRecord) return lastKnownRecord
      return sanitizeGitHubReleaseCacheRecord(stored?.[GITHUB_RELEASE_CACHE_STORAGE_KEY])
    } catch {
      return lastKnownRecord ?? {}
    }
  }

  async function writeCacheRecord(record: GitHubReleaseCacheRecord): Promise<void> {
    lastKnownRecord = record
    try {
      await storage.set({ [GITHUB_RELEASE_CACHE_STORAGE_KEY]: record })
      storageWriteDirty = false
    } catch {
      storageWriteDirty = true
    }
  }

  async function runCheck(): Promise<GitHubReleaseCheckResult> {
    const existing = await readCacheRecord()
    const startNow = now()

    if (isCacheFresh(existing, startNow)) return { latestTag: existing.latestTag! }
    if (isCooldownActive(existing, startNow)) return { latestTag: existing.latestTag ?? null }

    let httpResponse: Pick<Response, 'status' | 'headers'> | undefined
    try {
      const latestTag = await fetchWithTimeout(requestTimeoutMs, async (signal) => {
        const response = await fetchImpl(GITHUB_LATEST_RELEASE_API_URL, {
          method: 'GET',
          credentials: 'omit',
          signal,
        })
        httpResponse = response
        if (!response.ok) throw new Error(`GitHub release API returned HTTP ${response.status}`)

        const payload = await response.json()
        const tag = parseReleaseTagFromPayload(payload)
        if (!tag) throw new Error('Invalid GitHub release payload')
        return tag
      })

      const finishNow = now()
      await writeCacheRecord({
        latestTag,
        checkedAt: finishNow,
      })
      return { latestTag }
    } catch {
      const finishNow = now()
      const cooldownMs = computeFailureCooldownMs(httpResponse, finishNow, {
        defaultErrorCooldownMs,
        defaultRateLimitCooldownMs,
        minCooldownMs,
        maxCooldownMs,
      })
      const nextRecord: GitHubReleaseCacheRecord = {
        ...(existing.latestTag !== undefined && existing.checkedAt !== undefined
          ? { latestTag: existing.latestTag, checkedAt: existing.checkedAt }
          : {}),
        cooldownUntil: finishNow + cooldownMs,
        cooldownSetAt: finishNow,
      }
      await writeCacheRecord(nextRecord)
      return { latestTag: existing.latestTag ?? null }
    }
  }

  function getLatestRelease(): Promise<GitHubReleaseCheckResult> {
    if (!inFlightCheck) {
      inFlightCheck = runCheck().finally(() => {
        inFlightCheck = null
      })
    }
    return inFlightCheck
  }

  function handleMessage(
    _data?: unknown,
    sender?: Browser.Runtime.MessageSender,
  ): Promise<GitHubReleaseCheckResult> {
    if (!isAuthorizedGitHubReleaseSender(sender, runtime)) {
      return Promise.reject(new Error('Unauthorized GitHub release check request'))
    }
    return getLatestRelease()
  }

  return {
    getLatestRelease,
    handleMessage,
  }
}

export function setupGitHubReleaseCheck(): void {
  const checker = createGitHubReleaseChecker()
  onMessage<unknown, GitHubReleaseCheckResult>(GET_LATEST_GITHUB_RELEASE_MESSAGE, (data, sender) =>
    checker.handleMessage(data, sender),
  )
}
