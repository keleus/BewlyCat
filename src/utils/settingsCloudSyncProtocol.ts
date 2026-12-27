export const SETTINGS_CLOUD_SYNC_ENABLED_KEY = 'settingsCloudSyncEnabled:v1'
export const SETTINGS_CLOUD_SYNC_NAMESPACE_PREFIX = 'bewlycat:settings:'
export const SETTINGS_CLOUD_SYNC_KEY_PREFIX = 'bewlycat:settings:v1:'
export const SETTINGS_CLOUD_SYNC_V2_KEY_PREFIX = 'bewlycat:settings:v2:'
export const SETTINGS_CLOUD_SYNC_V2_BUCKET_PREFIX = 'bewlycat:settings:v2:b:'
export const SETTINGS_CLOUD_SYNC_V2_OVERFLOW_PREFIX = 'bewlycat:settings:v2:f:'
/**
 * Sentinel written under the legacy `v1:` prefix once `v2` buckets are in use.
 * Older extension versions only scan `bewlycat:settings:v1:*`; seeing a valid
 * field key with `schemaVersion: 2` makes them classify the cloud as
 * `incompatible` and preserve it instead of treating the cloud as empty or
 * re-uploading legacy `v1` items.
 */
export const SETTINGS_CLOUD_SYNC_V2_SENTINEL_FIELD = '__schema_v2__'
export const SETTINGS_CLOUD_SYNC_V2_SENTINEL_KEY = `${SETTINGS_CLOUD_SYNC_KEY_PREFIX}${SETTINGS_CLOUD_SYNC_V2_SENTINEL_FIELD}`
export const SETTINGS_CLOUD_SYNC_V1_SCHEMA_VERSION = 1
export const SETTINGS_CLOUD_SYNC_SCHEMA_VERSION = 2
export const SETTINGS_CLOUD_SYNC_V2_SENTINEL_VALUE = {
  schemaVersion: SETTINGS_CLOUD_SYNC_SCHEMA_VERSION,
} as const
export const SETTINGS_CLOUD_SYNC_BUCKET_COUNT = 8
export const SETTINGS_CLOUD_SYNC_STATUS_MESSAGE = 'getSettingsCloudSyncStatus'
export const SETTINGS_CLOUD_SYNC_ENABLE_MESSAGE = 'enableSettingsCloudSync'

export interface SettingsCloudSyncStatus {
  /**
   * `empty`: no settings keys in the sync area; `compatible`: at least one
   * entry readable by this version; `incompatible`: at least one preserved
   * entry uses an unknown format (for example, a newer schema version).
   */
  state: 'empty' | 'compatible' | 'incompatible'
}

export type SettingsCloudSyncEnableResponse =
  | { ok: true }
  | { ok: false; reason: 'incompatible' | 'initialization-failed' | 'in-progress' }

// Leave headroom below the browser storage.sync quotas:
// Chrome QUOTA_BYTES_PER_ITEM = 8,192, QUOTA_BYTES = 102,400, MAX_ITEMS = 512.
export const SETTINGS_CLOUD_SYNC_ITEM_BYTES_LIMIT = 7_500
export const SETTINGS_CLOUD_SYNC_TOTAL_BYTES_LIMIT = 90_000
export const SETTINGS_CLOUD_SYNC_ITEM_COUNT_LIMIT = 480
// Fields whose encoded bucket entry exceeds this threshold automatically spill
// into dedicated `v2:f:<field>` keys so large user lists never crowd or block
// normal settings buckets.
export const SETTINGS_CLOUD_SYNC_OVERFLOW_THRESHOLD_BYTES = 1_536

export interface SettingsCloudSyncVersion {
  counter: number
  deviceId: string
}

/**
 * Bootstrap direction chosen when enabling sync:
 * - `pull`: the cloud snapshot overwrites local settings.
 * - `push`: local settings overwrite the cloud snapshot.
 * - `auto`: per-field last-writer-wins with dirty-field protection.
 */
export type SettingsCloudSyncMode = 'pull' | 'push' | 'auto'

export interface SettingsCloudSyncEntry {
  deleted: boolean
  schemaVersion: typeof SETTINGS_CLOUD_SYNC_V1_SCHEMA_VERSION
  value?: unknown
  version: SettingsCloudSyncVersion
}

/**
 * Compact per-field tuple inside a `v2` bucket:
 * - length 2 `[counter, deviceIndex]`: deletion tombstone
 * - length 3 `[counter, deviceIndex, value]`: live setting value (including `null`)
 */
export type SettingsCloudSyncPackedEntryV2 =
  | [counter: number, deviceIndex: number]
  | [counter: number, deviceIndex: number, value: unknown]

export interface SettingsCloudSyncBucketV2 {
  v: typeof SETTINGS_CLOUD_SYNC_SCHEMA_VERSION
  d: string[]
  e: Record<string, SettingsCloudSyncPackedEntryV2>
}

export interface SettingsCloudSyncPackedBucketResult {
  bucketEntries: Record<string, SettingsCloudSyncEntry>
  bucketValue: SettingsCloudSyncBucketV2 | null
  overflowEntries: Record<string, SettingsCloudSyncEntry>
}

const BLOCKED_FIELDS = new Set(['__proto__', 'constructor', 'prototype'])
const RESERVED_PROTOCOL_FIELDS = new Set([SETTINGS_CLOUD_SYNC_V2_SENTINEL_FIELD])
const textEncoder = new TextEncoder()

// Wallpaper data and its rendering configuration stay device-local. Uploaded
// files and caches already use separate local-only storage keys.
export const LOCAL_ONLY_WALLPAPER_FIELDS = new Set([
  'individuallySetDarkModeWallpaper',
  'wallpaperMode',
  'wallpaper',
  'darkModeWallpaperMode',
  'darkModeWallpaper',
  'enableWallpaperMasking',
  'wallpaperMaskOpacity',
  'wallpaperBlurIntensity',
  'wallpaperCacheTime',
  'individuallySetSearchPageWallpaper',
  'searchPageIndividuallySetDarkModeWallpaper',
  'searchPageWallpaperMode',
  'searchPageWallpaper',
  'searchPageDarkModeWallpaperMode',
  'searchPageDarkModeWallpaper',
  'searchPageEnableWallpaperMasking',
  'searchPageWallpaperMaskOpacity',
  'searchPageWallpaperBlurIntensity',
  'searchPageWallpaperCacheTime',
  'searchPageModeWallpaperFixed',
  // Legacy fields are denied as a final guard if an old settings object has
  // not completed its local-only migration yet.
  'locallyUploadedWallpaper',
  'locallyUploadedDarkWallpaper',
  'customizeCSS',
  'customizeCSSContent',
])

// These values describe transient playback state on one device. Syncing them
// would consume the write quota and cause devices to continually fight.
const LOCAL_ONLY_RUNTIME_FIELDS = new Set([
  'lastDanmakuState',
  'lastCaptionState',
  'savedPlaybackRate',
  'savedVideoAspectRatio',
  'savedVideoQuality',
  'lastAcknowledgedVersion',
  // 每台设备各自根据本机旧设置迁移。
  'pluginModulesMigrated',
  // Removed volume-normalization field; keep it local while legacy storage is cleaned up.
  'targetVolume',
])

function hasOwn(record: Record<string, unknown>, key: string) {
  return Object.prototype.hasOwnProperty.call(record, key)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function isValidDeviceId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 100
}

export function isSettingsCloudSyncEnabled(value: unknown) {
  return value === true || value === 'true'
}

export function normalizeSettingsCloudSyncMode(value: unknown): SettingsCloudSyncMode {
  return value === 'pull' || value === 'push' ? value : 'auto'
}

export function isBlockedSettingsCloudSyncField(field: string) {
  return BLOCKED_FIELDS.has(field)
}

/** Fields this version deliberately keeps out of sync; leftovers are safe to drop. */
export function isKnownLocalOnlySettingsCloudSyncField(field: string) {
  return LOCAL_ONLY_WALLPAPER_FIELDS.has(field) || LOCAL_ONLY_RUNTIME_FIELDS.has(field)
}

export function isReservedSettingsCloudSyncField(field: string) {
  return RESERVED_PROTOCOL_FIELDS.has(field)
}

export function isSettingsCloudSyncField(field: string) {
  return (
    field.length > 0 &&
    field.length <= 200 &&
    !BLOCKED_FIELDS.has(field) &&
    !RESERVED_PROTOCOL_FIELDS.has(field) &&
    !LOCAL_ONLY_WALLPAPER_FIELDS.has(field) &&
    !LOCAL_ONLY_RUNTIME_FIELDS.has(field)
  )
}

/** Deterministic FNV-1a 32-bit hash mapping a setting field to bucket `0..N-1`. */
export function getSettingsCloudSyncBucketId(field: string) {
  let hash = 0x811c9dc5
  for (let i = 0; i < field.length; i++) {
    hash ^= field.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0) % SETTINGS_CLOUD_SYNC_BUCKET_COUNT
}

export function createSettingsCloudSyncV2BucketKey(bucketId: number) {
  return `${SETTINGS_CLOUD_SYNC_V2_BUCKET_PREFIX}${bucketId}`
}

export function parseSettingsCloudSyncV2BucketId(key: string): number | null {
  if (!key.startsWith(SETTINGS_CLOUD_SYNC_V2_BUCKET_PREFIX)) return null

  const rawId = key.slice(SETTINGS_CLOUD_SYNC_V2_BUCKET_PREFIX.length)
  if (!/^(?:0|[1-9]\d*)$/.test(rawId)) return null

  const id = Number(rawId)
  return Number.isSafeInteger(id) && id >= 0 ? id : null
}

export function createSettingsCloudSyncV2OverflowKey(field: string) {
  return `${SETTINGS_CLOUD_SYNC_V2_OVERFLOW_PREFIX}${encodeURIComponent(field)}`
}

export function decodeSettingsCloudSyncV2OverflowKeyField(key: string) {
  if (!key.startsWith(SETTINGS_CLOUD_SYNC_V2_OVERFLOW_PREFIX)) return null

  const encodedField = key.slice(SETTINGS_CLOUD_SYNC_V2_OVERFLOW_PREFIX.length)
  try {
    const field = decodeURIComponent(encodedField)
    return createSettingsCloudSyncV2OverflowKey(field) === key ? field : null
  } catch {
    return null
  }
}

export function parseSettingsCloudSyncV2OverflowKey(key: string) {
  const field = decodeSettingsCloudSyncV2OverflowKeyField(key)
  return field != null && isSettingsCloudSyncField(field) ? field : null
}

export function createSettingsCloudSyncKey(field: string) {
  return `${SETTINGS_CLOUD_SYNC_KEY_PREFIX}${encodeURIComponent(field)}`
}

export function decodeSettingsCloudSyncKeyField(key: string) {
  if (!key.startsWith(SETTINGS_CLOUD_SYNC_KEY_PREFIX)) return null

  const encodedField = key.slice(SETTINGS_CLOUD_SYNC_KEY_PREFIX.length)
  try {
    const field = decodeURIComponent(encodedField)
    return createSettingsCloudSyncKey(field) === key ? field : null
  } catch {
    return null
  }
}

export function parseSettingsCloudSyncKey(key: string) {
  const field = decodeSettingsCloudSyncKeyField(key)
  return field != null && isSettingsCloudSyncField(field) ? field : null
}

export function isValidSettingsCloudSyncV2Sentinel(value: unknown) {
  return (
    isPlainObject(value) &&
    value.schemaVersion === SETTINGS_CLOUD_SYNC_SCHEMA_VERSION &&
    Object.keys(value).length === 1
  )
}

/**
 * True when a legacy `v1` value claims schema version 1 but fails validation,
 * i.e. confirmed corruption rather than data written by a newer version.
 */
export function isCorruptCurrentSchemaSettingsCloudSyncEntry(value: unknown) {
  if (!isPlainObject(value)) return false
  return (
    value.schemaVersion === SETTINGS_CLOUD_SYNC_V1_SCHEMA_VERSION &&
    normalizeSettingsCloudSyncEntry(value) == null
  )
}

/**
 * True when a `v2` bucket value claims schema version 2 but fails structural
 * validation, i.e. confirmed corruption rather than a future schema version.
 */
export function isCorruptSettingsCloudSyncV2Bucket(value: unknown) {
  if (!isPlainObject(value)) return false
  return (
    value.v === SETTINGS_CLOUD_SYNC_SCHEMA_VERSION &&
    normalizeSettingsCloudSyncBucketV2(value) == null
  )
}

export function isCorruptSettingsCloudSyncV2OverflowBucket(value: unknown, expectedField: string) {
  if (!isPlainObject(value)) return false
  return (
    value.v === SETTINGS_CLOUD_SYNC_SCHEMA_VERSION &&
    normalizeSettingsCloudSyncOverflowBucketV2(value, expectedField) == null
  )
}

export function compareSettingsCloudSyncVersions(
  left: SettingsCloudSyncVersion | undefined,
  right: SettingsCloudSyncVersion | undefined,
) {
  if (!left) return right ? -1 : 0
  if (!right) return 1
  if (left.counter !== right.counter) return left.counter < right.counter ? -1 : 1
  if (left.deviceId === right.deviceId) return 0
  return left.deviceId < right.deviceId ? -1 : 1
}

export function normalizeSettingsCloudSyncVersion(
  value: unknown,
): SettingsCloudSyncVersion | undefined {
  if (!isPlainObject(value)) return undefined

  const candidate = value as Partial<SettingsCloudSyncVersion>
  if (
    !Number.isSafeInteger(candidate.counter) ||
    candidate.counter! < 1 ||
    !isValidDeviceId(candidate.deviceId)
  ) {
    return undefined
  }

  return {
    counter: candidate.counter!,
    deviceId: candidate.deviceId,
  }
}

export function normalizeSettingsCloudSyncEntry(value: unknown): SettingsCloudSyncEntry | null {
  if (!isPlainObject(value)) return null

  const candidate = value as Partial<SettingsCloudSyncEntry>
  const version = normalizeSettingsCloudSyncVersion(candidate.version)
  if (
    candidate.schemaVersion !== SETTINGS_CLOUD_SYNC_V1_SCHEMA_VERSION ||
    typeof candidate.deleted !== 'boolean' ||
    !version ||
    (!candidate.deleted && !hasOwn(candidate as Record<string, unknown>, 'value'))
  ) {
    return null
  }

  return candidate.deleted
    ? {
        deleted: true,
        schemaVersion: SETTINGS_CLOUD_SYNC_V1_SCHEMA_VERSION,
        version,
      }
    : {
        deleted: false,
        schemaVersion: SETTINGS_CLOUD_SYNC_V1_SCHEMA_VERSION,
        value: candidate.value,
        version,
      }
}

export function createSettingsCloudSyncEntry(
  value: Record<string, unknown>,
  field: string,
  version: SettingsCloudSyncVersion,
): SettingsCloudSyncEntry {
  return hasOwn(value, field)
    ? {
        deleted: false,
        schemaVersion: SETTINGS_CLOUD_SYNC_V1_SCHEMA_VERSION,
        value: value[field],
        version,
      }
    : {
        deleted: true,
        schemaVersion: SETTINGS_CLOUD_SYNC_V1_SCHEMA_VERSION,
        version,
      }
}

/**
 * Parses and validates a `v2` packed bucket into per-field entries.
 * Returns `null` when the container structure or any packed entry is invalid.
 */
export function normalizeSettingsCloudSyncBucketV2(
  value: unknown,
): Record<string, SettingsCloudSyncEntry> | null {
  if (!isPlainObject(value)) return null
  if (value.v !== SETTINGS_CLOUD_SYNC_SCHEMA_VERSION) return null
  if (!Array.isArray(value.d) || !isPlainObject(value.e)) return null

  const devices: string[] = []
  for (const deviceId of value.d) {
    if (!isValidDeviceId(deviceId)) return null
    devices.push(deviceId)
  }

  const entries: Record<string, SettingsCloudSyncEntry> = {}
  for (const [field, rawEntry] of Object.entries(value.e)) {
    if (!Array.isArray(rawEntry) || (rawEntry.length !== 2 && rawEntry.length !== 3)) return null

    const [counter, deviceIndex] = rawEntry
    if (
      !Number.isSafeInteger(counter) ||
      counter < 1 ||
      !Number.isSafeInteger(deviceIndex) ||
      deviceIndex < 0 ||
      deviceIndex >= devices.length
    ) {
      return null
    }

    // Ignore blocked, reserved, or local-only fields inside an otherwise valid
    // bucket so a field moving to local-only in a future release does not brick
    // the rest of the bucket.
    if (!isSettingsCloudSyncField(field)) continue

    const version: SettingsCloudSyncVersion = {
      counter,
      deviceId: devices[deviceIndex],
    }
    entries[field] =
      rawEntry.length === 2
        ? {
            deleted: true,
            schemaVersion: SETTINGS_CLOUD_SYNC_V1_SCHEMA_VERSION,
            version,
          }
        : {
            deleted: false,
            schemaVersion: SETTINGS_CLOUD_SYNC_V1_SCHEMA_VERSION,
            value: rawEntry[2],
            version,
          }
  }

  return entries
}

export function normalizeSettingsCloudSyncOverflowBucketV2(
  value: unknown,
  expectedField: string,
): SettingsCloudSyncEntry | null {
  if (!isSettingsCloudSyncField(expectedField)) return null

  const entries = normalizeSettingsCloudSyncBucketV2(value)
  if (!entries) return null

  const entryFields = Object.keys(entries)
  if (entryFields.length !== 1 || entryFields[0] !== expectedField) return null

  return entries[expectedField]
}

/**
 * Serializes per-field entries into a canonical `v2` packed bucket with a
 * deduplicated device table (sorted by reference frequency descending, then
 * lexicographically) and sorted entry keys.
 */
export function serializeSettingsCloudSyncBucketV2(
  entries: Record<string, SettingsCloudSyncEntry>,
): SettingsCloudSyncBucketV2 {
  const validFieldEntries = Object.entries(entries)
    .filter(([field]) => isSettingsCloudSyncField(field))
    .sort(([left], [right]) => left.localeCompare(right))

  const deviceCounts = new Map<string, number>()
  for (const [, entry] of validFieldEntries) {
    const id = entry.version.deviceId
    deviceCounts.set(id, (deviceCounts.get(id) ?? 0) + 1)
  }

  const devices = [...deviceCounts.entries()]
    .sort(([leftId, leftCount], [rightId, rightCount]) =>
      rightCount !== leftCount ? rightCount - leftCount : leftId.localeCompare(rightId),
    )
    .map(([deviceId]) => deviceId)
  const deviceIndexMap = new Map(devices.map((deviceId, index) => [deviceId, index]))

  const packed: Record<string, SettingsCloudSyncPackedEntryV2> = {}
  for (const [field, entry] of validFieldEntries) {
    const deviceIndex = deviceIndexMap.get(entry.version.deviceId)!
    packed[field] = entry.deleted
      ? [entry.version.counter, deviceIndex]
      : [entry.version.counter, deviceIndex, entry.value]
  }

  return {
    v: SETTINGS_CLOUD_SYNC_SCHEMA_VERSION,
    d: devices,
    e: packed,
  }
}

export function estimateSettingsCloudSyncItemBytes(key: string, value: unknown) {
  const serializedValue = JSON.stringify(value)
  if (serializedValue === undefined) return Number.POSITIVE_INFINITY

  return textEncoder.encode(key).byteLength + textEncoder.encode(serializedValue).byteLength
}

function safeEstimateItemBytes(key: string, value: unknown) {
  try {
    return estimateSettingsCloudSyncItemBytes(key, value)
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

function estimateBucketEntryWeight(field: string, entry: SettingsCloudSyncEntry) {
  const packed: SettingsCloudSyncPackedEntryV2 = entry.deleted
    ? [entry.version.counter, 0]
    : [entry.version.counter, 0, entry.value]
  return safeEstimateItemBytes(`"${field}":`, packed)
}

/**
 * Splits a bucket's candidate fields into the main `v2` bucket and any overflow
 * fields so the packed bucket is strictly `<= maxItemBytes`.
 */
export function packSettingsCloudSyncBucketEntries(
  bucketId: number,
  entries: Record<string, SettingsCloudSyncEntry>,
  options: {
    maxItemBytes?: number
    overflowThresholdBytes?: number
  } = {},
): SettingsCloudSyncPackedBucketResult {
  const maxItemBytes = options.maxItemBytes ?? SETTINGS_CLOUD_SYNC_ITEM_BYTES_LIMIT
  const overflowThresholdBytes =
    options.overflowThresholdBytes ?? SETTINGS_CLOUD_SYNC_OVERFLOW_THRESHOLD_BYTES
  const bucketKey = createSettingsCloudSyncV2BucketKey(bucketId)

  const bucketEntries: Record<string, SettingsCloudSyncEntry> = {}
  const overflowEntries: Record<string, SettingsCloudSyncEntry> = {}
  const entryWeights = new Map<string, number>()

  for (const [field, entry] of Object.entries(entries)) {
    if (!isSettingsCloudSyncField(field)) continue

    const weight = estimateBucketEntryWeight(field, entry)
    entryWeights.set(field, weight)
    if (weight > overflowThresholdBytes) overflowEntries[field] = entry
    else bucketEntries[field] = entry
  }

  let bucketValue =
    Object.keys(bucketEntries).length > 0 ? serializeSettingsCloudSyncBucketV2(bucketEntries) : null

  while (bucketValue && safeEstimateItemBytes(bucketKey, bucketValue) > maxItemBytes) {
    let largestField = ''
    let largestWeight = -1
    for (const field of Object.keys(bucketEntries)) {
      const weight = entryWeights.get(field) ?? 0
      if (weight > largestWeight || (weight === largestWeight && field > largestField)) {
        largestWeight = weight
        largestField = field
      }
    }

    if (!largestField) break
    overflowEntries[largestField] = bucketEntries[largestField]
    Reflect.deleteProperty(bucketEntries, largestField)
    bucketValue =
      Object.keys(bucketEntries).length > 0
        ? serializeSettingsCloudSyncBucketV2(bucketEntries)
        : null
  }

  return {
    bucketEntries,
    bucketValue,
    overflowEntries,
  }
}

function mergeHigherVersionEntry(
  target: Record<string, SettingsCloudSyncEntry>,
  field: string,
  entry: SettingsCloudSyncEntry,
) {
  const existing = target[field]
  if (!existing || compareSettingsCloudSyncVersions(existing.version, entry.version) < 0)
    target[field] = entry
}

/** Reads only legacy `v1` per-field items from a sync-area snapshot. */
export function parseSettingsCloudSyncV1Entries(items: Record<string, unknown>) {
  const entries: Record<string, SettingsCloudSyncEntry> = {}
  for (const [key, value] of Object.entries(items)) {
    if (key === SETTINGS_CLOUD_SYNC_V2_SENTINEL_KEY) continue

    const field = parseSettingsCloudSyncKey(key)
    const entry = normalizeSettingsCloudSyncEntry(value)
    if (field && entry) mergeHigherVersionEntry(entries, field, entry)
  }
  return entries
}

/** Reads only `v2` bucket and overflow items from a sync-area snapshot. */
export function parseSettingsCloudSyncV2Entries(items: Record<string, unknown>) {
  const entries: Record<string, SettingsCloudSyncEntry> = {}
  for (const [key, value] of Object.entries(items)) {
    if (!key.startsWith(SETTINGS_CLOUD_SYNC_V2_KEY_PREFIX)) continue

    if (parseSettingsCloudSyncV2BucketId(key) != null) {
      const bucketEntries = normalizeSettingsCloudSyncBucketV2(value)
      if (!bucketEntries) continue
      for (const [field, entry] of Object.entries(bucketEntries))
        mergeHigherVersionEntry(entries, field, entry)
      continue
    }

    const overflowField = parseSettingsCloudSyncV2OverflowKey(key)
    if (overflowField) {
      const entry = normalizeSettingsCloudSyncOverflowBucketV2(value, overflowField)
      if (entry) mergeHigherVersionEntry(entries, overflowField, entry)
    }
  }
  return entries
}

/**
 * Parses a full sync-area snapshot across both `v2` buckets/overflows and
 * legacy `v1` keys. When the same field exists in both formats, the highest
 * Lamport version wins (ties prefer `v2`).
 */
export function parseSettingsCloudSyncSnapshot(items: Record<string, unknown>) {
  const entries = parseSettingsCloudSyncV2Entries(items)
  const v1Entries = parseSettingsCloudSyncV1Entries(items)
  for (const [field, entry] of Object.entries(v1Entries))
    mergeHigherVersionEntry(entries, field, entry)
  return entries
}

/** Extracts all valid syncable field names represented by a single sync item. */
export function extractFieldsFromSettingsCloudSyncItem(key: string, value: unknown): string[] {
  if (!key.startsWith(SETTINGS_CLOUD_SYNC_NAMESPACE_PREFIX)) return []
  if (key === SETTINGS_CLOUD_SYNC_V2_SENTINEL_KEY) return []

  if (key.startsWith(SETTINGS_CLOUD_SYNC_KEY_PREFIX)) {
    const field = parseSettingsCloudSyncKey(key)
    return field ? [field] : []
  }

  if (parseSettingsCloudSyncV2BucketId(key) != null) {
    const bucketEntries = normalizeSettingsCloudSyncBucketV2(value)
    return bucketEntries ? Object.keys(bucketEntries) : []
  }

  const overflowField = parseSettingsCloudSyncV2OverflowKey(key)
  if (overflowField) return [overflowField]

  return []
}

/**
 * True when a single sync item under `bewlycat:settings:` uses an unknown or
 * future format that this extension version cannot safely read or overwrite.
 */
export function isIncompatibleSettingsCloudSyncItem(key: string, value: unknown) {
  if (!key.startsWith(SETTINGS_CLOUD_SYNC_NAMESPACE_PREFIX)) return false

  if (key === SETTINGS_CLOUD_SYNC_V2_SENTINEL_KEY) return !isValidSettingsCloudSyncV2Sentinel(value)

  if (key.startsWith(SETTINGS_CLOUD_SYNC_KEY_PREFIX)) {
    const field = decodeSettingsCloudSyncKeyField(key)
    if (field == null) return false
    if (isBlockedSettingsCloudSyncField(field) || isKnownLocalOnlySettingsCloudSyncField(field))
      return false
    if (parseSettingsCloudSyncKey(key) != null && normalizeSettingsCloudSyncEntry(value) != null)
      return false
    return !isCorruptCurrentSchemaSettingsCloudSyncEntry(value)
  }

  if (key.startsWith(SETTINGS_CLOUD_SYNC_V2_BUCKET_PREFIX)) {
    if (parseSettingsCloudSyncV2BucketId(key) == null) return true
    if (normalizeSettingsCloudSyncBucketV2(value) != null) return false
    return !isCorruptSettingsCloudSyncV2Bucket(value)
  }

  if (key.startsWith(SETTINGS_CLOUD_SYNC_V2_OVERFLOW_PREFIX)) {
    const field = decodeSettingsCloudSyncV2OverflowKeyField(key)
    if (field == null) return false
    if (
      isBlockedSettingsCloudSyncField(field) ||
      isKnownLocalOnlySettingsCloudSyncField(field) ||
      isReservedSettingsCloudSyncField(field)
    ) {
      return false
    }
    if (
      parseSettingsCloudSyncV2OverflowKey(key) != null &&
      normalizeSettingsCloudSyncOverflowBucketV2(value, field) != null
    ) {
      return false
    }
    return !isCorruptSettingsCloudSyncV2OverflowBucket(value, field)
  }

  return true
}

/**
 * True when a sync item is positively identified as a cleanable leftover or
 * confirmed corruption of a schema version owned by this build. Future schemas
 * and valid `v1`/`v2` entries return `false`.
 */
export function isInvalidCleanableSettingsCloudSyncItem(key: string, value: unknown) {
  if (!key.startsWith(SETTINGS_CLOUD_SYNC_NAMESPACE_PREFIX)) return false
  if (key === SETTINGS_CLOUD_SYNC_V2_SENTINEL_KEY) return false

  if (key.startsWith(SETTINGS_CLOUD_SYNC_KEY_PREFIX)) {
    const field = decodeSettingsCloudSyncKeyField(key)
    if (field == null) return true
    if (isBlockedSettingsCloudSyncField(field) || isKnownLocalOnlySettingsCloudSyncField(field))
      return true
    return (
      normalizeSettingsCloudSyncEntry(value) == null &&
      isCorruptCurrentSchemaSettingsCloudSyncEntry(value)
    )
  }

  if (parseSettingsCloudSyncV2BucketId(key) != null) {
    const entries = normalizeSettingsCloudSyncBucketV2(value)
    if (entries != null) return Object.keys(entries).length === 0
    return isCorruptSettingsCloudSyncV2Bucket(value)
  }

  if (key.startsWith(SETTINGS_CLOUD_SYNC_V2_OVERFLOW_PREFIX)) {
    const field = decodeSettingsCloudSyncV2OverflowKeyField(key)
    if (field == null) return true
    if (
      isBlockedSettingsCloudSyncField(field) ||
      isKnownLocalOnlySettingsCloudSyncField(field) ||
      isReservedSettingsCloudSyncField(field)
    ) {
      return true
    }
    const entry = normalizeSettingsCloudSyncOverflowBucketV2(value, field)
    if (entry != null) return false
    return isCorruptSettingsCloudSyncV2OverflowBucket(value, field)
  }

  return false
}

/**
 * Classifies the complete settings snapshot using the same rules for status
 * checks and the actual bootstrap. Known leftovers and confirmed corruptions
 * are cleanable and behave like an empty snapshot; unknown or future formats
 * block older clients from starting a partial sync.
 */
export function classifySettingsCloudSyncItems(
  items: Record<string, unknown>,
): SettingsCloudSyncStatus {
  let hasCompatibleEntries = false

  for (const [key, value] of Object.entries(items)) {
    if (!key.startsWith(SETTINGS_CLOUD_SYNC_NAMESPACE_PREFIX)) continue

    if (isIncompatibleSettingsCloudSyncItem(key, value)) return { state: 'incompatible' }

    if (key === SETTINGS_CLOUD_SYNC_V2_SENTINEL_KEY) continue

    if (key.startsWith(SETTINGS_CLOUD_SYNC_KEY_PREFIX)) {
      if (parseSettingsCloudSyncKey(key) != null && normalizeSettingsCloudSyncEntry(value) != null)
        hasCompatibleEntries = true
      continue
    }

    if (parseSettingsCloudSyncV2BucketId(key) != null) {
      const bucketEntries = normalizeSettingsCloudSyncBucketV2(value)
      if (bucketEntries && Object.keys(bucketEntries).length > 0) hasCompatibleEntries = true
      continue
    }

    const overflowField = parseSettingsCloudSyncV2OverflowKey(key)
    if (overflowField && normalizeSettingsCloudSyncOverflowBucketV2(value, overflowField) != null)
      hasCompatibleEntries = true
  }

  return { state: hasCompatibleEntries ? 'compatible' : 'empty' }
}
