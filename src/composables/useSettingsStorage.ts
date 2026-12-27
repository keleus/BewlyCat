import type { ComputedRef, MaybeRef } from 'vue'
import {
  computed,
  getCurrentScope,
  isProxy,
  onScopeDispose,
  reactive,
  toRaw,
  toValue,
  watch,
} from 'vue'
import browser from 'webextension-polyfill'

import type { StorageRef } from '~/composables/useStorageLocal'
import { isBackgroundUnavailableError, sendMessage } from '~/utils/messaging'
import type {
  SettingsStorageImportRequest,
  SettingsStoragePatchOperation,
  SettingsStoragePatchRequest,
  SettingsStoragePatchResponse,
} from '~/utils/settingsStorageProtocol'
import {
  applySettingsStoragePatch,
  createEmptySettingsStoragePatch,
  createTopLevelSettingsStoragePatch,
  isSettingsStoragePatchEmpty,
  mergeSettingsStoragePatches,
  parseStoredSettings,
  readSettingsStorageMetaHeader,
  SETTINGS_STORAGE_IMPORT_MESSAGE,
  SETTINGS_STORAGE_KEY,
  SETTINGS_STORAGE_META_KEY,
  SETTINGS_STORAGE_PATCH_MESSAGE,
  SETTINGS_STORAGE_READ_MESSAGE,
} from '~/utils/settingsStorageProtocol'

interface UseSettingsStorageOptions<T> {
  onError?: (error: unknown) => void
  onReady?: (value: T) => void
  // 只替换顶层字段。嵌套对象与已缓存的快照共享，迁移时需先拷贝再修改。
  normalize?: (value: T) => void
  debouncedKeys?: ReadonlySet<keyof T>
}

const MAX_MESSAGE_ATTEMPTS = 5
// 后台繁忙时首屏不能一直等待协调器；超时后先渲染本地存储快照。
const INITIAL_READ_FALLBACK_DELAY = 1500

class StaleStorageGenerationError extends Error {}

function cloneValue<T>(value: T): T {
  if (typeof value !== 'object' || value == null) return value

  const normalizedValue = isProxy(value) ? toRaw(value) : value
  try {
    return structuredClone(normalizedValue)
  } catch {
    return JSON.parse(JSON.stringify(normalizedValue)) as T
  }
}

function asRecord(value: object): Record<string, unknown> {
  return value as Record<string, unknown>
}

function storedValueFingerprint(value: unknown) {
  if (value == null) return null

  return typeof value === 'string' ? value : JSON.stringify(value)
}

function isPatchResponse(value: unknown): value is SettingsStoragePatchResponse {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false

  const response = value as Partial<SettingsStoragePatchResponse>
  return (
    typeof response.accepted === 'boolean' &&
    typeof response.epoch === 'string' &&
    response.epoch.length > 0 &&
    Number.isSafeInteger(response.revision) &&
    response.revision! >= 0 &&
    (response.storedValue === undefined || typeof response.storedValue === 'string')
  )
}

export async function importSettingsStorage(
  settings: Record<string, unknown>,
  options: Omit<SettingsStorageImportRequest, 'settings'> = {},
) {
  const response = await sendMessage(SETTINGS_STORAGE_IMPORT_MESSAGE, { settings, ...options })
  if (!isPatchResponse(response) || !response.accepted)
    throw new TypeError('Invalid settings import response')

  return response
}

function waitForRetry(delay: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, delay))
}

function createClientId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()

  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/**
 * Settings-specific storage adapter. All writes are top-level patches serialized
 * by the background coordinator, so stale frames cannot overwrite the full object.
 */
export function useSettingsStorage<T extends object>(
  initialValue: MaybeRef<T>,
  options: UseSettingsStorageOptions<T> = {},
): StorageRef<T> {
  const defaults = cloneValue(toValue(initialValue))
  const state = reactive(cloneValue(defaults)) as T
  // 保持根对象引用稳定；整份导入/重置也只通知实际变化的设置项。
  const data = computed({
    get: () => state,
    set: (value: T | null | undefined) => writeLocalValue(value ?? defaults),
  }) as StorageRef<T>
  const onError = options.onError ?? ((error: unknown) => console.error(error))

  let applyingCanonicalValue = false
  let canonicalValue = asRecord(defaults)
  let currentEpoch = ''
  let canonicalRevision = 0
  let canonicalFingerprint: string | null = null
  // 每个对象字段独立收集 Vue 依赖。拖动滑块时，过滤列表等未改动分支
  // 直接复用上次的 JSON 快照；原地增删、嵌套编辑仍会使相应快照失效。
  const branches = new WeakMap<object, ComputedRef<unknown>>()
  const snapshot = computed(() => {
    const result: Record<string, unknown> = Object.create(null)
    for (const key of Object.keys(state)) {
      const value = asRecord(state)[key]
      if (!value || typeof value !== 'object') {
        result[key] = value
        continue
      }
      let branch = branches.get(value)
      if (!branch) {
        branch = computed(() => JSON.parse(JSON.stringify(value)))
        branches.set(value, branch)
      }
      result[key] = branch.value
    }
    return result
  })
  let observedValue = snapshot.value
  let writeTimer: ReturnType<typeof setTimeout> | undefined
  let queuedPatch = createEmptySettingsStoragePatch()
  let pendingOperations: SettingsStoragePatchOperation[] = []
  let inFlightOperations: SettingsStoragePatchOperation[] | null = null
  const clientId = createClientId()
  let nextOperationId = 1
  let ready = false
  let persistenceReady = false
  let disposed = false
  let storageGeneration = 0
  let readInFlightGeneration: number | null = null

  function updateReactiveValue(value: Record<string, unknown>) {
    const normalizedValue = { ...value }
    // 在普通快照上完成迁移，避免组件看到未迁移值以及迁移产生的中间状态。
    options.normalize?.(normalizedValue as T)
    const patch = createTopLevelSettingsStoragePatch(snapshot.value, normalizedValue)
    if (isSettingsStoragePatchEmpty(patch)) return normalizedValue

    applyingCanonicalValue = true
    try {
      for (const key of patch.remove) Reflect.deleteProperty(state, key)
      for (const [key, next] of Object.entries(patch.set)) asRecord(state)[key] = cloneValue(next)
    } finally {
      applyingCanonicalValue = false
    }
    // 同步监听器也可能修正关联字段，实际应用后的快照才是最终结果。
    return snapshot.value
  }

  function cancelWriteTimer() {
    clearTimeout(writeTimer)
    writeTimer = undefined
  }

  function captureLocalChanges() {
    const nextValue = snapshot.value
    if (observedValue === nextValue) return
    const patch = createTopLevelSettingsStoragePatch(observedValue, nextValue)
    observedValue = nextValue
    if (isSettingsStoragePatchEmpty(patch)) return
    queuedPatch = mergeSettingsStoragePatches(queuedPatch, patch)

    // 只延后连续调整的持久化；界面和页面注入仍即时预览。普通修改会一起立即提交。
    cancelWriteTimer()
    const debouncedKeys = options.debouncedKeys
    if (
      debouncedKeys &&
      !queuedPatch.remove.length &&
      Object.keys(queuedPatch.set).every((key) => debouncedKeys.has(key as keyof T))
    ) {
      writeTimer = setTimeout(() => {
        writeTimer = undefined
        void flushQueuedPatch()
      }, 150)
    }
  }

  const renderCanonicalValue = () => {
    // 后台结果可能早于本轮 watch 执行，先保留尚未进入补丁队列的本地修改。
    if (!disposed) captureLocalChanges()
    let nextValue = canonicalValue
    if (inFlightOperations) {
      for (const operation of inFlightOperations)
        nextValue = applySettingsStoragePatch(nextValue, operation.patch)
    }
    for (const operation of pendingOperations)
      nextValue = applySettingsStoragePatch(nextValue, operation.patch)
    if (!isSettingsStoragePatchEmpty(queuedPatch))
      nextValue = applySettingsStoragePatch(nextValue, queuedPatch)
    const normalizedValue = updateReactiveValue(nextValue)
    const derivedPatch = createTopLevelSettingsStoragePatch(nextValue, normalizedValue)
    observedValue = snapshot.value
    if (!isSettingsStoragePatchEmpty(derivedPatch))
      queuedPatch = mergeSettingsStoragePatches(queuedPatch, derivedPatch)
  }

  const applyCanonicalValue = (storedValue: unknown, revision: number, force = false) => {
    const normalizedRevision = Number.isSafeInteger(revision) && revision >= 0 ? revision : 0
    const fingerprint = storedValueFingerprint(storedValue)
    if (!force && normalizedRevision < canonicalRevision) return false
    if (!force && normalizedRevision === canonicalRevision && fingerprint === canonicalFingerprint)
      return false

    canonicalRevision = normalizedRevision
    canonicalFingerprint = fingerprint
    canonicalValue = {
      ...asRecord(defaults),
      ...parseStoredSettings(storedValue),
    }
    renderCanonicalValue()
    return true
  }

  const resetStorageGeneration = (epoch: string, renderDefaults = true) => {
    storageGeneration++
    currentEpoch = epoch
    canonicalRevision = 0
    canonicalFingerprint = null
    canonicalValue = asRecord(defaults)
    queuedPatch = createEmptySettingsStoragePatch()
    pendingOperations = []
    inFlightOperations = null
    // 存储被清空或替换时，旧 epoch 中尚未批处理的修改也必须一起丢弃。
    cancelWriteTimer()
    observedValue = snapshot.value
    persistenceReady = epoch.length > 0
    if (renderDefaults) renderCanonicalValue()
  }

  const sendWithRetry = async <R>(
    type: string,
    payload: unknown,
    generation: number,
  ): Promise<R> => {
    let lastError: unknown

    for (let attempt = 0; attempt < MAX_MESSAGE_ATTEMPTS; attempt++) {
      if (generation !== storageGeneration) throw new StaleStorageGenerationError()

      try {
        const response = (await sendMessage(type, payload)) as R
        if (generation !== storageGeneration) throw new StaleStorageGenerationError()
        return response
      } catch (error) {
        if (error instanceof StaleStorageGenerationError) throw error

        lastError = error
        if (isBackgroundUnavailableError(error) || attempt === MAX_MESSAGE_ATTEMPTS - 1) break
        await waitForRetry(100 * 2 ** attempt)
      }
    }

    throw lastError
  }

  const flushQueuedPatch = async () => {
    // scope 结束后仍排空此前捕获的补丁，但不再接收新的本地修改。
    if (
      !ready ||
      !persistenceReady ||
      writeTimer !== undefined ||
      inFlightOperations ||
      (pendingOperations.length === 0 && isSettingsStoragePatchEmpty(queuedPatch))
    )
      return

    const operations = [...pendingOperations]
    pendingOperations = []
    if (!isSettingsStoragePatchEmpty(queuedPatch)) {
      operations.push({
        operationId: nextOperationId++,
        patch: queuedPatch,
      })
      queuedPatch = createEmptySettingsStoragePatch()
    }
    const generation = storageGeneration
    inFlightOperations = operations
    const request: SettingsStoragePatchRequest =
      operations.length === 1
        ? {
            clientId,
            epoch: currentEpoch,
            operationId: operations[0].operationId,
            patch: operations[0].patch,
          }
        : {
            clientId,
            epoch: currentEpoch,
            operations,
          }

    try {
      const response = await sendWithRetry<SettingsStoragePatchResponse>(
        SETTINGS_STORAGE_PATCH_MESSAGE,
        request,
        generation,
      )
      if (inFlightOperations !== operations) return
      if (!isPatchResponse(response)) throw new TypeError('Invalid settings storage response')
      if (generation !== storageGeneration) return
      if (!response.accepted || response.epoch !== currentEpoch) {
        resetStorageGeneration(response.epoch, false)
        persistenceReady = true
        applyCanonicalValue(response.storedValue, response.revision, true)
        void flushQueuedPatch()
        return
      }

      inFlightOperations = null
      // onChanged 可能已收到相同或更新的版本，此时仍需去掉在途补丁的覆盖。
      if (!applyCanonicalValue(response.storedValue, response.revision)) renderCanonicalValue()
      void flushQueuedPatch()
    } catch (error) {
      if (inFlightOperations !== operations) return
      if (error instanceof StaleStorageGenerationError || generation !== storageGeneration) return

      pendingOperations = [...operations, ...pendingOperations]
      inFlightOperations = null
      renderCanonicalValue()
      onError(error)
    }
  }

  function writeLocalValue(value: T) {
    if (disposed || applyingCanonicalValue) return

    if (value === state && observedValue === snapshot.value) return
    updateReactiveValue(value === state ? snapshot.value : asRecord(cloneValue(value)))
    captureLocalChanges()
    void flushQueuedPatch()
  }

  watch(
    snapshot,
    () => writeLocalValue(state),
    // Vue 合并同一轮数组操作和多字段修改；界面状态仍同步更新。
    { flush: 'pre' },
  )

  const markReady = () => {
    if (ready) return

    ready = true
    options.onReady?.(data.value)
    void flushQueuedPatch()
  }

  // 直接读取 storage.local 不经过后台 service worker，多标签页同时恢复导致
  // 后台排队时仍能按时挂载；协调器结果稍后到达时按 revision 正常覆盖。
  const applyLocalSnapshot = async (generation: number) => {
    if (ready) return

    try {
      const stored = await browser.storage.local.get([
        SETTINGS_STORAGE_KEY,
        SETTINGS_STORAGE_META_KEY,
      ])
      if (ready || disposed || generation !== storageGeneration) return

      const meta = readSettingsStorageMetaHeader(stored[SETTINGS_STORAGE_META_KEY])
      if (meta.epoch && !currentEpoch) currentEpoch = meta.epoch
      const sameEpoch = !meta.epoch || meta.epoch === currentEpoch
      // 缺少 epoch 时只渲染，写入仍等协调器补全元数据后再提交。
      if (meta.epoch && sameEpoch) persistenceReady = true
      if (sameEpoch && stored[SETTINGS_STORAGE_KEY] != null)
        applyCanonicalValue(stored[SETTINGS_STORAGE_KEY], meta.revision)
      markReady()
    } catch (error) {
      onError(error)
    }
  }

  const refreshCanonicalValue = async (markReadyWhenFinished = false) => {
    const generation = storageGeneration
    if (readInFlightGeneration === generation) return

    readInFlightGeneration = generation
    const fallbackTimer = markReadyWhenFinished
      ? setTimeout(() => void applyLocalSnapshot(generation), INITIAL_READ_FALLBACK_DELAY)
      : undefined
    try {
      const response = await sendWithRetry<SettingsStoragePatchResponse>(
        SETTINGS_STORAGE_READ_MESSAGE,
        undefined,
        generation,
      )
      if (!isPatchResponse(response)) throw new TypeError('Invalid settings storage response')
      if (generation !== storageGeneration) return

      const epochChanged = currentEpoch.length > 0 && response.epoch !== currentEpoch
      if (epochChanged) resetStorageGeneration(response.epoch, false)
      else currentEpoch = response.epoch

      persistenceReady = true
      applyCanonicalValue(response.storedValue, response.revision, epochChanged)
      void flushQueuedPatch()
    } catch (error) {
      if (!(error instanceof StaleStorageGenerationError)) {
        onError(error)
        // 后台不可达时也用本地快照挂载，避免以默认设置渲染。
        if (markReadyWhenFinished) await applyLocalSnapshot(generation)
      }
    } finally {
      clearTimeout(fallbackTimer)
      if (readInFlightGeneration === generation) readInFlightGeneration = null
      if (markReadyWhenFinished) markReady()
    }
  }

  const onStorageChanged = (
    changes: Record<string, browser.Storage.StorageChange>,
    areaName: string,
  ) => {
    if (areaName !== 'local') return

    const settingsChange = changes[SETTINGS_STORAGE_KEY]
    const metaChange = changes[SETTINGS_STORAGE_META_KEY]
    const metaWasRemoved = metaChange?.oldValue != null && metaChange.newValue == null
    if (metaWasRemoved) {
      resetStorageGeneration('')
      void refreshCanonicalValue()
      return
    }

    const meta = metaChange ? readSettingsStorageMetaHeader(metaChange.newValue) : null
    const epochChanged = Boolean(meta?.epoch && currentEpoch && meta.epoch !== currentEpoch)
    if (epochChanged) resetStorageGeneration(meta!.epoch, !settingsChange)
    else if (meta?.epoch && !currentEpoch) currentEpoch = meta.epoch

    if (!settingsChange) {
      if (meta?.epoch && (epochChanged || !canonicalFingerprint)) void refreshCanonicalValue()
      return
    }

    persistenceReady = true
    applyCanonicalValue(settingsChange.newValue, meta?.revision ?? canonicalRevision, epochChanged)
    void flushQueuedPatch()
  }

  function flushBeforeLeave(event?: Event) {
    writeLocalValue(state)
    cancelWriteTimer()
    // pagehide 后当前上下文可能直接销毁，不能等上一笔回执才发送最后一次修改。
    // 保留尚未确认操作的原 operationId，让后台按原编号跳过已处理项，避免重放旧字段覆盖其他标签页。
    if (
      event?.type === 'pagehide' &&
      inFlightOperations &&
      (pendingOperations.length > 0 || !isSettingsStoragePatchEmpty(queuedPatch))
    ) {
      pendingOperations = [...inFlightOperations, ...pendingOperations]
      inFlightOperations = null
    }
    void flushQueuedPatch()
  }
  function onVisibilityChange() {
    if (document.hidden) flushBeforeLeave()
  }

  browser.storage.onChanged.addListener(onStorageChanged)
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flushBeforeLeave)
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
  if (getCurrentScope()) {
    onScopeDispose(() => {
      flushBeforeLeave()
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', flushBeforeLeave)
        document.removeEventListener('visibilitychange', onVisibilityChange)
      }
      disposed = true
      browser.storage.onChanged.removeListener(onStorageChanged)
    })
  }

  void refreshCanonicalValue(true)

  return data
}
