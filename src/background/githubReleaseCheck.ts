import type Browser from 'webextension-polyfill'
import browser from 'webextension-polyfill'

import { isContentScriptTargetUrl } from '~/constants/contentScript'
import { waitWithSignal } from '~/utils/abort'
import type { GitHubReleaseCheckResult } from '~/utils/githubReleaseCheck'
import { GET_LATEST_GITHUB_RELEASE_MESSAGE, isValidReleaseTag } from '~/utils/githubReleaseCheck'
import { onMessage } from '~/utils/messaging'

interface GitHubReleaseCacheRecord {
  latestTag?: string
  checkedAt?: number
  cooldownUntil?: number
  cooldownSetAt?: number
}

interface GitHubReleaseCheckerDeps {
  storage?: Pick<Browser.Storage.StorageArea, 'get' | 'set'>
  fetch?: typeof fetch
  now?: () => number
  runtime?: Pick<Browser.Runtime.Static, 'id' | 'getURL'>
  requestTimeoutMs?: number
}

const GITHUB_RELEASE_CACHE_STORAGE_KEY = 'githubReleaseCheck:v1'
const GITHUB_LATEST_RELEASE_API_URL = 'https://api.github.com/repos/keleus/BewlyCat/releases/latest'
const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const REQUEST_TIMEOUT_MS = 15_000
const DEFAULT_ERROR_COOLDOWN_MS = 10 * 60 * 1000
const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 60 * 60 * 1000
const MIN_COOLDOWN_MS = 60 * 1000
const MAX_COOLDOWN_MS = CACHE_TTL_MS
const CLOCK_SKEW_TOLERANCE_MS = 60 * 1000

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

function sanitizeCacheRecord(raw: unknown): GitHubReleaseCacheRecord {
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

function isAuthorizedSender(
  sender: Browser.Runtime.MessageSender | undefined,
  runtime: Pick<Browser.Runtime.Static, 'id' | 'getURL'>,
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
    return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null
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

function computeFailureCooldownMs(
  response: Pick<Response, 'status' | 'headers'> | undefined,
  nowMs: number,
): number {
  if (!response || response.status < 400) return DEFAULT_ERROR_COOLDOWN_MS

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
    return clamp(Math.max(...headerDelayCandidates), MIN_COOLDOWN_MS, MAX_COOLDOWN_MS)
  }

  return isRateLimitStatus ? DEFAULT_RATE_LIMIT_COOLDOWN_MS : DEFAULT_ERROR_COOLDOWN_MS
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

function hasTrustedSuccess(
  record: GitHubReleaseCacheRecord,
  currentMs: number,
): record is GitHubReleaseCacheRecord & { latestTag: string; checkedAt: number } {
  return (
    record.latestTag !== undefined &&
    record.checkedAt !== undefined &&
    record.checkedAt <= currentMs
  )
}

function isCooldownActive(record: GitHubReleaseCacheRecord, currentMs: number): boolean {
  if (record.cooldownUntil === undefined) return false
  const remaining = record.cooldownUntil - currentMs
  if (remaining <= 0 || remaining > MAX_COOLDOWN_MS) return false
  if (record.cooldownSetAt !== undefined) {
    if (record.cooldownSetAt > currentMs + CLOCK_SKEW_TOLERANCE_MS) return false
    if (record.cooldownUntil < record.cooldownSetAt) return false
  }
  return true
}

export function createGitHubReleaseChecker(deps: GitHubReleaseCheckerDeps = {}) {
  const storage = deps.storage ?? browser.storage.local
  const fetchImpl = deps.fetch ?? ((input, init) => fetch(input, init))
  const now = deps.now ?? (() => Date.now())
  const runtime = deps.runtime ?? browser.runtime
  const requestTimeoutMs = deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS

  let inFlightCheck: Promise<GitHubReleaseCheckResult> | null = null
  // 当 browser.storage.local 暂时不可读或不可写时保留内存兜底，避免后台存活期内发生重试风暴。
  let lastKnownRecord: GitHubReleaseCacheRecord | null = null
  let storageWriteDirty = false

  async function readCacheRecord(): Promise<GitHubReleaseCacheRecord> {
    try {
      const stored = await storage.get(GITHUB_RELEASE_CACHE_STORAGE_KEY)
      if (storageWriteDirty && lastKnownRecord) return lastKnownRecord
      return sanitizeCacheRecord(stored?.[GITHUB_RELEASE_CACHE_STORAGE_KEY])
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
    const trustedExisting = hasTrustedSuccess(existing, startNow) ? existing : null

    if (trustedExisting && startNow - trustedExisting.checkedAt < CACHE_TTL_MS) {
      return { latestTag: trustedExisting.latestTag }
    }
    if (isCooldownActive(existing, startNow)) {
      return { latestTag: trustedExisting?.latestTag ?? null }
    }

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

      await writeCacheRecord({
        latestTag,
        checkedAt: now(),
      })
      return { latestTag }
    } catch {
      const finishNow = now()
      const cooldownMs = computeFailureCooldownMs(httpResponse, finishNow)
      const nextRecord: GitHubReleaseCacheRecord = {
        ...(trustedExisting
          ? { latestTag: trustedExisting.latestTag, checkedAt: trustedExisting.checkedAt }
          : {}),
        cooldownUntil: finishNow + cooldownMs,
        cooldownSetAt: finishNow,
      }
      await writeCacheRecord(nextRecord)
      return { latestTag: trustedExisting?.latestTag ?? null }
    }
  }

  return function handleMessage(
    _data?: unknown,
    sender?: Browser.Runtime.MessageSender,
  ): Promise<GitHubReleaseCheckResult> {
    if (!isAuthorizedSender(sender, runtime)) {
      return Promise.reject(new Error('Unauthorized GitHub release check request'))
    }
    if (!inFlightCheck) {
      inFlightCheck = runCheck().finally(() => {
        inFlightCheck = null
      })
    }
    return inFlightCheck
  }
}

export function setupGitHubReleaseCheck(): void {
  const handleMessage = createGitHubReleaseChecker()
  onMessage<unknown, GitHubReleaseCheckResult>(GET_LATEST_GITHUB_RELEASE_MESSAGE, handleMessage)
}
