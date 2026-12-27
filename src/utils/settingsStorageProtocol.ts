import type { LocalWallpaperUpdate } from './localWallpaperStorage'
import type { SettingsCloudSyncVersion } from './settingsCloudSyncProtocol'
import {
  isSettingsCloudSyncField,
  normalizeSettingsCloudSyncVersion,
} from './settingsCloudSyncProtocol'

export const SETTINGS_STORAGE_KEY = 'settings'
export const SETTINGS_STORAGE_META_KEY = 'settingsWriteMeta:v1'
export const SETTINGS_CLOUD_SYNC_META_KEY = 'settingsCloudSyncMeta:v1'
export const SETTINGS_STORAGE_READ_MESSAGE = 'readSettingsStorage'
export const SETTINGS_STORAGE_PATCH_MESSAGE = 'patchSettingsStorage'
export const SETTINGS_STORAGE_IMPORT_MESSAGE = 'importSettingsStorage'
export const SETTINGS_STORAGE_META_FORMAT_VERSION = 2
export const SETTINGS_STORAGE_RECENT_CLIENT_LIMIT = 64

export interface SettingsStoragePatchOperation {
  operationId: number
  patch: SettingsStoragePatch
}

export type SettingsStoragePatchRequest =
  | {
      clientId: string
      epoch: string
      operationId: number
      patch: SettingsStoragePatch
    }
  | {
      clientId: string
      epoch: string
      operations: SettingsStoragePatchOperation[]
    }

export interface NormalizedSettingsStoragePatchRequest {
  clientId: string
  epoch: string
  operations: SettingsStoragePatchOperation[]
}

export interface SettingsStoragePatch {
  set: Record<string, unknown>
  remove: string[]
}

export interface SettingsStoragePatchResponse {
  accepted: boolean
  epoch: string
  revision: number
  storedValue?: string
}

export interface SettingsStorageImportRequest {
  settings: Record<string, unknown>
  /** 仅携带本次导入涉及的对象模板，供首次写入或旧版缺字段时补齐。 */
  defaults?: Record<string, unknown>
  wallpapers?: LocalWallpaperUpdate
}

export interface SettingsStorageWriteMetaHeader {
  epoch: string
  revision: number
}

/**
 * Lightweight local write-coordination metadata stored in `settingsWriteMeta:v1`.
 * Cloud sync Lamport versions live in `settingsCloudSyncMeta:v1` so frequent
 * tab reads and local-only runtime writes never serialize or broadcast the full
 * field-version table.
 */
export interface SettingsStorageWriteMeta extends SettingsStorageWriteMetaHeader {
  /** Highest applied `operationId` per recently active `clientId` (bounded LRU). */
  clientOperations: Record<string, number>
}

export interface CompactSettingsStorageWriteMeta {
  v: typeof SETTINGS_STORAGE_META_FORMAT_VERSION
  e: string
  r: number
  co: Record<string, number>
}

export interface SettingsCloudSyncMeta {
  cloudClock: number
  cloudSyncInitialized: boolean
  deviceId: string
  fieldVersions: Record<string, SettingsCloudSyncVersion>
}

export type CompactSettingsCloudSyncFieldVersion = number | [counter: number, deviceIndex: number]

export interface CompactSettingsCloudSyncMeta {
  v: typeof SETTINGS_STORAGE_META_FORMAT_VERSION
  cc: number
  ci: boolean
  /** Deduplicated device table; index 0 is always this device's own `deviceId`. */
  d: string[]
  /**
   * Per-field Lamport version:
   * - `number`: `{ counter, deviceId: d[0] }` (own device)
   * - `[counter, deviceIndex]`: `{ counter, deviceId: d[deviceIndex] }`
   */
  fv: Record<string, CompactSettingsCloudSyncFieldVersion>
}

interface LegacySettingsStorageWriteMeta {
  cloudClock?: unknown
  cloudSyncInitialized?: unknown
  deviceId?: unknown
  epoch?: unknown
  fieldVersions?: unknown
  recentOperationIds?: unknown
  revision?: unknown
}

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function hasOwn(record: Record<string, unknown>, key: string) {
  return Object.prototype.hasOwnProperty.call(record, key)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function isValidStorageId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 100
}

function isValidClientId(clientId: string) {
  return clientId.length > 0 && clientId.length <= 100 && !BLOCKED_KEYS.has(clientId)
}

function sortObjectKeys(_key: string, value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value

  const record = value as Record<string, unknown>
  return Object.fromEntries(
    Object.keys(record)
      .sort()
      .map((key) => [key, record[key]]),
  )
}

function valuesEqual(left: unknown, right: unknown) {
  if (Object.is(left, right)) return true

  // chrome.storage 读回的对象键按字母序排列，键顺序不同不算修改，否则规范化结果和云端回写会互相覆盖。
  try {
    // 常见的同序快照可走原生序列化，避免对大型规则列表逐项排序和重建对象。
    if (JSON.stringify(left) === JSON.stringify(right)) return true
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
    return JSON.stringify(left, sortObjectKeys) === JSON.stringify(right, sortObjectKeys)
  } catch {
    return false
  }
}

export function createEmptySettingsStoragePatch(): SettingsStoragePatch {
  return { set: {}, remove: [] }
}

export function isSettingsStoragePatchEmpty(patch: SettingsStoragePatch) {
  return patch.remove.length === 0 && Object.keys(patch.set).length === 0
}

export function createTopLevelSettingsStoragePatch(
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
): SettingsStoragePatch {
  const patch = createEmptySettingsStoragePatch()
  for (const key of Object.keys(previous)) {
    if (!hasOwn(next, key) && !BLOCKED_KEYS.has(key)) patch.remove.push(key)
  }
  for (const key of Object.keys(next)) {
    if (Object.is(previous[key], next[key]) && hasOwn(previous, key)) continue
    if (BLOCKED_KEYS.has(key)) continue
    if (!hasOwn(previous, key) || !valuesEqual(previous[key], next[key])) patch.set[key] = next[key]
  }

  return patch
}

/** Combines patches in application order; values from `next` win. */
export function mergeSettingsStoragePatches(
  previous: SettingsStoragePatch,
  next: SettingsStoragePatch,
): SettingsStoragePatch {
  const mergedSet = { ...previous.set }
  const mergedRemove = new Set(previous.remove)

  for (const key of next.remove) {
    if (BLOCKED_KEYS.has(key)) continue

    Reflect.deleteProperty(mergedSet, key)
    mergedRemove.add(key)
  }

  for (const [key, value] of Object.entries(next.set)) {
    if (BLOCKED_KEYS.has(key)) continue

    mergedRemove.delete(key)
    mergedSet[key] = value
  }

  return {
    set: mergedSet,
    remove: [...mergedRemove],
  }
}

export function applySettingsStoragePatch(
  value: Record<string, unknown>,
  patch: SettingsStoragePatch,
): Record<string, unknown> {
  const nextValue = { ...value }

  for (const key of patch.remove) {
    if (!BLOCKED_KEYS.has(key)) Reflect.deleteProperty(nextValue, key)
  }

  for (const [key, next] of Object.entries(patch.set)) {
    if (!BLOCKED_KEYS.has(key)) nextValue[key] = next
  }

  return nextValue
}

export function parseStoredSettings(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      return parseStoredSettings(JSON.parse(value))
    } catch {
      return {}
    }
  }

  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}

  return value as Record<string, unknown>
}

export function normalizeSettingsStoragePatch(value: unknown): SettingsStoragePatch | null {
  if (!isPlainObject(value)) return null

  const candidate = value as Partial<SettingsStoragePatch>
  if (
    !candidate.set ||
    typeof candidate.set !== 'object' ||
    Array.isArray(candidate.set) ||
    !Array.isArray(candidate.remove)
  )
    return null

  const patch = createEmptySettingsStoragePatch()
  for (const [key, next] of Object.entries(candidate.set)) {
    if (!BLOCKED_KEYS.has(key)) patch.set[key] = next
  }
  for (const key of candidate.remove) {
    if (typeof key === 'string' && !BLOCKED_KEYS.has(key)) patch.remove.push(key)
  }

  return patch
}

export function normalizeSettingsStorageImportRequest(
  value: unknown,
): SettingsStorageImportRequest | null {
  if (!isPlainObject(value)) return null

  const candidate = value as Partial<SettingsStorageImportRequest>
  if (
    !candidate.settings ||
    typeof candidate.settings !== 'object' ||
    Array.isArray(candidate.settings)
  )
    return null

  const settings: Record<string, unknown> = {}
  for (const [key, next] of Object.entries(candidate.settings)) {
    if (!BLOCKED_KEYS.has(key)) settings[key] = next
  }

  if (Object.keys(settings).length === 0) return null
  if (candidate.defaults !== undefined && !isPlainObject(candidate.defaults)) return null
  const wallpapers = candidate.wallpapers
  if (
    wallpapers !== undefined &&
    (!Array.isArray(wallpapers?.images) || !isPlainObject(wallpapers.slots))
  )
    return null
  return { settings, defaults: candidate.defaults, wallpapers }
}

/** 只合并显式导入的叶子。数组（包括空数组）是完整列表，不能按下标合并。 */
export function mergeImportedSettings(
  current: Record<string, unknown>,
  imported: Record<string, unknown>,
  defaults: Record<string, unknown> = {},
): Record<string, unknown> {
  const result = { ...current }
  for (const [key, value] of Object.entries(imported)) {
    if (BLOCKED_KEYS.has(key)) continue
    if (!isPlainObject(value)) {
      result[key] = value
      continue
    }
    const template = isPlainObject(defaults[key]) ? defaults[key] : {}
    // 已有对象可能有意省略可选字段。只在整个分支尚未落盘时使用默认模板。
    const existing = isPlainObject(current[key]) ? current[key] : template
    result[key] = mergeImportedSettings(existing, value, template)
  }
  return result
}

function normalizeSettingsStoragePatchOperation(
  value: unknown,
): SettingsStoragePatchOperation | null {
  if (!isPlainObject(value)) return null

  const candidate = value as Partial<SettingsStoragePatchOperation>
  const patch = normalizeSettingsStoragePatch(candidate.patch)
  if (!patch || !Number.isSafeInteger(candidate.operationId) || candidate.operationId! < 1) {
    return null
  }

  return {
    operationId: candidate.operationId!,
    patch,
  }
}

export function normalizeSettingsStoragePatchRequest(
  value: unknown,
): NormalizedSettingsStoragePatchRequest | null {
  if (!isPlainObject(value)) return null

  const candidate = value as {
    clientId?: unknown
    epoch?: unknown
    operationId?: unknown
    patch?: unknown
    operations?: unknown
  }
  if (
    typeof candidate.clientId !== 'string' ||
    !isValidClientId(candidate.clientId) ||
    !isValidStorageId(candidate.epoch)
  ) {
    return null
  }

  if (Array.isArray(candidate.operations)) {
    if (candidate.operations.length === 0) return null

    const operations: SettingsStoragePatchOperation[] = []
    let previousOperationId = 0
    for (const rawOperation of candidate.operations) {
      const operation = normalizeSettingsStoragePatchOperation(rawOperation)
      if (!operation || operation.operationId <= previousOperationId) return null
      previousOperationId = operation.operationId
      operations.push(operation)
    }

    return {
      clientId: candidate.clientId,
      epoch: candidate.epoch,
      operations,
    }
  }

  const singleOperation = normalizeSettingsStoragePatchOperation({
    operationId: candidate.operationId,
    patch: candidate.patch,
  })
  if (!singleOperation) return null

  return {
    clientId: candidate.clientId,
    epoch: candidate.epoch,
    operations: [singleOperation],
  }
}

function trimClientOperations(operations: Record<string, number>) {
  const entries = Object.entries(operations).slice(-SETTINGS_STORAGE_RECENT_CLIENT_LIMIT)
  return Object.fromEntries(entries)
}

function recordClientOperationInPlace(
  operations: Record<string, number>,
  clientId: string,
  operationId: number,
) {
  if (!isValidClientId(clientId) || !Number.isSafeInteger(operationId) || operationId < 1) return

  const previous = operations[clientId] ?? 0
  const next = Math.max(previous, operationId)
  // Refresh insertion order so active clients stay at the tail of the bounded LRU.
  Reflect.deleteProperty(operations, clientId)
  operations[clientId] = next
}

/** O(1) header reader for content scripts and fast-path coordinator reads. */
export function readSettingsStorageMetaHeader(value: unknown): SettingsStorageWriteMetaHeader {
  if (!isPlainObject(value)) return { epoch: '', revision: 0 }

  if (value.v === SETTINGS_STORAGE_META_FORMAT_VERSION) {
    return {
      epoch: typeof value.e === 'string' && value.e.length <= 100 ? value.e : '',
      revision: Number.isSafeInteger(value.r) && (value.r as number) >= 0 ? (value.r as number) : 0,
    }
  }

  return {
    epoch: typeof value.epoch === 'string' && value.epoch.length <= 100 ? value.epoch : '',
    revision:
      Number.isSafeInteger(value.revision) && (value.revision as number) >= 0
        ? (value.revision as number)
        : 0,
  }
}

export function hasLegacyCloudSyncMeta(value: unknown) {
  if (!isPlainObject(value)) return false
  return (
    hasOwn(value, 'fieldVersions') ||
    hasOwn(value, 'cloudClock') ||
    hasOwn(value, 'cloudSyncInitialized') ||
    hasOwn(value, 'deviceId')
  )
}

export function isCompactSettingsStorageWriteMeta(
  value: unknown,
): value is CompactSettingsStorageWriteMeta {
  if (!isPlainObject(value)) return false
  if (
    value.v !== SETTINGS_STORAGE_META_FORMAT_VERSION ||
    !isValidStorageId(value.e) ||
    !Number.isSafeInteger(value.r) ||
    (value.r as number) < 0 ||
    !isPlainObject(value.co)
  ) {
    return false
  }
  if (hasLegacyCloudSyncMeta(value) || hasOwn(value, 'recentOperationIds')) return false

  const entries = Object.entries(value.co)
  if (entries.length > SETTINGS_STORAGE_RECENT_CLIENT_LIMIT) return false
  return entries.every(
    ([clientId, operationId]) =>
      isValidClientId(clientId) &&
      typeof operationId === 'number' &&
      Number.isSafeInteger(operationId) &&
      operationId >= 1,
  )
}

export function normalizeSettingsStorageWriteMeta(value: unknown): SettingsStorageWriteMeta {
  if (!isPlainObject(value)) {
    return {
      clientOperations: {},
      epoch: '',
      revision: 0,
    }
  }

  const header = readSettingsStorageMetaHeader(value)
  const clientOperations: Record<string, number> = {}

  if (isPlainObject(value.co)) {
    for (const [clientId, operationId] of Object.entries(value.co)) {
      if (typeof operationId === 'number')
        recordClientOperationInPlace(clientOperations, clientId, operationId)
    }
  }

  const legacy = value as LegacySettingsStorageWriteMeta
  if (Array.isArray(legacy.recentOperationIds)) {
    for (const entry of legacy.recentOperationIds) {
      if (typeof entry !== 'string') continue
      const separatorIndex = entry.lastIndexOf(':')
      if (separatorIndex <= 0) continue

      const clientId = entry.slice(0, separatorIndex)
      const rawOperationId = entry.slice(separatorIndex + 1)
      if (!/^[1-9]\d*$/.test(rawOperationId)) continue
      recordClientOperationInPlace(clientOperations, clientId, Number(rawOperationId))
    }
  }

  return {
    clientOperations: trimClientOperations(clientOperations),
    epoch: header.epoch,
    revision: header.revision,
  }
}

export function recordSettingsStorageClientOperation(
  meta: SettingsStorageWriteMeta,
  clientId: string,
  operationId: number,
) {
  recordClientOperationInPlace(meta.clientOperations, clientId, operationId)
  meta.clientOperations = trimClientOperations(meta.clientOperations)
}

export function isSettingsStorageOperationProcessed(
  meta: SettingsStorageWriteMeta,
  clientId: string,
  operationId: number,
) {
  const lastOperationId = meta.clientOperations[clientId]
  return typeof lastOperationId === 'number' && operationId <= lastOperationId
}

export function serializeSettingsStorageWriteMeta(
  meta: SettingsStorageWriteMeta,
): CompactSettingsStorageWriteMeta {
  return {
    v: SETTINGS_STORAGE_META_FORMAT_VERSION,
    e: meta.epoch,
    r: meta.revision,
    co: trimClientOperations(meta.clientOperations),
  }
}

export function isCompactSettingsCloudSyncMeta(
  value: unknown,
): value is CompactSettingsCloudSyncMeta {
  if (!isPlainObject(value)) return false
  if (
    value.v !== SETTINGS_STORAGE_META_FORMAT_VERSION ||
    !Number.isSafeInteger(value.cc) ||
    (value.cc as number) < 0 ||
    typeof value.ci !== 'boolean' ||
    !Array.isArray(value.d) ||
    value.d.length === 0 ||
    !isPlainObject(value.fv)
  ) {
    return false
  }

  for (const deviceId of value.d) {
    if (!isValidStorageId(deviceId)) return false
  }

  for (const [field, entry] of Object.entries(value.fv)) {
    if (!isSettingsCloudSyncField(field)) return false
    if (typeof entry === 'number') {
      if (!Number.isSafeInteger(entry) || entry < 1) return false
      continue
    }
    if (!Array.isArray(entry) || entry.length !== 2) return false
    const [counter, deviceIndex] = entry
    if (
      !Number.isSafeInteger(counter) ||
      counter < 1 ||
      !Number.isSafeInteger(deviceIndex) ||
      deviceIndex < 0 ||
      deviceIndex >= value.d.length
    ) {
      return false
    }
  }

  return true
}

/**
 * Normalizes cloud-sync metadata from either the compact `v2` representation
 * (`settingsCloudSyncMeta:v1`) or the legacy combined `settingsWriteMeta:v1`
 * object during lossless upgrade migration.
 */
export function normalizeSettingsCloudSyncMeta(value: unknown): SettingsCloudSyncMeta {
  if (!isPlainObject(value)) {
    return {
      cloudClock: 0,
      cloudSyncInitialized: false,
      deviceId: '',
      fieldVersions: {},
    }
  }

  const fieldVersions: Record<string, SettingsCloudSyncVersion> = {}

  if (value.v === SETTINGS_STORAGE_META_FORMAT_VERSION) {
    // Preserve array indices even if an entry is malformed so deviceIndex never shifts.
    const devices = Array.isArray(value.d)
      ? value.d.map((deviceId) => (isValidStorageId(deviceId) ? deviceId : ''))
      : []
    const ownDeviceId = devices[0] ?? ''

    if (isPlainObject(value.fv) && devices.length > 0) {
      for (const [field, rawVersion] of Object.entries(value.fv)) {
        if (!isSettingsCloudSyncField(field)) continue

        if (typeof rawVersion === 'number') {
          if (Number.isSafeInteger(rawVersion) && rawVersion >= 1 && ownDeviceId)
            fieldVersions[field] = { counter: rawVersion, deviceId: ownDeviceId }
          continue
        }

        if (Array.isArray(rawVersion) && rawVersion.length === 2) {
          const [counter, deviceIndex] = rawVersion
          if (
            Number.isSafeInteger(counter) &&
            counter >= 1 &&
            Number.isSafeInteger(deviceIndex) &&
            deviceIndex >= 0 &&
            deviceIndex < devices.length &&
            devices[deviceIndex]
          ) {
            fieldVersions[field] = { counter, deviceId: devices[deviceIndex] }
          }
        }
      }
    }

    let cloudClock =
      Number.isSafeInteger(value.cc) && (value.cc as number) >= 0 ? (value.cc as number) : 0
    for (const version of Object.values(fieldVersions))
      cloudClock = Math.max(cloudClock, version.counter)

    return {
      cloudClock,
      cloudSyncInitialized: value.ci === true,
      deviceId: ownDeviceId,
      fieldVersions,
    }
  }

  const legacy = value as LegacySettingsStorageWriteMeta
  if (isPlainObject(legacy.fieldVersions)) {
    for (const [field, rawVersion] of Object.entries(legacy.fieldVersions)) {
      const version = normalizeSettingsCloudSyncVersion(rawVersion)
      if (version && isSettingsCloudSyncField(field)) fieldVersions[field] = version
    }
  }

  let cloudClock =
    Number.isSafeInteger(legacy.cloudClock) && (legacy.cloudClock as number) >= 0
      ? (legacy.cloudClock as number)
      : 0
  for (const version of Object.values(fieldVersions))
    cloudClock = Math.max(cloudClock, version.counter)

  return {
    cloudClock,
    cloudSyncInitialized: legacy.cloudSyncInitialized === true,
    deviceId: isValidStorageId(legacy.deviceId) ? legacy.deviceId : '',
    fieldVersions,
  }
}

/**
 * Serializes cloud-sync metadata into a compact canonical form:
 * - Own `deviceId` sits at `d[0]`, allowing local-device versions to store
 *   a bare counter integer instead of repeating the 36-byte UUID per field.
 * - Unreferenced historical device IDs and non-syncable fields are pruned.
 */
export function serializeSettingsCloudSyncMeta(
  meta: SettingsCloudSyncMeta,
): CompactSettingsCloudSyncMeta {
  const validEntries = Object.entries(meta.fieldVersions)
    .filter(([field]) => isSettingsCloudSyncField(field))
    .sort(([left], [right]) => left.localeCompare(right))

  const otherDeviceIds = new Set<string>()
  for (const [, version] of validEntries) {
    if (version.deviceId !== meta.deviceId && isValidStorageId(version.deviceId))
      otherDeviceIds.add(version.deviceId)
  }

  const devices = [
    ...(isValidStorageId(meta.deviceId) ? [meta.deviceId] : []),
    ...[...otherDeviceIds].sort(),
  ]
  const deviceIndexMap = new Map(devices.map((deviceId, index) => [deviceId, index]))

  const fv: Record<string, CompactSettingsCloudSyncFieldVersion> = {}
  for (const [field, version] of validEntries) {
    const deviceIndex = deviceIndexMap.get(version.deviceId)
    if (deviceIndex === undefined) continue
    fv[field] = deviceIndex === 0 ? version.counter : [version.counter, deviceIndex]
  }

  return {
    v: SETTINGS_STORAGE_META_FORMAT_VERSION,
    cc: meta.cloudClock,
    ci: meta.cloudSyncInitialized,
    d: devices,
    fv,
  }
}
