import browser from 'webextension-polyfill'

import { onMessage } from '~/utils/messaging'
import type {
  SettingsCloudSyncEnableResponse,
  SettingsCloudSyncEntry,
  SettingsCloudSyncMode,
  SettingsCloudSyncStatus,
} from '~/utils/settingsCloudSyncProtocol'
import {
  classifySettingsCloudSyncItems,
  compareSettingsCloudSyncVersions,
  createSettingsCloudSyncKey,
  createSettingsCloudSyncV2BucketKey,
  createSettingsCloudSyncV2OverflowKey,
  estimateSettingsCloudSyncItemBytes,
  extractFieldsFromSettingsCloudSyncItem,
  getSettingsCloudSyncBucketId,
  isIncompatibleSettingsCloudSyncItem,
  isInvalidCleanableSettingsCloudSyncItem,
  isSettingsCloudSyncEnabled,
  isSettingsCloudSyncField,
  isValidSettingsCloudSyncV2Sentinel,
  normalizeSettingsCloudSyncBucketV2,
  normalizeSettingsCloudSyncEntry,
  normalizeSettingsCloudSyncMode,
  normalizeSettingsCloudSyncOverflowBucketV2,
  packSettingsCloudSyncBucketEntries,
  parseSettingsCloudSyncKey,
  parseSettingsCloudSyncSnapshot,
  parseSettingsCloudSyncV1Entries,
  parseSettingsCloudSyncV2Entries,
  serializeSettingsCloudSyncBucketV2,
  SETTINGS_CLOUD_SYNC_ENABLE_MESSAGE,
  SETTINGS_CLOUD_SYNC_ENABLED_KEY,
  SETTINGS_CLOUD_SYNC_ITEM_BYTES_LIMIT,
  SETTINGS_CLOUD_SYNC_ITEM_COUNT_LIMIT,
  SETTINGS_CLOUD_SYNC_NAMESPACE_PREFIX,
  SETTINGS_CLOUD_SYNC_STATUS_MESSAGE,
  SETTINGS_CLOUD_SYNC_TOTAL_BYTES_LIMIT,
  SETTINGS_CLOUD_SYNC_V2_KEY_PREFIX,
  SETTINGS_CLOUD_SYNC_V2_SENTINEL_KEY,
  SETTINGS_CLOUD_SYNC_V2_SENTINEL_VALUE,
} from '~/utils/settingsCloudSyncProtocol'
import {
  hasLegacyCloudSyncMeta,
  normalizeSettingsCloudSyncMeta,
  SETTINGS_CLOUD_SYNC_META_KEY,
  SETTINGS_STORAGE_META_KEY,
} from '~/utils/settingsStorageProtocol'

import {
  applySettingsCloudSyncChanges,
  collectSettingsCloudSyncEntries,
  reconcileSettingsCloudSyncSnapshot,
} from './settingsStorageCoordinator'

const CLOUD_UPLOAD_DELAY = 1_500
// Temporary headroom used only when migrating a near-full legacy `v1` store
// bucket-by-bucket (below Chrome's hard 102,400 B / 512 items ceiling).
const CLOUD_STAGED_MIGRATION_BYTES_LIMIT = 100_000
const CLOUD_STAGED_MIGRATION_ITEM_COUNT_LIMIT = 505
// Chrome allows 120 writes per minute and 1800 per hour; every set/remove call
// counts as one operation. Stay below both with headroom for other contexts.
const CLOUD_WRITE_RATE_LIMITS = [
  { duration: 60_000, limit: 100 },
  { duration: 3_600_000, limit: 1_500 },
]
const CLOUD_WRITE_HISTORY_DURATION = 3_600_000
const CLOUD_QUOTA_RETRY_DELAY_MINUTE = 60_000
const CLOUD_QUOTA_RETRY_DELAY_HOUR = 15 * 60_000

interface PlannedCloudWrite {
  batchEntries: Array<[string, SettingsCloudSyncEntry]>
  bytes: number
  isOverflow: boolean
  isSentinel: boolean
  key: string
  overflowField?: string
  /** True when this overflow write moves a field that currently lives in its home bucket. */
  relocatedFromBucket: boolean
  redundantKeysAfterWrite: string[]
  value: unknown
}

interface PlannedBucketGroup {
  bucketId: number
  bucketWrite: PlannedCloudWrite | null
  /** Overflow writes that MUST be persisted before/with `bucketWrite` so no existing field is dropped. */
  displacedOverflows: PlannedCloudWrite[]
  emptiedBucketKey: string | null
  /** Overflow writes for fields that did NOT previously live inside `bucketWrite`'s key. */
  independentOverflows: PlannedCloudWrite[]
}

let initialized = false
let enabled = false
let ready = false
let generation = 0
let preferenceGeneration = 0
let restartAfterInitialization = false
let legacyV1MigrationCleanupPending = false
let flushInProgress = false
let flushTimer: ReturnType<typeof setTimeout> | undefined
let knownCloudItems: Record<string, unknown> = {}
/** Timestamps of sync write calls; kept across restarts of sync because the quota is per extension. */
let cloudWriteTimestamps: number[] = []
let cloudQuotaBlockedUntil = 0
/**
 * Set while a message-driven enable runs its bootstrap inline; the storage
 * event for the same preference write must not start a competing start.
 */
let pendingEnable:
  | {
      mode: SettingsCloudSyncMode
      result: Promise<SettingsCloudSyncEnableResponse>
    }
  | undefined
const pendingUploads = new Map<string, SettingsCloudSyncEntry>()
const pendingKeyRemovals = new Set<string>()
let remoteChangeQueue = Promise.resolve()

type SettingsCloudSyncStartResult = 'ready' | 'incompatible' | 'failed'

function hasOwn(record: Record<string, unknown>, key: string) {
  return Object.prototype.hasOwnProperty.call(record, key)
}

function logCloudSyncError(message: string, error?: unknown) {
  if (error == null) console.warn(`[BewlyCat] ${message}`)
  else console.error(`[BewlyCat] ${message}`, error)
}

function safeEstimateItemBytes(key: string, value: unknown) {
  try {
    return estimateSettingsCloudSyncItemBytes(key, value)
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

function estimateKnownCloudBytes() {
  return Object.entries(knownCloudItems).reduce(
    (total, [key, value]) => total + safeEstimateItemBytes(key, value),
    0,
  )
}

function isKnownCloudKeyIncompatible(key: string) {
  return (
    hasOwn(knownCloudItems, key) && isIncompatibleSettingsCloudSyncItem(key, knownCloudItems[key])
  )
}

function isFieldBlockedByIncompatibleCloudItem(field: string) {
  const bucketKey = createSettingsCloudSyncV2BucketKey(getSettingsCloudSyncBucketId(field))
  const overflowKey = createSettingsCloudSyncV2OverflowKey(field)
  const legacyKey = createSettingsCloudSyncKey(field)
  return (
    isKnownCloudKeyIncompatible(bucketKey) ||
    isKnownCloudKeyIncompatible(overflowKey) ||
    isKnownCloudKeyIncompatible(legacyKey)
  )
}

function hasAnyKnownV2Data() {
  return Object.keys(knownCloudItems).some((key) =>
    key.startsWith(SETTINGS_CLOUD_SYNC_V2_KEY_PREFIX),
  )
}

function needsV2SentinelWrite() {
  if (!hasAnyKnownV2Data()) return false
  if (isKnownCloudKeyIncompatible(SETTINGS_CLOUD_SYNC_V2_SENTINEL_KEY)) return false
  return !isValidSettingsCloudSyncV2Sentinel(knownCloudItems[SETTINGS_CLOUD_SYNC_V2_SENTINEL_KEY])
}

function getRemainingLegacyV1FieldKeys() {
  return Object.keys(knownCloudItems).filter(
    (key) => key !== SETTINGS_CLOUD_SYNC_V2_SENTINEL_KEY && parseSettingsCloudSyncKey(key) != null,
  )
}

/**
 * Returns only legacy `v1` field keys whose entry is already durably covered
 * by a `v2` bucket/overflow entry at `>=` Lamport version. Never removes an
 * un-migrated `v1` key.
 */
function getCoveredLegacyV1Keys() {
  const v2Entries = parseSettingsCloudSyncV2Entries(knownCloudItems)
  const coveredKeys: string[] = []

  for (const key of getRemainingLegacyV1FieldKeys()) {
    const field = parseSettingsCloudSyncKey(key)
    if (!field) continue

    const v1Entry = normalizeSettingsCloudSyncEntry(knownCloudItems[key])
    if (!v1Entry) continue

    const v2Entry = v2Entries[field]
    if (v2Entry && compareSettingsCloudSyncVersions(v2Entry.version, v1Entry.version) >= 0)
      coveredKeys.push(key)
  }

  return coveredKeys
}

function getActivePendingKeyRemovals() {
  const keys: string[] = []
  for (const key of pendingKeyRemovals) {
    if (hasOwn(knownCloudItems, key)) keys.push(key)
    else pendingKeyRemovals.delete(key)
  }
  return keys
}

function hasPendingWork() {
  return (
    pendingUploads.size > 0 ||
    needsV2SentinelWrite() ||
    getActivePendingKeyRemovals().length > 0 ||
    (legacyV1MigrationCleanupPending && getCoveredLegacyV1Keys().length > 0)
  )
}

function clearFlushTimer() {
  if (flushTimer != null) clearTimeout(flushTimer)
  flushTimer = undefined
}

function recordCloudWrite() {
  cloudWriteTimestamps.push(Date.now())
}

/** Milliseconds until another sync write fits within the write-rate quota. */
function getCloudWriteDelay() {
  const now = Date.now()
  cloudWriteTimestamps = cloudWriteTimestamps.filter(
    (time) => time > now - CLOUD_WRITE_HISTORY_DURATION,
  )

  let readyAt = Math.max(now, cloudQuotaBlockedUntil)
  for (const { duration, limit } of CLOUD_WRITE_RATE_LIMITS) {
    const recentWrites = cloudWriteTimestamps.filter((time) => time > now - duration)
    if (recentWrites.length >= limit)
      readyAt = Math.max(readyAt, recentWrites[recentWrites.length - limit] + duration)
  }
  return readyAt - now
}

/**
 * Backs off after the browser rejects a write for exceeding its rate quota.
 * Local accounting cannot see writes made before the background restarted.
 */
function handleCloudWriteQuotaError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  let delay = 0
  if (message.includes('MAX_WRITE_OPERATIONS_PER_HOUR')) delay = CLOUD_QUOTA_RETRY_DELAY_HOUR
  else if (message.includes('MAX_WRITE_OPERATIONS_PER_MINUTE'))
    delay = CLOUD_QUOTA_RETRY_DELAY_MINUTE
  if (delay === 0) return false

  cloudQuotaBlockedUntil = Math.max(cloudQuotaBlockedUntil, Date.now() + delay)
  return true
}

function consumePendingUpload(field: string, entry: SettingsCloudSyncEntry) {
  const pending = pendingUploads.get(field)
  if (pending && compareSettingsCloudSyncVersions(pending.version, entry.version) <= 0)
    pendingUploads.delete(field)
}

function scheduleFlushIfNeeded() {
  if (!enabled || !ready || flushTimer != null || flushInProgress || !hasPendingWork()) return

  flushTimer = setTimeout(
    () => {
      flushTimer = undefined
      void flushUploads()
    },
    Math.max(CLOUD_UPLOAD_DELAY, getCloudWriteDelay()),
  )
}

function queueUploads(uploads: Record<string, SettingsCloudSyncEntry>) {
  if (!enabled) return

  const knownV2Entries = parseSettingsCloudSyncV2Entries(knownCloudItems)

  for (const [field, entry] of Object.entries(uploads)) {
    if (isFieldBlockedByIncompatibleCloudItem(field)) {
      logCloudSyncError(
        `Skipped cloud setting "${field}" because its cloud copy uses an incompatible format.`,
      )
      continue
    }

    const cloudV2Entry = knownV2Entries[field]
    if (cloudV2Entry && compareSettingsCloudSyncVersions(entry.version, cloudV2Entry.version) <= 0)
      continue

    const pending = pendingUploads.get(field)
    if (!pending || compareSettingsCloudSyncVersions(pending.version, entry.version) <= 0)
      pendingUploads.set(field, entry)
  }

  scheduleFlushIfNeeded()
}

function getKnownBucketEntriesForId(
  bucketId: number,
  knownV2Entries: Record<string, SettingsCloudSyncEntry>,
) {
  const bucketKey = createSettingsCloudSyncV2BucketKey(bucketId)
  const rawBucketEntries = normalizeSettingsCloudSyncBucketV2(knownCloudItems[bucketKey]) ?? {}
  const activeBucketEntries: Record<string, SettingsCloudSyncEntry> = {}

  for (const [field, existing] of Object.entries(rawBucketEntries)) {
    const authoritativeV2 = knownV2Entries[field]
    if (
      authoritativeV2 &&
      compareSettingsCloudSyncVersions(existing.version, authoritativeV2.version) < 0
    ) {
      continue
    }
    activeBucketEntries[field] = existing
  }

  return activeBucketEntries
}

function buildBucketGroupForId(
  bucketId: number,
  batchBucketEntries: Array<[string, SettingsCloudSyncEntry]>,
  knownV2Entries: Record<string, SettingsCloudSyncEntry>,
  rejectedFields: Set<string>,
): PlannedBucketGroup {
  const bucketKey = createSettingsCloudSyncV2BucketKey(bucketId)
  const existingBucketEntries = getKnownBucketEntriesForId(bucketId, knownV2Entries)
  const candidateEntries: Record<string, SettingsCloudSyncEntry> = { ...existingBucketEntries }
  const batchMap = new Map<string, SettingsCloudSyncEntry>()

  for (const [field, entry] of batchBucketEntries) {
    if (rejectedFields.has(field)) continue
    candidateEntries[field] = entry
    batchMap.set(field, entry)
  }

  const packed = packSettingsCloudSyncBucketEntries(bucketId, candidateEntries)
  let bucketWrite: PlannedCloudWrite | null = null
  let emptiedBucketKey: string | null = null

  if (packed.bucketValue) {
    const coveredBatchEntries: Array<[string, SettingsCloudSyncEntry]> = []
    const redundantKeysAfterWrite: string[] = []

    for (const [field, entry] of Object.entries(packed.bucketEntries)) {
      const batchEntry = batchMap.get(field)
      if (batchEntry) coveredBatchEntries.push([field, batchEntry])

      const overflowKey = createSettingsCloudSyncV2OverflowKey(field)
      if (hasOwn(knownCloudItems, overflowKey)) {
        const overflowEntry = normalizeSettingsCloudSyncOverflowBucketV2(
          knownCloudItems[overflowKey],
          field,
        )
        if (
          !overflowEntry ||
          compareSettingsCloudSyncVersions(overflowEntry.version, entry.version) <= 0
        ) {
          redundantKeysAfterWrite.push(overflowKey)
        }
      }
    }

    const bucketContentChanged =
      coveredBatchEntries.length > 0 ||
      Object.keys(packed.bucketEntries).length !== Object.keys(existingBucketEntries).length
    if (bucketContentChanged) {
      bucketWrite = {
        batchEntries: coveredBatchEntries,
        bytes: safeEstimateItemBytes(bucketKey, packed.bucketValue),
        isOverflow: false,
        isSentinel: false,
        key: bucketKey,
        relocatedFromBucket: false,
        redundantKeysAfterWrite,
        value: packed.bucketValue,
      }
    }
  } else if (hasOwn(knownCloudItems, bucketKey)) {
    emptiedBucketKey = bucketKey
  }

  const displacedOverflows: PlannedCloudWrite[] = []
  const independentOverflows: PlannedCloudWrite[] = []

  for (const field of Object.keys(packed.overflowEntries).sort()) {
    const entry = packed.overflowEntries[field]
    const overflowKey = createSettingsCloudSyncV2OverflowKey(field)
    if (isKnownCloudKeyIncompatible(overflowKey)) {
      const batchEntry = batchMap.get(field)
      if (batchEntry) consumePendingUpload(field, batchEntry)
      continue
    }

    const existingOverflow = normalizeSettingsCloudSyncOverflowBucketV2(
      knownCloudItems[overflowKey],
      field,
    )
    if (
      existingOverflow &&
      compareSettingsCloudSyncVersions(entry.version, existingOverflow.version) <= 0
    ) {
      const batchEntry = batchMap.get(field)
      if (batchEntry) consumePendingUpload(field, batchEntry)
      continue
    }

    const overflowValue = serializeSettingsCloudSyncBucketV2({ [field]: entry })
    const overflowBytes = safeEstimateItemBytes(overflowKey, overflowValue)
    if (overflowBytes > SETTINGS_CLOUD_SYNC_ITEM_BYTES_LIMIT) {
      const batchEntry = batchMap.get(field)
      if (batchEntry) consumePendingUpload(field, batchEntry)
      logCloudSyncError(`Skipped oversized cloud setting "${field}".`)
      continue
    }

    const batchEntry = batchMap.get(field)
    const relocatedFromBucket = hasOwn(existingBucketEntries, field)
    const write: PlannedCloudWrite = {
      batchEntries: batchEntry ? [[field, batchEntry]] : [],
      bytes: overflowBytes,
      isOverflow: true,
      isSentinel: false,
      key: overflowKey,
      overflowField: field,
      relocatedFromBucket,
      redundantKeysAfterWrite: [],
      value: overflowValue,
    }
    if (relocatedFromBucket) displacedOverflows.push(write)
    else independentOverflows.push(write)
  }

  return {
    bucketId,
    bucketWrite,
    displacedOverflows,
    emptiedBucketKey,
    independentOverflows,
  }
}

function buildUploadPlan(
  batchEntries: Array<[string, SettingsCloudSyncEntry]>,
  rejectedFields = new Set<string>(),
) {
  const knownV2Entries = parseSettingsCloudSyncV2Entries(knownCloudItems)
  const acceptedByBucket = new Map<number, Array<[string, SettingsCloudSyncEntry]>>()

  for (const [field, entry] of [...batchEntries].sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    if (rejectedFields.has(field)) continue

    if (isFieldBlockedByIncompatibleCloudItem(field)) {
      consumePendingUpload(field, entry)
      continue
    }

    const cloudV2Entry = knownV2Entries[field]
    if (
      cloudV2Entry &&
      compareSettingsCloudSyncVersions(entry.version, cloudV2Entry.version) <= 0
    ) {
      consumePendingUpload(field, entry)
      continue
    }

    // Check single-entry limit before mutating any bucket so an oversized value
    // degrades gracefully without disturbing sibling fields or previous copies.
    const singleOverflowKey = createSettingsCloudSyncV2OverflowKey(field)
    const singleOverflowValue = serializeSettingsCloudSyncBucketV2({ [field]: entry })
    if (
      safeEstimateItemBytes(singleOverflowKey, singleOverflowValue) >
      SETTINGS_CLOUD_SYNC_ITEM_BYTES_LIMIT
    ) {
      consumePendingUpload(field, entry)
      logCloudSyncError(`Skipped oversized cloud setting "${field}".`)
      continue
    }

    const bucketId = getSettingsCloudSyncBucketId(field)
    const bucketKey = createSettingsCloudSyncV2BucketKey(bucketId)
    if (isKnownCloudKeyIncompatible(bucketKey)) {
      consumePendingUpload(field, entry)
      continue
    }

    const bucketList = acceptedByBucket.get(bucketId) ?? []
    bucketList.push([field, entry])
    acceptedByBucket.set(bucketId, bucketList)
  }

  const groups: PlannedBucketGroup[] = []
  for (const bucketId of [...acceptedByBucket.keys()].sort((left, right) => left - right)) {
    groups.push(
      buildBucketGroupForId(
        bucketId,
        acceptedByBucket.get(bucketId)!,
        knownV2Entries,
        rejectedFields,
      ),
    )
  }

  const hasPlannedDataWrites = groups.some(
    (group) =>
      group.bucketWrite != null ||
      group.displacedOverflows.length > 0 ||
      group.independentOverflows.length > 0,
  )
  const shouldWriteSentinel =
    (hasPlannedDataWrites || hasAnyKnownV2Data()) &&
    !isValidSettingsCloudSyncV2Sentinel(knownCloudItems[SETTINGS_CLOUD_SYNC_V2_SENTINEL_KEY]) &&
    !isKnownCloudKeyIncompatible(SETTINGS_CLOUD_SYNC_V2_SENTINEL_KEY)

  const sentinelWrite: PlannedCloudWrite | null = shouldWriteSentinel
    ? {
        batchEntries: [],
        bytes: safeEstimateItemBytes(
          SETTINGS_CLOUD_SYNC_V2_SENTINEL_KEY,
          SETTINGS_CLOUD_SYNC_V2_SENTINEL_VALUE,
        ),
        isOverflow: false,
        isSentinel: true,
        key: SETTINGS_CLOUD_SYNC_V2_SENTINEL_KEY,
        relocatedFromBucket: false,
        redundantKeysAfterWrite: [],
        value: SETTINGS_CLOUD_SYNC_V2_SENTINEL_VALUE,
      }
    : null

  return { groups, sentinelWrite }
}

function estimateDeltaForWrites(writes: PlannedCloudWrite[]) {
  let deltaBytes = 0
  let deltaItems = 0

  for (const write of writes) {
    const exists = hasOwn(knownCloudItems, write.key)
    const previousBytes = exists ? safeEstimateItemBytes(write.key, knownCloudItems[write.key]) : 0
    deltaBytes += write.bytes - previousBytes
    if (!exists) deltaItems++
  }

  return { deltaBytes, deltaItems }
}

function logQuotaSkippedWrite(write: PlannedCloudWrite) {
  if (write.batchEntries.length === 0) {
    logCloudSyncError(`Skipped cloud sync item "${write.key}" because the sync quota is full.`)
    return
  }
  for (const [field, entry] of write.batchEntries) {
    consumePendingUpload(field, entry)
    logCloudSyncError(`Skipped cloud setting "${field}" because the sync quota is full.`)
  }
}

function flattenGroupAtomicBucketWrites(group: PlannedBucketGroup) {
  const writes: PlannedCloudWrite[] = [...group.displacedOverflows]
  if (group.bucketWrite) writes.push(group.bucketWrite)
  return writes
}

function collectEmptiedBuckets(groups: PlannedBucketGroup[]) {
  const emptied: string[] = []
  for (const group of groups) {
    if (group.emptiedBucketKey) emptied.push(group.emptiedBucketKey)
  }
  return emptied
}

/**
 * True only when every valid entry still inside `bucketKey` is already durably
 * covered by a valid `v2` overflow item `v2:f:<field>` at `>=` Lamport version.
 * Prevents deleting a bucket if an overflow write was skipped (quota, oversized,
 * incompatible) or if cloud still only holds an older stale overflow copy.
 */
function isEmptiedBucketFullyCoveredByOverflow(bucketKey: string) {
  if (!hasOwn(knownCloudItems, bucketKey)) return false

  const bucketEntries = normalizeSettingsCloudSyncBucketV2(knownCloudItems[bucketKey])
  if (!bucketEntries) return false

  for (const [field, bucketEntry] of Object.entries(bucketEntries)) {
    const overflowKey = createSettingsCloudSyncV2OverflowKey(field)
    const overflowEntry = normalizeSettingsCloudSyncOverflowBucketV2(
      knownCloudItems[overflowKey],
      field,
    )
    if (
      !overflowEntry ||
      compareSettingsCloudSyncVersions(overflowEntry.version, bucketEntry.version) < 0
    ) {
      return false
    }
  }

  return true
}

/**
 * Never write `__schema_v2__` in isolation onto a pure `v1` store when zero
 * `v2` data exists in cloud and no non-sentinel data write was selected.
 */
function pruneIsolatedSentinel(writes: PlannedCloudWrite[]) {
  if (hasAnyKnownV2Data()) return writes
  return writes.some((write) => !write.isSentinel) ? writes : []
}

function selectWritesWithinQuota(
  batchEntries: Array<[string, SettingsCloudSyncEntry]>,
  plan: ReturnType<typeof buildUploadPlan>,
) {
  const baseBytes = estimateKnownCloudBytes()
  const baseItems = Object.keys(knownCloudItems).length
  const allWrites = pruneIsolatedSentinel([
    ...(plan.sentinelWrite ? [plan.sentinelWrite] : []),
    ...plan.groups.flatMap((group) => [
      ...flattenGroupAtomicBucketWrites(group),
      ...group.independentOverflows,
    ]),
  ])
  const allDelta = estimateDeltaForWrites(allWrites)
  if (
    baseBytes + allDelta.deltaBytes <= SETTINGS_CLOUD_SYNC_TOTAL_BYTES_LIMIT &&
    baseItems + allDelta.deltaItems <= SETTINGS_CLOUD_SYNC_ITEM_COUNT_LIMIT
  ) {
    return {
      emptiedBucketKeys: collectEmptiedBuckets(plan.groups),
      selectedWrites: allWrites,
      skippedWrites: [] as PlannedCloudWrite[],
    }
  }

  // When migrating a near-full legacy `v1` store, write one atomic bucket
  // group (or one overflow / sentinel once `v2` data exists) at a time and
  // immediately delete its covered `v1` keys so total usage drops monotonically.
  if (legacyV1MigrationCleanupPending && getRemainingLegacyV1FieldKeys().length > 0) {
    const stagedUnits: PlannedCloudWrite[][] = [
      ...plan.groups
        .map((group) => flattenGroupAtomicBucketWrites(group))
        .filter((unit) => unit.length > 0)
        .sort(
          (left, right) =>
            estimateDeltaForWrites(left).deltaBytes - estimateDeltaForWrites(right).deltaBytes,
        ),
      ...plan.groups
        .flatMap((group) => group.independentOverflows.map((write) => [write]))
        .sort(
          (left, right) =>
            estimateDeltaForWrites(left).deltaBytes - estimateDeltaForWrites(right).deltaBytes,
        ),
      ...(plan.sentinelWrite && hasAnyKnownV2Data() ? [[plan.sentinelWrite]] : []),
    ]
    for (const unit of stagedUnits) {
      const delta = estimateDeltaForWrites(unit)
      if (
        baseBytes + delta.deltaBytes <= CLOUD_STAGED_MIGRATION_BYTES_LIMIT &&
        baseItems + delta.deltaItems <= CLOUD_STAGED_MIGRATION_ITEM_COUNT_LIMIT
      ) {
        return {
          emptiedBucketKeys: collectEmptiedBuckets(plan.groups),
          selectedWrites: unit,
          skippedWrites: [] as PlannedCloudWrite[],
        }
      }
    }
  }

  // Genuine quota pressure: accept atomic bucket groups first (preserving any
  // existing bucket entries alongside displaced overflows), then accept
  // independent overflow keys smallest-first so large lists never starve core
  // settings.
  let runningBytes = baseBytes
  let runningItems = baseItems
  const selectedWrites: PlannedCloudWrite[] = []
  const skippedWrites: PlannedCloudWrite[] = []
  const rejectedRelocatedFields = new Set<string>()

  const tryAcceptUnit = (unit: PlannedCloudWrite[]) => {
    const delta = estimateDeltaForWrites(unit)
    if (
      runningBytes + delta.deltaBytes > SETTINGS_CLOUD_SYNC_TOTAL_BYTES_LIMIT ||
      runningItems + delta.deltaItems > SETTINGS_CLOUD_SYNC_ITEM_COUNT_LIMIT
    ) {
      return false
    }
    runningBytes += delta.deltaBytes
    runningItems += delta.deltaItems
    selectedWrites.push(...unit)
    return true
  }

  if (plan.sentinelWrite) tryAcceptUnit([plan.sentinelWrite])

  for (const group of plan.groups) {
    const atomicUnit = flattenGroupAtomicBucketWrites(group)
    if (atomicUnit.length === 0) continue

    if (!tryAcceptUnit(atomicUnit)) {
      // If a bucket failed only because a newly oversized field relocated out
      // of it, remember those fields so a rebuild can still sync sibling fields
      // while keeping the old small copy in the bucket.
      let foundRelocatedBatchField = false
      for (const overflow of group.displacedOverflows) {
        if (overflow.overflowField && overflow.batchEntries.length > 0) {
          rejectedRelocatedFields.add(overflow.overflowField)
          foundRelocatedBatchField = true
        }
      }
      if (!foundRelocatedBatchField) skippedWrites.push(...atomicUnit)
    }
  }

  if (rejectedRelocatedFields.size > 0) {
    const rebuiltPlan = buildUploadPlan(batchEntries, rejectedRelocatedFields)
    const rebuiltSkipped: PlannedCloudWrite[] = []
    for (const [field, entry] of batchEntries) {
      if (rejectedRelocatedFields.has(field)) {
        rebuiltSkipped.push({
          batchEntries: [[field, entry]],
          bytes: 0,
          isOverflow: true,
          isSentinel: false,
          key: createSettingsCloudSyncV2OverflowKey(field),
          overflowField: field,
          relocatedFromBucket: true,
          redundantKeysAfterWrite: [],
          value: null,
        })
      }
    }

    const rebuiltSelected: PlannedCloudWrite[] = []
    runningBytes = baseBytes
    runningItems = baseItems
    const tryAcceptRebuilt = (unit: PlannedCloudWrite[]) => {
      const delta = estimateDeltaForWrites(unit)
      if (
        runningBytes + delta.deltaBytes > SETTINGS_CLOUD_SYNC_TOTAL_BYTES_LIMIT ||
        runningItems + delta.deltaItems > SETTINGS_CLOUD_SYNC_ITEM_COUNT_LIMIT
      ) {
        return false
      }
      runningBytes += delta.deltaBytes
      runningItems += delta.deltaItems
      rebuiltSelected.push(...unit)
      return true
    }

    if (rebuiltPlan.sentinelWrite) tryAcceptRebuilt([rebuiltPlan.sentinelWrite])
    for (const group of rebuiltPlan.groups) {
      const atomicUnit = flattenGroupAtomicBucketWrites(group)
      if (atomicUnit.length > 0 && !tryAcceptRebuilt(atomicUnit)) rebuiltSkipped.push(...atomicUnit)
    }
    const rebuiltIndependent = rebuiltPlan.groups
      .flatMap((group) => group.independentOverflows)
      .sort((left, right) =>
        left.bytes !== right.bytes ? left.bytes - right.bytes : left.key.localeCompare(right.key),
      )
    for (const write of rebuiltIndependent) {
      if (!tryAcceptRebuilt([write])) rebuiltSkipped.push(write)
    }

    return {
      emptiedBucketKeys: collectEmptiedBuckets(rebuiltPlan.groups),
      selectedWrites: pruneIsolatedSentinel(rebuiltSelected),
      skippedWrites: rebuiltSkipped,
    }
  }

  const prioritizedIndependent = plan.groups
    .flatMap((group) => group.independentOverflows)
    .sort((left, right) =>
      left.bytes !== right.bytes ? left.bytes - right.bytes : left.key.localeCompare(right.key),
    )
  for (const write of prioritizedIndependent) {
    if (!tryAcceptUnit([write])) skippedWrites.push(write)
  }

  return {
    emptiedBucketKeys: collectEmptiedBuckets(plan.groups),
    selectedWrites: pruneIsolatedSentinel(selectedWrites),
    skippedWrites,
  }
}

async function flushUploads() {
  if (!enabled || !ready || flushInProgress || !hasPendingWork()) return

  flushInProgress = true
  const flushGeneration = generation
  const batchEntries = [...pendingUploads.entries()]
  let shouldScheduleNextBatch = true

  try {
    const stored = await browser.storage.local.get(SETTINGS_CLOUD_SYNC_ENABLED_KEY)
    if (
      flushGeneration !== generation ||
      !isSettingsCloudSyncEnabled(stored[SETTINGS_CLOUD_SYNC_ENABLED_KEY])
    ) {
      return
    }

    const plan = buildUploadPlan(batchEntries)
    const { emptiedBucketKeys, selectedWrites, skippedWrites } = selectWritesWithinQuota(
      batchEntries,
      plan,
    )
    for (const skipped of skippedWrites) logQuotaSkippedWrite(skipped)

    if (selectedWrites.length > 0) {
      if (getCloudWriteDelay() > 0) return

      const itemsToSet: Record<string, unknown> = {}
      for (const write of selectedWrites) itemsToSet[write.key] = write.value

      recordCloudWrite()
      await browser.storage.sync.set(itemsToSet)
      if (flushGeneration !== generation) return

      for (const write of selectedWrites) {
        knownCloudItems[write.key] = write.value
        pendingKeyRemovals.delete(write.key)
        for (const [field, entry] of write.batchEntries) consumePendingUpload(field, entry)
        for (const redundantKey of write.redundantKeysAfterWrite)
          pendingKeyRemovals.add(redundantKey)
      }
    }

    for (const emptiedBucketKey of emptiedBucketKeys) {
      if (isEmptiedBucketFullyCoveredByOverflow(emptiedBucketKey))
        pendingKeyRemovals.add(emptiedBucketKey)
    }

    const keysToRemoveSet = new Set(getActivePendingKeyRemovals())
    if (legacyV1MigrationCleanupPending) {
      for (const coveredKey of getCoveredLegacyV1Keys()) keysToRemoveSet.add(coveredKey)
    }

    const keysToRemove = [...keysToRemoveSet].filter((key) => hasOwn(knownCloudItems, key))
    if (keysToRemove.length > 0) {
      if (getCloudWriteDelay() > 0) return

      recordCloudWrite()
      await browser.storage.sync.remove(keysToRemove)
      if (flushGeneration !== generation) return

      for (const key of keysToRemove) {
        Reflect.deleteProperty(knownCloudItems, key)
        pendingKeyRemovals.delete(key)
      }
    }

    if (legacyV1MigrationCleanupPending && getRemainingLegacyV1FieldKeys().length === 0)
      legacyV1MigrationCleanupPending = false
  } catch (error) {
    // Quota rejections keep pending uploads and retry once the quota frees up;
    // other failures wait for the next local change.
    if (handleCloudWriteQuotaError(error)) {
      logCloudSyncError(
        `Settings cloud sync write quota reached; retrying in ${Math.ceil(getCloudWriteDelay() / 60_000)} min.`,
      )
    } else {
      shouldScheduleNextBatch = false
      logCloudSyncError('Failed to upload settings to browser sync storage:', error)
    }
  } finally {
    flushInProgress = false
    if (shouldScheduleNextBatch && enabled && ready && hasPendingWork()) scheduleFlushIfNeeded()
  }
}

/** Reports whether coordination became ready, failed, or found newer data. */
async function startCloudSync(
  mode: SettingsCloudSyncMode = 'auto',
): Promise<SettingsCloudSyncStartResult> {
  const startGeneration = ++generation
  enabled = true
  ready = false
  restartAfterInitialization = false
  legacyV1MigrationCleanupPending = false
  clearFlushTimer()
  pendingUploads.clear()
  pendingKeyRemovals.clear()

  try {
    // Re-read and re-coordinate when remote events landed mid-initialization,
    // so success is only reported for the final coordinated state instead of
    // spawning an unawaited second run.
    while (true) {
      restartAfterInitialization = false
      const cloudItems = await browser.storage.sync.get(null)
      if (!enabled || startGeneration !== generation) return 'failed'

      if (classifySettingsCloudSyncItems(cloudItems).state === 'incompatible') {
        logCloudSyncError(
          'Cloud settings use an incompatible format; update the extension before enabling sync.',
        )
        return 'incompatible'
      }

      knownCloudItems = cloudItems
      const snapshotEntries = parseSettingsCloudSyncSnapshot(cloudItems)
      const result = await reconcileSettingsCloudSyncSnapshot(
        snapshotEntries,
        mode,
        () => enabled && startGeneration === generation,
      )
      if (!enabled || startGeneration !== generation) return 'failed'

      // Queue any legacy `v1` entries that are not yet durably covered in `v2`
      // so existing users transparently migrate to compact `v2` buckets.
      const v1Entries = parseSettingsCloudSyncV1Entries(cloudItems)
      const v2Entries = parseSettingsCloudSyncV2Entries(cloudItems)
      const uploads: Record<string, SettingsCloudSyncEntry> = { ...result.uploads }
      for (const [field, v1Entry] of Object.entries(v1Entries)) {
        const v2Entry = v2Entries[field]
        if (v2Entry && compareSettingsCloudSyncVersions(v2Entry.version, v1Entry.version) >= 0)
          continue
        const planned = uploads[field]
        if (!planned || compareSettingsCloudSyncVersions(planned.version, v1Entry.version) < 0)
          uploads[field] = v1Entry
      }

      legacyV1MigrationCleanupPending = getRemainingLegacyV1FieldKeys().length > 0
      ready = true
      queueUploads(uploads)
      void removeInvalidCloudItems(startGeneration)

      if (!restartAfterInitialization) break

      // Remote events arrived during coordination: rerun against the newer
      // snapshot. Pending uploads survive because they are only cleared above
      // the loop, and re-coordination keeps whichever versions are newest.
      ready = false
    }

    return enabled && ready ? 'ready' : 'failed'
  } catch (error) {
    if (!enabled || startGeneration !== generation) return 'failed'
    logCloudSyncError('Failed to initialize settings cloud sync:', error)
    return 'failed'
  }
}

/**
 * Drops only leftovers this version can positively identify: undecodable
 * keys, blocked field names, known local-only fields, empty `v2` buckets, and
 * entries claiming `v1`/`v2` that fail validation. Data written by newer
 * extension versions (unknown fields or future schemas) is preserved.
 */
async function removeInvalidCloudItems(startGeneration: number) {
  try {
    const invalidKeys = Object.keys(knownCloudItems).filter((key) =>
      isInvalidCleanableSettingsCloudSyncItem(key, knownCloudItems[key]),
    )
    if (invalidKeys.length === 0 || !enabled || startGeneration !== generation) return

    recordCloudWrite()
    await browser.storage.sync.remove(invalidKeys)
    if (!enabled || startGeneration !== generation) return

    for (const key of invalidKeys) Reflect.deleteProperty(knownCloudItems, key)
  } catch (error) {
    handleCloudWriteQuotaError(error)
    logCloudSyncError('Failed to clean up invalid cloud sync items:', error)
  }
}

function stopCloudSync() {
  pendingEnable = undefined
  enabled = false
  ready = false
  generation++
  restartAfterInitialization = false
  legacyV1MigrationCleanupPending = false
  clearFlushTimer()
  pendingUploads.clear()
  pendingKeyRemovals.clear()
  knownCloudItems = {}
}

function updateCloudSyncPreference(value: unknown) {
  if (isSettingsCloudSyncEnabled(value)) {
    if (!enabled && !pendingEnable) void startCloudSync()
  } else if (enabled || pendingEnable) {
    stopCloudSync()
  }
}

function handleLocalChanges(
  changes: Record<string, browser.Storage.StorageChange>,
  areaName: string,
) {
  if (areaName !== 'local') return

  const preferenceChange = changes[SETTINGS_CLOUD_SYNC_ENABLED_KEY]
  if (preferenceChange) {
    preferenceGeneration++
    updateCloudSyncPreference(preferenceChange.newValue)
  }
  if (!enabled || !ready) return

  const cloudMetaChange = changes[SETTINGS_CLOUD_SYNC_META_KEY]
  if (!cloudMetaChange) return

  const writeMetaChange = changes[SETTINGS_STORAGE_META_KEY]
  const previousRawCloudMeta =
    cloudMetaChange.oldValue !== undefined
      ? cloudMetaChange.oldValue
      : hasLegacyCloudSyncMeta(writeMetaChange?.oldValue)
        ? writeMetaChange?.oldValue
        : undefined
  const previousMeta = normalizeSettingsCloudSyncMeta(previousRawCloudMeta)
  const nextMeta = normalizeSettingsCloudSyncMeta(cloudMetaChange.newValue)
  if (!nextMeta.cloudSyncInitialized) {
    // A standalone metadata reset must bootstrap again. A full local clear has
    // already disabled sync above because it removes the preference as well.
    void startCloudSync()
    return
  }

  const changedFields = new Set([
    ...Object.keys(previousMeta.fieldVersions),
    ...Object.keys(nextMeta.fieldVersions),
  ])
  const fields = [...changedFields].filter(
    (field) =>
      compareSettingsCloudSyncVersions(
        previousMeta.fieldVersions[field],
        nextMeta.fieldVersions[field],
      ) !== 0,
  )
  if (fields.length === 0) return

  const localGeneration = generation
  void collectSettingsCloudSyncEntries(fields)
    .then((entries) => {
      if (enabled && ready && localGeneration === generation) queueUploads(entries)
    })
    .catch((error) => logCloudSyncError('Failed to collect local settings for cloud sync:', error))
}

function handleSyncChanges(
  changes: Record<string, browser.Storage.StorageChange>,
  areaName: string,
) {
  if (areaName !== 'sync' || !enabled) return

  const affectedFields = new Set<string>()
  let hasRelevantChange = false
  let sawIncompatibleChange = false

  for (const [key, change] of Object.entries(changes)) {
    if (!key.startsWith(SETTINGS_CLOUD_SYNC_NAMESPACE_PREFIX)) continue

    hasRelevantChange = true
    const previousValue = hasOwn(knownCloudItems, key) ? knownCloudItems[key] : change.oldValue
    for (const field of extractFieldsFromSettingsCloudSyncItem(key, previousValue))
      affectedFields.add(field)

    if (change.newValue == null) {
      Reflect.deleteProperty(knownCloudItems, key)
    } else {
      knownCloudItems[key] = change.newValue
      for (const field of extractFieldsFromSettingsCloudSyncItem(key, change.newValue))
        affectedFields.add(field)
      if (isIncompatibleSettingsCloudSyncItem(key, change.newValue)) sawIncompatibleChange = true
    }
  }

  if (!hasRelevantChange) return

  if (sawIncompatibleChange) {
    logCloudSyncError(
      'Cloud settings were updated to an incompatible format; pausing sync until the extension is updated.',
    )
    stopCloudSync()
    return
  }

  if (affectedFields.size === 0) return

  if (!ready) {
    restartAfterInitialization = true
    return
  }

  // Resolve each affected field's authoritative entry across all sync locations
  // (`v2:b:*`, `v2:f:*`, and any legacy `v1:*`) so bucket/overflow moves and
  // legacy `v1` cleanups never register as deletions.
  const effectiveEntries = parseSettingsCloudSyncSnapshot(knownCloudItems)
  const remoteChanges: Record<string, SettingsCloudSyncEntry | null> = {}
  for (const field of affectedFields) {
    if (!isSettingsCloudSyncField(field)) continue
    remoteChanges[field] = effectiveEntries[field] ?? null
  }
  if (Object.keys(remoteChanges).length === 0) return

  const remoteGeneration = generation
  remoteChangeQueue = remoteChangeQueue
    .then(async () => {
      if (!enabled || !ready || remoteGeneration !== generation) return
      const result = await applySettingsCloudSyncChanges(remoteChanges)
      if (enabled && ready && remoteGeneration === generation) queueUploads(result.uploads)
    })
    .catch((error) => logCloudSyncError('Failed to apply remote settings changes:', error))
}

async function readSettingsCloudSyncStatus(): Promise<SettingsCloudSyncStatus> {
  // Let read failures propagate so the caller can surface them instead of
  // silently treating the cloud as empty and skipping the direction choice.
  const cloudItems = await browser.storage.sync.get(null)
  return classifySettingsCloudSyncItems(cloudItems)
}

function handleEnableSettingsCloudSync(value: unknown): Promise<SettingsCloudSyncEnableResponse> {
  const mode = normalizeSettingsCloudSyncMode((value as { mode?: unknown } | undefined)?.mode)
  // 同方向共用一次协调。反向选择不能在首轮写入后再覆盖它，交由发起页提示。
  if (pendingEnable) {
    if (pendingEnable.mode === mode) return pendingEnable.result
    return Promise.resolve({ ok: false, reason: 'in-progress' })
  }
  const result = enableCloudSync(mode).finally(() => {
    if (pendingEnable?.result === result) pendingEnable = undefined
  })
  pendingEnable = { mode, result }
  return result
}

async function enableCloudSync(
  mode: SettingsCloudSyncMode,
): Promise<SettingsCloudSyncEnableResponse> {
  const beforeWrite = generation
  try {
    await browser.storage.local.set({ [SETTINGS_CLOUD_SYNC_ENABLED_KEY]: true })
  } catch (error) {
    logCloudSyncError('Failed to enable settings cloud sync:', error)
    return { ok: false, reason: 'initialization-failed' }
  }
  if (beforeWrite !== generation) return { ok: false, reason: 'initialization-failed' }

  const start = startCloudSync(mode)
  const owner = generation
  const result = await start
  // 手动关闭或另一次初始化已接管偏好，过期任务无权回滚。
  if (owner !== generation) return { ok: false, reason: 'initialization-failed' }
  if (result === 'ready') return { ok: true }
  await browser.storage.local.set({ [SETTINGS_CLOUD_SYNC_ENABLED_KEY]: false }).catch((error) => {
    logCloudSyncError('Failed to roll back settings cloud sync preference:', error)
  })
  return {
    ok: false,
    reason: result === 'incompatible' ? 'incompatible' : 'initialization-failed',
  }
}

export function setupSettingsCloudSync() {
  if (initialized) return

  initialized = true
  browser.storage.onChanged.addListener(handleLocalChanges)
  browser.storage.onChanged.addListener(handleSyncChanges)
  onMessage(SETTINGS_CLOUD_SYNC_STATUS_MESSAGE, () => readSettingsCloudSyncStatus())
  onMessage(SETTINGS_CLOUD_SYNC_ENABLE_MESSAGE, (value) => handleEnableSettingsCloudSync(value))

  const initialPreferenceGeneration = preferenceGeneration
  void browser.storage.local
    .get(SETTINGS_CLOUD_SYNC_ENABLED_KEY)
    .then((stored) => {
      if (initialPreferenceGeneration === preferenceGeneration && !pendingEnable)
        updateCloudSyncPreference(stored[SETTINGS_CLOUD_SYNC_ENABLED_KEY])
    })
    .catch((error) => logCloudSyncError('Failed to read settings cloud sync preference:', error))
}
