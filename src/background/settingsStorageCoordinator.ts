import browser from 'webextension-polyfill'

import { defaultGridColumns } from '~/utils/gridLayout'
import { onMessage } from '~/utils/messaging'
import { normalizeMomentsLayout } from '~/utils/momentsLayout'
import type {
  SettingsCloudSyncEntry,
  SettingsCloudSyncMode,
  SettingsCloudSyncVersion,
} from '~/utils/settingsCloudSyncProtocol'
import {
  compareSettingsCloudSyncVersions,
  createSettingsCloudSyncEntry,
  isSettingsCloudSyncEnabled,
  isSettingsCloudSyncField,
  normalizeSettingsCloudSyncEntry,
  parseSettingsCloudSyncSnapshot,
  SETTINGS_CLOUD_SYNC_ENABLED_KEY,
} from '~/utils/settingsCloudSyncProtocol'
import type {
  SettingsCloudSyncMeta,
  SettingsStoragePatchResponse,
  SettingsStorageWriteMeta,
} from '~/utils/settingsStorageProtocol'
import {
  applySettingsStoragePatch,
  createEmptySettingsStoragePatch,
  createTopLevelSettingsStoragePatch,
  hasLegacyCloudSyncMeta,
  isCompactSettingsCloudSyncMeta,
  isCompactSettingsStorageWriteMeta,
  isSettingsStorageOperationProcessed,
  isSettingsStoragePatchEmpty,
  mergeImportedSettings,
  mergeSettingsStoragePatches,
  normalizeSettingsCloudSyncMeta,
  normalizeSettingsStorageImportRequest,
  normalizeSettingsStoragePatchRequest,
  normalizeSettingsStorageWriteMeta,
  parseStoredSettings,
  readSettingsStorageMetaHeader,
  recordSettingsStorageClientOperation,
  serializeSettingsCloudSyncMeta,
  serializeSettingsStorageWriteMeta,
  SETTINGS_CLOUD_SYNC_META_KEY,
  SETTINGS_STORAGE_IMPORT_MESSAGE,
  SETTINGS_STORAGE_KEY,
  SETTINGS_STORAGE_META_KEY,
  SETTINGS_STORAGE_PATCH_MESSAGE,
  SETTINGS_STORAGE_READ_MESSAGE,
} from '~/utils/settingsStorageProtocol'

import { prepareWallpaperUpdate } from './wallpaperStorage'

export interface SettingsCloudSyncReconcileResult {
  uploads: Record<string, SettingsCloudSyncEntry>
}

let initialized = false
let writeQueue: Promise<void> = Promise.resolve()

function createStorageId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()

  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

function completeStorageMeta(rawWriteMeta: unknown, rawCloudSyncMeta: unknown) {
  const writeMeta = normalizeSettingsStorageWriteMeta(rawWriteMeta)
  let writeMetaChanged = !isCompactSettingsStorageWriteMeta(rawWriteMeta)

  if (!writeMeta.epoch) {
    writeMeta.epoch = createStorageId()
    writeMetaChanged = true
  }

  const cloudMetaSource =
    rawCloudSyncMeta !== undefined
      ? rawCloudSyncMeta
      : hasLegacyCloudSyncMeta(rawWriteMeta)
        ? rawWriteMeta
        : undefined
  const cloudMeta = normalizeSettingsCloudSyncMeta(cloudMetaSource)
  let cloudMetaChanged =
    rawCloudSyncMeta === undefined || !isCompactSettingsCloudSyncMeta(rawCloudSyncMeta)

  if (!cloudMeta.deviceId) {
    cloudMeta.deviceId = createStorageId()
    cloudMetaChanged = true
  }

  const previousClock = cloudMeta.cloudClock
  for (const version of Object.values(cloudMeta.fieldVersions))
    cloudMeta.cloudClock = Math.max(cloudMeta.cloudClock, version.counter)
  if (cloudMeta.cloudClock !== previousClock) cloudMetaChanged = true

  return { cloudMeta, cloudMetaChanged, writeMeta, writeMetaChanged }
}

function enqueueSettingsWrite<T>(operation: () => Promise<T>): Promise<T> {
  const result = writeQueue.then(operation, operation)
  writeQueue = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

function incrementRevision(meta: SettingsStorageWriteMeta) {
  if (meta.revision < Number.MAX_SAFE_INTEGER) meta.revision++
}

function createNextCloudVersion(meta: SettingsCloudSyncMeta): SettingsCloudSyncVersion {
  if (meta.cloudClock < Number.MAX_SAFE_INTEGER) meta.cloudClock++

  return {
    counter: meta.cloudClock,
    deviceId: meta.deviceId,
  }
}

function applyCloudEntry(
  settings: Record<string, unknown>,
  field: string,
  entry: SettingsCloudSyncEntry,
) {
  if (entry.deleted) Reflect.deleteProperty(settings, field)
  else settings[field] = entry.value
}

function createUpload(
  uploads: Record<string, SettingsCloudSyncEntry>,
  settings: Record<string, unknown>,
  meta: SettingsCloudSyncMeta,
  field: string,
) {
  const version = meta.fieldVersions[field]
  if (version) uploads[field] = createSettingsCloudSyncEntry(settings, field, version)
}

async function alignCloudClockWithCurrentSnapshot(meta: SettingsCloudSyncMeta) {
  const cloudItems = await browser.storage.sync.get(null)
  const entries = parseSettingsCloudSyncSnapshot(cloudItems)
  for (const entry of Object.values(entries))
    meta.cloudClock = Math.max(meta.cloudClock, entry.version.counter)
}

function enforceCommentFilterDependency(settings: Record<string, unknown>) {
  if (settings.enableCommentStaticFilter !== true && settings.enableCommentAiFilter === true)
    settings.enableCommentAiFilter = false
}

async function importSettings(value: unknown): Promise<SettingsStoragePatchResponse> {
  const request = normalizeSettingsStorageImportRequest(value)
  if (!request) throw new TypeError('Invalid settings storage import')

  const stored = await browser.storage.local.get([
    SETTINGS_CLOUD_SYNC_ENABLED_KEY,
    SETTINGS_STORAGE_KEY,
    SETTINGS_STORAGE_META_KEY,
    SETTINGS_CLOUD_SYNC_META_KEY,
  ])
  const currentValue = parseStoredSettings(stored[SETTINGS_STORAGE_KEY])
  const { cloudMeta, cloudMetaChanged, writeMeta, writeMetaChanged } = completeStorageMeta(
    stored[SETTINGS_STORAGE_META_KEY],
    stored[SETTINGS_CLOUD_SYNC_META_KEY],
  )
  const nextValue = mergeImportedSettings(currentValue, request.settings, request.defaults)
  // 旧设备可能只保存了部分断点，缺少 base 会触发独立存储迁移并覆盖导入。
  if (Object.hasOwn(request.settings, 'gridColumns'))
    nextValue.gridColumns = { ...defaultGridColumns, ...parseStoredSettings(nextValue.gridColumns) }
  if (Object.hasOwn(request.settings, 'momentsLayout'))
    nextValue.momentsLayout = normalizeMomentsLayout(nextValue.momentsLayout)
  enforceCommentFilterDependency(nextValue)
  const serializedValue = JSON.stringify(nextValue)
  const actualPatch = createTopLevelSettingsStoragePatch(currentValue, nextValue)
  const settingsChanged = !isSettingsStoragePatchEmpty(actualPatch)
  const syncFields = Object.keys(request.settings).filter(isSettingsCloudSyncField)
  const syncEnabled = isSettingsCloudSyncEnabled(stored[SETTINGS_CLOUD_SYNC_ENABLED_KEY])

  // A manual import is authoritative even when a field already has the same
  // rendered value. Once cloud sync has initialized, advance past the current
  // remote clock before assigning one version to the complete imported snapshot.
  if (syncEnabled && cloudMeta.cloudSyncInitialized && syncFields.length > 0)
    await alignCloudClockWithCurrentSnapshot(cloudMeta)

  let nextWriteMetaChanged = writeMetaChanged
  let nextCloudMetaChanged = cloudMetaChanged
  if (settingsChanged) {
    incrementRevision(writeMeta)
    nextWriteMetaChanged = true
  }

  // Same as applyPatch: imported values keep versions even while sync is
  // disabled, so a later bootstrap uploads them instead of losing them to
  // older cloud values.
  if (syncFields.length > 0) {
    const version = createNextCloudVersion(cloudMeta)
    for (const field of syncFields) cloudMeta.fieldVersions[field] = version
    nextCloudMetaChanged = true
  }

  const { updates, obsoleteKeys } = request.wallpapers
    ? await prepareWallpaperUpdate(currentValue, request.settings, request.wallpapers)
    : { updates: {} as Record<string, unknown>, obsoleteKeys: [] }
  if (settingsChanged) updates[SETTINGS_STORAGE_KEY] = serializedValue
  if (nextWriteMetaChanged)
    updates[SETTINGS_STORAGE_META_KEY] = serializeSettingsStorageWriteMeta(writeMeta)
  if (nextCloudMetaChanged)
    updates[SETTINGS_CLOUD_SYNC_META_KEY] = serializeSettingsCloudSyncMeta(cloudMeta)
  if (Object.keys(updates).length > 0) await browser.storage.local.set(updates)
  if (obsoleteKeys.length)
    await browser.storage.local.remove(obsoleteKeys).catch((error) => {
      console.warn('[BewlyCat] Failed to clean up unused wallpaper data:', error)
    })

  return {
    accepted: true,
    epoch: writeMeta.epoch,
    revision: writeMeta.revision,
    storedValue: serializedValue,
  }
}

async function applyPatch(value: unknown): Promise<SettingsStoragePatchResponse> {
  const request = normalizeSettingsStoragePatchRequest(value)
  if (!request) throw new TypeError('Invalid settings storage patch')

  const stored = await browser.storage.local.get([
    SETTINGS_STORAGE_KEY,
    SETTINGS_STORAGE_META_KEY,
    SETTINGS_CLOUD_SYNC_META_KEY,
  ])
  const currentValue = parseStoredSettings(stored[SETTINGS_STORAGE_KEY])
  const { cloudMeta, cloudMetaChanged, writeMeta, writeMetaChanged } = completeStorageMeta(
    stored[SETTINGS_STORAGE_META_KEY],
    stored[SETTINGS_CLOUD_SYNC_META_KEY],
  )
  if (writeMetaChanged || cloudMetaChanged) {
    const bootstrapUpdates: Record<string, unknown> = {}
    if (writeMetaChanged)
      bootstrapUpdates[SETTINGS_STORAGE_META_KEY] = serializeSettingsStorageWriteMeta(writeMeta)
    if (cloudMetaChanged)
      bootstrapUpdates[SETTINGS_CLOUD_SYNC_META_KEY] = serializeSettingsCloudSyncMeta(cloudMeta)
    await browser.storage.local.set(bootstrapUpdates)
  }

  if (request.epoch !== writeMeta.epoch) {
    return {
      accepted: false,
      epoch: writeMeta.epoch,
      revision: writeMeta.revision,
      storedValue: JSON.stringify(currentValue),
    }
  }

  const pendingOperations = request.operations.filter(
    (operation) =>
      !isSettingsStorageOperationProcessed(writeMeta, request.clientId, operation.operationId),
  )

  if (pendingOperations.length === 0) {
    return {
      accepted: true,
      epoch: writeMeta.epoch,
      revision: writeMeta.revision,
      storedValue: JSON.stringify(currentValue),
    }
  }

  let mergedPatch = createEmptySettingsStoragePatch()
  let highestOperationId = 0
  for (const operation of pendingOperations) {
    mergedPatch = mergeSettingsStoragePatches(mergedPatch, operation.patch)
    highestOperationId = Math.max(highestOperationId, operation.operationId)
  }

  const nextValue = applySettingsStoragePatch(currentValue, mergedPatch)
  enforceCommentFilterDependency(nextValue)
  const serializedValue = JSON.stringify(nextValue)
  const actualPatch = createTopLevelSettingsStoragePatch(currentValue, nextValue)
  const settingsChanged = !isSettingsStoragePatchEmpty(actualPatch)
  let cloudMetaUpdated = false

  if (settingsChanged) {
    incrementRevision(writeMeta)
    // Version every real syncable change even while sync is disabled. Removals
    // made before sync initializes must survive the bootstrap snapshot as
    // tombstones instead of being resurrected by older cloud values.
    const syncChangedFields = [...Object.keys(actualPatch.set), ...actualPatch.remove].filter(
      isSettingsCloudSyncField,
    )
    if (syncChangedFields.length > 0) {
      const version = createNextCloudVersion(cloudMeta)
      for (const field of syncChangedFields) cloudMeta.fieldVersions[field] = version
      cloudMetaUpdated = true
    }
  }

  recordSettingsStorageClientOperation(writeMeta, request.clientId, highestOperationId)

  const updates: Record<string, unknown> = {
    [SETTINGS_STORAGE_META_KEY]: serializeSettingsStorageWriteMeta(writeMeta),
  }
  if (settingsChanged) updates[SETTINGS_STORAGE_KEY] = serializedValue
  if (cloudMetaUpdated)
    updates[SETTINGS_CLOUD_SYNC_META_KEY] = serializeSettingsCloudSyncMeta(cloudMeta)
  await browser.storage.local.set(updates)

  return {
    accepted: true,
    epoch: writeMeta.epoch,
    revision: writeMeta.revision,
    storedValue: serializedValue,
  }
}

async function readSettings(): Promise<SettingsStoragePatchResponse> {
  const stored = await browser.storage.local.get([
    SETTINGS_STORAGE_KEY,
    SETTINGS_STORAGE_META_KEY,
    SETTINGS_CLOUD_SYNC_META_KEY,
  ])
  const { cloudMeta, cloudMetaChanged, writeMeta, writeMetaChanged } = completeStorageMeta(
    stored[SETTINGS_STORAGE_META_KEY],
    stored[SETTINGS_CLOUD_SYNC_META_KEY],
  )
  if (writeMetaChanged || cloudMetaChanged) {
    const updates: Record<string, unknown> = {}
    if (writeMetaChanged)
      updates[SETTINGS_STORAGE_META_KEY] = serializeSettingsStorageWriteMeta(writeMeta)
    if (cloudMetaChanged)
      updates[SETTINGS_CLOUD_SYNC_META_KEY] = serializeSettingsCloudSyncMeta(cloudMeta)
    await browser.storage.local.set(updates)
  }

  return {
    accepted: true,
    epoch: writeMeta.epoch,
    revision: writeMeta.revision,
    storedValue: serializeStoredSettings(stored[SETTINGS_STORAGE_KEY]),
  }
}

function serializeStoredSettings(value: unknown) {
  if (typeof value === 'string') return value

  return value == null ? undefined : JSON.stringify(parseStoredSettings(value))
}

/**
 * 单次 get 读取的设置与元数据是一致快照，不必排在云同步等较慢的写入之后；
 * 多标签页同时启动时首屏读取因此不会被写入队列阻塞。只有需要补全或迁移元数据时
 * 才进入队列，避免并发生成不同的 epoch。
 */
async function readSettingsWithoutQueue(): Promise<SettingsStoragePatchResponse> {
  const stored = await browser.storage.local.get([SETTINGS_STORAGE_KEY, SETTINGS_STORAGE_META_KEY])
  const rawWriteMeta = stored[SETTINGS_STORAGE_META_KEY]
  if (!isCompactSettingsStorageWriteMeta(rawWriteMeta)) return enqueueSettingsWrite(readSettings)

  const header = readSettingsStorageMetaHeader(rawWriteMeta)
  if (!header.epoch) return enqueueSettingsWrite(readSettings)

  return {
    accepted: true,
    epoch: header.epoch,
    revision: header.revision,
    storedValue: serializeStoredSettings(stored[SETTINGS_STORAGE_KEY]),
  }
}

function normalizeCloudEntries(entries: Record<string, SettingsCloudSyncEntry>) {
  const normalized: Record<string, SettingsCloudSyncEntry> = {}
  for (const [field, value] of Object.entries(entries)) {
    const entry = normalizeSettingsCloudSyncEntry(value)
    if (entry && isSettingsCloudSyncField(field)) normalized[field] = entry
  }
  return normalized
}

function applyRemoteWinner(
  settings: Record<string, unknown>,
  meta: SettingsCloudSyncMeta,
  field: string,
  remote: SettingsCloudSyncEntry,
) {
  applyCloudEntry(settings, field, remote)
  meta.fieldVersions[field] = remote.version
  meta.cloudClock = Math.max(meta.cloudClock, remote.version.counter)
}

async function writeCloudMergeResult(
  previousSettings: Record<string, unknown>,
  settings: Record<string, unknown>,
  writeMeta: SettingsStorageWriteMeta,
  writeMetaChanged: boolean,
  previousCloudMetaSerialized: string,
  cloudMeta: SettingsCloudSyncMeta,
  cloudMetaChanged: boolean,
) {
  const settingsChanged = !isSettingsStoragePatchEmpty(
    createTopLevelSettingsStoragePatch(previousSettings, settings),
  )
  const serializedCloudMeta = serializeSettingsCloudSyncMeta(cloudMeta)
  const nextCloudMetaChanged =
    cloudMetaChanged || JSON.stringify(serializedCloudMeta) !== previousCloudMetaSerialized
  const nextWriteMetaChanged = writeMetaChanged || settingsChanged

  if (settingsChanged) incrementRevision(writeMeta)
  if (!settingsChanged && !nextWriteMetaChanged && !nextCloudMetaChanged) return

  const updates: Record<string, unknown> = {}
  if (settingsChanged) updates[SETTINGS_STORAGE_KEY] = JSON.stringify(settings)
  if (nextWriteMetaChanged)
    updates[SETTINGS_STORAGE_META_KEY] = serializeSettingsStorageWriteMeta(writeMeta)
  if (nextCloudMetaChanged) updates[SETTINGS_CLOUD_SYNC_META_KEY] = serializedCloudMeta

  await browser.storage.local.set(updates)
}

/**
 * Reconciles a complete sync-area snapshot. `mode` decides how the bootstrap
 * snapshot is merged when a device enables sync: `auto` keeps the historical
 * behavior (cloud wins untouched fields, dirty fields win back), `pull` lets
 * the cloud snapshot overwrite local settings, and `push` uploads the local
 * snapshot over the cloud. Later reconciliations always use per-field Lamport
 * versions.
 */
export function reconcileSettingsCloudSyncSnapshot(
  entries: Record<string, SettingsCloudSyncEntry>,
  mode: SettingsCloudSyncMode = 'auto',
  isCurrent: () => boolean = () => true,
): Promise<SettingsCloudSyncReconcileResult> {
  return enqueueSettingsWrite(async () => {
    const stored = await browser.storage.local.get([
      SETTINGS_CLOUD_SYNC_ENABLED_KEY,
      SETTINGS_STORAGE_KEY,
      SETTINGS_STORAGE_META_KEY,
      SETTINGS_CLOUD_SYNC_META_KEY,
    ])
    if (!isCurrent() || !isSettingsCloudSyncEnabled(stored[SETTINGS_CLOUD_SYNC_ENABLED_KEY]))
      return { uploads: {} }

    const previousSettings = parseStoredSettings(stored[SETTINGS_STORAGE_KEY])
    const settings = { ...previousSettings }
    const { cloudMeta, cloudMetaChanged, writeMeta, writeMetaChanged } = completeStorageMeta(
      stored[SETTINGS_STORAGE_META_KEY],
      stored[SETTINGS_CLOUD_SYNC_META_KEY],
    )
    const previousCloudMetaSerialized = JSON.stringify(serializeSettingsCloudSyncMeta(cloudMeta))
    const cloudEntries = normalizeCloudEntries(entries)
    const cloudFields = new Set(Object.keys(cloudEntries))
    const uploads: Record<string, SettingsCloudSyncEntry> = {}

    if (!cloudMeta.cloudSyncInitialized) {
      // Local edits made after the user enabled sync but before the first cloud
      // read completed are marked by applyPatch and must not be overwritten by
      // the bootstrap snapshot.
      const bootstrapDirtyFields = new Set(Object.keys(cloudMeta.fieldVersions))
      for (const remote of Object.values(cloudEntries))
        cloudMeta.cloudClock = Math.max(cloudMeta.cloudClock, remote.version.counter)

      for (const [field, remote] of Object.entries(cloudEntries)) {
        if (mode === 'push') continue
        if (mode === 'pull' || !bootstrapDirtyFields.has(field))
          applyRemoteWinner(settings, cloudMeta, field, remote)
      }

      // An existing cloud snapshot is authoritative when a device joins for
      // the first time. Merely opening Settings may materialize local defaults;
      // those untouched fields must not be uploaded into gaps in that snapshot.
      // Only fields changed after sync was enabled have versions at this point.
      // If the cloud is completely empty, seed it from the current local state.
      // `pull` skips re-uploading fields the snapshot just delivered (they are
      // identical now) while still uploading local-only fields so offline edits
      // and removal tombstones reach the cloud; `push` uploads every known
      // local field with one shared version.
      const localFieldCandidates =
        mode === 'push' || cloudFields.size === 0
          ? [...new Set([...Object.keys(settings), ...bootstrapDirtyFields])]
          : mode === 'pull'
            ? [...bootstrapDirtyFields].filter((field) => !cloudFields.has(field))
            : [...bootstrapDirtyFields]
      const fieldsToUpload = localFieldCandidates.filter(isSettingsCloudSyncField).sort()

      if ((cloudFields.size === 0 || mode === 'push') && fieldsToUpload.length > 0) {
        // Use one version for the entire initial snapshot (seeding an empty
        // cloud or an explicit local push). If several devices seed or push
        // concurrently, the version/device tie-breaker then selects one
        // consistent device for all overlapping fields instead of producing a
        // field-by-field mixture.
        const bootstrapVersion = createNextCloudVersion(cloudMeta)
        for (const field of fieldsToUpload) {
          cloudMeta.fieldVersions[field] = bootstrapVersion
          createUpload(uploads, settings, cloudMeta, field)
        }
      } else {
        for (const field of fieldsToUpload) {
          cloudMeta.fieldVersions[field] = createNextCloudVersion(cloudMeta)
          createUpload(uploads, settings, cloudMeta, field)
        }
      }
      cloudMeta.cloudSyncInitialized = true
    } else {
      // Align the local clock with the snapshot before creating any version.
      // `push` skips applying remote entries entirely, so without this scan a
      // stale local clock would produce versions below current cloud entries
      // and every pushed upload would be dropped as outdated.
      for (const remote of Object.values(cloudEntries))
        cloudMeta.cloudClock = Math.max(cloudMeta.cloudClock, remote.version.counter)

      for (const [field, remote] of Object.entries(cloudEntries)) {
        if (mode === 'push') continue
        const comparison = compareSettingsCloudSyncVersions(
          cloudMeta.fieldVersions[field],
          remote.version,
        )
        if (mode === 'pull' || comparison <= 0)
          applyRemoteWinner(settings, cloudMeta, field, remote)
        else createUpload(uploads, settings, cloudMeta, field)
      }

      const localFields = new Set([
        ...Object.keys(settings),
        ...Object.keys(cloudMeta.fieldVersions),
      ])
      // A push stamps the whole local snapshot with one shared version so a
      // concurrent push resolves to a single consistent device.
      const pushVersion = mode === 'push' ? createNextCloudVersion(cloudMeta) : undefined
      for (const field of [...localFields].sort()) {
        if (!isSettingsCloudSyncField(field)) continue
        if (mode !== 'push' && cloudFields.has(field)) continue

        if (pushVersion) {
          cloudMeta.fieldVersions[field] = pushVersion
        } else if (!cloudMeta.fieldVersions[field]) {
          cloudMeta.fieldVersions[field] = createNextCloudVersion(cloudMeta)
        }
        createUpload(uploads, settings, cloudMeta, field)
      }
    }

    enforceCommentFilterDependency(settings)
    await writeCloudMergeResult(
      previousSettings,
      settings,
      writeMeta,
      writeMetaChanged,
      previousCloudMetaSerialized,
      cloudMeta,
      cloudMetaChanged,
    )
    return { uploads }
  })
}

/** Applies a partial set of remote changes; null represents a physically removed sync item. */
export function applySettingsCloudSyncChanges(
  changes: Record<string, SettingsCloudSyncEntry | null>,
): Promise<SettingsCloudSyncReconcileResult> {
  return enqueueSettingsWrite(async () => {
    const stored = await browser.storage.local.get([
      SETTINGS_CLOUD_SYNC_ENABLED_KEY,
      SETTINGS_STORAGE_KEY,
      SETTINGS_STORAGE_META_KEY,
      SETTINGS_CLOUD_SYNC_META_KEY,
    ])
    if (!isSettingsCloudSyncEnabled(stored[SETTINGS_CLOUD_SYNC_ENABLED_KEY])) return { uploads: {} }

    const previousSettings = parseStoredSettings(stored[SETTINGS_STORAGE_KEY])
    const settings = { ...previousSettings }
    const { cloudMeta, cloudMetaChanged, writeMeta, writeMetaChanged } = completeStorageMeta(
      stored[SETTINGS_STORAGE_META_KEY],
      stored[SETTINGS_CLOUD_SYNC_META_KEY],
    )
    if (!cloudMeta.cloudSyncInitialized) return { uploads: {} }

    const previousCloudMetaSerialized = JSON.stringify(serializeSettingsCloudSyncMeta(cloudMeta))
    const uploads: Record<string, SettingsCloudSyncEntry> = {}

    for (const [field, value] of Object.entries(changes)) {
      if (!isSettingsCloudSyncField(field)) continue

      const remote = value == null ? null : normalizeSettingsCloudSyncEntry(value)
      if (!remote) {
        if (
          !cloudMeta.fieldVersions[field] &&
          Object.prototype.hasOwnProperty.call(settings, field)
        )
          cloudMeta.fieldVersions[field] = createNextCloudVersion(cloudMeta)
        createUpload(uploads, settings, cloudMeta, field)
        continue
      }

      const comparison = compareSettingsCloudSyncVersions(
        cloudMeta.fieldVersions[field],
        remote.version,
      )
      if (comparison <= 0) applyRemoteWinner(settings, cloudMeta, field, remote)
      else createUpload(uploads, settings, cloudMeta, field)
    }

    enforceCommentFilterDependency(settings)
    await writeCloudMergeResult(
      previousSettings,
      settings,
      writeMeta,
      writeMetaChanged,
      previousCloudMetaSerialized,
      cloudMeta,
      cloudMetaChanged,
    )
    return { uploads }
  })
}

/** Reads local entries for fields whose versions changed in the coordinator metadata. */
export function collectSettingsCloudSyncEntries(fields: string[]) {
  return enqueueSettingsWrite(async () => {
    const stored = await browser.storage.local.get([
      SETTINGS_STORAGE_KEY,
      SETTINGS_STORAGE_META_KEY,
      SETTINGS_CLOUD_SYNC_META_KEY,
    ])
    const settings = parseStoredSettings(stored[SETTINGS_STORAGE_KEY])
    const { cloudMeta } = completeStorageMeta(
      stored[SETTINGS_STORAGE_META_KEY],
      stored[SETTINGS_CLOUD_SYNC_META_KEY],
    )
    const entries: Record<string, SettingsCloudSyncEntry> = {}

    if (!cloudMeta.cloudSyncInitialized) return entries

    for (const field of new Set(fields)) {
      if (isSettingsCloudSyncField(field)) createUpload(entries, settings, cloudMeta, field)
    }
    return entries
  })
}

function handleStorageReset(
  changes: Record<string, browser.Storage.StorageChange>,
  areaName: string,
) {
  if (areaName !== 'local') return

  const metaChange = changes[SETTINGS_STORAGE_META_KEY]
  if (metaChange?.oldValue == null || metaChange.newValue != null) return

  const settingsWereRemoved =
    changes[SETTINGS_STORAGE_KEY]?.newValue == null && SETTINGS_STORAGE_KEY in changes
  const cloudMetaWasRemoved =
    changes[SETTINGS_CLOUD_SYNC_META_KEY]?.oldValue != null &&
    changes[SETTINGS_CLOUD_SYNC_META_KEY]?.newValue == null

  void enqueueSettingsWrite(async () => {
    // Run after any write that raced with clear, so an old in-flight patch cannot
    // recreate the cleared settings or its epoch.
    if (settingsWereRemoved) await browser.storage.local.remove(SETTINGS_STORAGE_KEY)

    const existingCloudMeta =
      settingsWereRemoved || cloudMetaWasRemoved
        ? undefined
        : (await browser.storage.local.get(SETTINGS_CLOUD_SYNC_META_KEY))[
            SETTINGS_CLOUD_SYNC_META_KEY
          ]
    const { cloudMeta, writeMeta } = completeStorageMeta(undefined, existingCloudMeta)
    const updates: Record<string, unknown> = {
      [SETTINGS_STORAGE_META_KEY]: serializeSettingsStorageWriteMeta(writeMeta),
    }
    if (settingsWereRemoved || cloudMetaWasRemoved || existingCloudMeta === undefined)
      updates[SETTINGS_CLOUD_SYNC_META_KEY] = serializeSettingsCloudSyncMeta(cloudMeta)

    await browser.storage.local.set(updates)
  }).catch((error) => console.error('[BewlyCat] Failed to rotate settings storage epoch:', error))
}

export function setupSettingsStorageCoordinator() {
  if (initialized) return

  initialized = true
  browser.storage.onChanged.addListener(handleStorageReset)
  onMessage(SETTINGS_STORAGE_READ_MESSAGE, readSettingsWithoutQueue)
  onMessage(SETTINGS_STORAGE_PATCH_MESSAGE, (value) =>
    enqueueSettingsWrite(() => applyPatch(value)),
  )
  onMessage(SETTINGS_STORAGE_IMPORT_MESSAGE, (value) =>
    enqueueSettingsWrite(() => importSettings(value)),
  )
}
