import browser from 'webextension-polyfill'

import {
  BUILTIN_APPLE_FLAT_THEME_ID,
  BUILTIN_CLASSIC_THEME_ID,
  getBuiltinTheme,
  isBuiltinThemeId,
} from '~/theme/builtin'
import type { ThemeError, ThemeV1 } from '~/theme/core'
import {
  checkThemeReadability,
  compareSemver,
  isHexColor,
  normalizeHexColor,
  readPackage,
  sanitizeControlValues,
  serializeThemeCanonical,
  validateTheme,
} from '~/theme/core'
import type {
  InstalledThemeSummary,
  ThemeActivateRequest,
  ThemeClearOverridesRequest,
  ThemeImportConflictInfo,
  ThemeInspectImportRequest,
  ThemeInspectImportResponse,
  ThemeInstallRequest,
  ThemePackLibrarySnapshot,
  ThemePackMutationResponse,
  ThemePackState,
  ThemeRecordOverrides,
  ThemeRemoveRequest,
  ThemeUpdateOverridesRequest,
} from '~/theme/protocol'
import {
  base64ToUint8Array,
  createDefaultThemeOverrides,
  getThemePackRecordStorageKey,
  THEME_PACK_ACTIVATE_MESSAGE,
  THEME_PACK_CLEAR_OVERRIDES_MESSAGE,
  THEME_PACK_GET_STATE_MESSAGE,
  THEME_PACK_INSPECT_IMPORT_MESSAGE,
  THEME_PACK_INSTALL_MESSAGE,
  THEME_PACK_REMOVE_MESSAGE,
  THEME_PACK_RESET_DEFAULT_MESSAGE,
  THEME_PACK_STATE_STORAGE_KEY,
  THEME_PACK_UNDO_MESSAGE,
  THEME_PACK_UPDATE_OVERRIDES_MESSAGE,
} from '~/theme/protocol'
import { onMessage } from '~/utils/messaging'
import { parseStoredSettings } from '~/utils/settingsStorageProtocol'

let initialized = false
let writeQueue: Promise<void> = Promise.resolve()

function enqueueThemeWrite<T>(operation: () => Promise<T>): Promise<T> {
  const result = writeQueue.then(operation, operation)
  writeQueue = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

function createRecordId(): string {
  if (typeof crypto.randomUUID === 'function') return `ext-${crypto.randomUUID()}`
  return `ext-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** 计算主题内容的轻量确定性哈希（FNV-1a 双 32 位拼接），用于去重与更新检测。 */
function computeThemeContentHash(theme: ThemeV1): string {
  const canonical = serializeThemeCanonical(theme)
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < canonical.length; i++) {
    const code = canonical.charCodeAt(i)
    h1 ^= code
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= code + ((i & 0xff) << 1)
    h2 = Math.imul(h2, 0x85ebca6b)
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`
}

function isValidThemePackState(value: unknown): value is ThemePackState {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return (
    candidate.version === 1 &&
    typeof candidate.revision === 'number' &&
    Number.isInteger(candidate.revision) &&
    candidate.revision >= 0 &&
    typeof candidate.activeRecordId === 'string' &&
    (candidate.previousRecordId === null || typeof candidate.previousRecordId === 'string') &&
    Array.isArray(candidate.records) &&
    typeof candidate.overrides === 'object' &&
    candidate.overrides !== null
  )
}

function normalizeOverridesMap(raw: Record<string, unknown>): Record<string, ThemeRecordOverrides> {
  const normalized: Record<string, ThemeRecordOverrides> = {}
  for (const [recordId, entry] of Object.entries(raw)) {
    if (typeof entry !== 'object' || entry === null) continue
    const obj = entry as Record<string, unknown>
    const accentOverride =
      typeof obj.accentOverride === 'string' && isHexColor(obj.accentOverride)
        ? normalizeHexColor(obj.accentOverride)
        : undefined
    const useThemeWallpaperOverlay =
      typeof obj.useThemeWallpaperOverlay === 'boolean' ? obj.useThemeWallpaperOverlay : true
    const useThemeBilibiliStyles =
      typeof obj.useThemeBilibiliStyles === 'boolean' ? obj.useThemeBilibiliStyles : true
    const controlValues =
      typeof obj.controlValues === 'object' &&
      obj.controlValues !== null &&
      !Array.isArray(obj.controlValues)
        ? { ...(obj.controlValues as Record<string, number | string | boolean>) }
        : {}
    normalized[recordId] = {
      ...(accentOverride ? { accentOverride } : {}),
      useThemeWallpaperOverlay,
      useThemeBilibiliStyles,
      controlValues,
    }
  }
  return normalized
}

/** 首次升级到主题包架构时，无损迁移旧版外观设置中的风格、强调色、模糊、深色底色和顶栏偏好。 */
async function buildInitialThemePackStateFromLegacy(): Promise<ThemePackState> {
  const state: ThemePackState = {
    version: 1,
    revision: 1,
    activeRecordId: BUILTIN_CLASSIC_THEME_ID,
    previousRecordId: null,
    records: [],
    overrides: {},
  }

  try {
    const stored = await browser.storage.local.get('settings')
    const legacy = parseStoredSettings(stored.settings)
    if (!legacy) return state

    if (legacy.frostedGlassStyle === 'flat') {
      state.activeRecordId = BUILTIN_APPLE_FLAT_THEME_ID
    } else {
      state.activeRecordId = BUILTIN_CLASSIC_THEME_ID
    }

    // 迁移经典主题偏好
    const classicOverrides = createDefaultThemeOverrides()
    if (
      typeof legacy.themeColor === 'string' &&
      isHexColor(legacy.themeColor) &&
      normalizeHexColor(legacy.themeColor) !== '#00A1D6'
    ) {
      classicOverrides.accentOverride = normalizeHexColor(legacy.themeColor)
    }
    if (
      typeof legacy.frostedGlassBlurIntensity === 'number' &&
      Number.isFinite(legacy.frostedGlassBlurIntensity)
    ) {
      classicOverrides.controlValues['blur-intensity'] = Math.max(
        0,
        Math.min(20, Math.round(legacy.frostedGlassBlurIntensity)),
      )
    }
    if (
      typeof legacy.darkModeBaseColor === 'string' &&
      isHexColor(legacy.darkModeBaseColor) &&
      normalizeHexColor(legacy.darkModeBaseColor) !== '#2A2D32'
    ) {
      classicOverrides.controlValues['dark-base-color'] = normalizeHexColor(
        legacy.darkModeBaseColor,
      )
    }
    if (legacy.topBarStyle === 'transparent' || legacy.topBarStyle === 'expTransparent') {
      classicOverrides.controlValues['top-bar-style'] = 'darkShadow'
    } else if (legacy.topBarStyle === 'frostedGlass' || legacy.topBarStyle === 'expFrostedGlass') {
      classicOverrides.controlValues['top-bar-style'] = 'frostedBar'
    }
    if (classicOverrides.accentOverride || Object.keys(classicOverrides.controlValues).length > 0) {
      state.overrides[BUILTIN_CLASSIC_THEME_ID] = classicOverrides
    }

    // 迁移扁平雾面偏好
    const flatOverrides = createDefaultThemeOverrides()
    if (
      typeof legacy.flatThemeColor === 'string' &&
      isHexColor(legacy.flatThemeColor) &&
      normalizeHexColor(legacy.flatThemeColor) !== '#00A1D6' &&
      normalizeHexColor(legacy.flatThemeColor) !== '#0070E0'
    ) {
      flatOverrides.accentOverride = normalizeHexColor(legacy.flatThemeColor)
    }
    if (
      typeof legacy.flatFrostedGlassBlurIntensity === 'number' &&
      Number.isFinite(legacy.flatFrostedGlassBlurIntensity)
    ) {
      flatOverrides.controlValues['blur-intensity'] = Math.max(
        0,
        Math.min(20, Math.round(legacy.flatFrostedGlassBlurIntensity)),
      )
    }
    if (flatOverrides.accentOverride || Object.keys(flatOverrides.controlValues).length > 0) {
      state.overrides[BUILTIN_APPLE_FLAT_THEME_ID] = flatOverrides
    }
  } catch (error) {
    console.warn(
      '[BewlyCat] Failed to migrate legacy appearance settings to themePackState:',
      error,
    )
  }

  return state
}

async function ensureThemePackState(): Promise<ThemePackState> {
  const result = await browser.storage.local.get(THEME_PACK_STATE_STORAGE_KEY)
  const raw = result[THEME_PACK_STATE_STORAGE_KEY]

  if (isValidThemePackState(raw)) {
    const records = raw.records.filter(
      (item): item is InstalledThemeSummary =>
        typeof item === 'object' &&
        item !== null &&
        typeof item.recordId === 'string' &&
        typeof item.themeId === 'string' &&
        typeof item.name === 'string' &&
        typeof item.author === 'string' &&
        typeof item.version === 'string' &&
        (item.baseStyle === 'classic' || item.baseStyle === 'flat'),
    )
    const validRecordIds = new Set(records.map((item) => item.recordId))
    const activeRecordId =
      isBuiltinThemeId(raw.activeRecordId) || validRecordIds.has(raw.activeRecordId)
        ? raw.activeRecordId
        : BUILTIN_CLASSIC_THEME_ID
    const previousRecordId =
      raw.previousRecordId &&
      (isBuiltinThemeId(raw.previousRecordId) || validRecordIds.has(raw.previousRecordId)) &&
      raw.previousRecordId !== activeRecordId
        ? raw.previousRecordId
        : null

    return {
      version: 1,
      revision: raw.revision,
      activeRecordId,
      previousRecordId,
      records,
      overrides: normalizeOverridesMap(raw.overrides as Record<string, unknown>),
    }
  }

  const initial = await buildInitialThemePackStateFromLegacy()
  try {
    await browser.storage.local.set({ [THEME_PACK_STATE_STORAGE_KEY]: initial })
  } catch (error) {
    console.error('[BewlyCat] Failed to persist initial themePackState:', error)
  }
  return initial
}

async function loadThemeByRecordId(recordId: string): Promise<ThemeV1 | null> {
  const builtin = getBuiltinTheme(recordId)
  if (builtin) return builtin

  const storageKey = getThemePackRecordStorageKey(recordId)
  const stored = await browser.storage.local.get(storageKey)
  const raw = stored[storageKey]
  if (!raw) return null

  const validated = validateTheme(raw, { allowBuiltinNamespace: false })
  return validated.ok ? validated.value : null
}

async function loadAllInstalledThemes(
  records: readonly InstalledThemeSummary[],
): Promise<Record<string, ThemeV1>> {
  if (!records.length) return {}
  const keys = records.map((record) => getThemePackRecordStorageKey(record.recordId))
  const stored = await browser.storage.local.get(keys)
  const themes: Record<string, ThemeV1> = {}
  for (const record of records) {
    const raw = stored[getThemePackRecordStorageKey(record.recordId)]
    if (!raw) continue
    const validated = validateTheme(raw, { allowBuiltinNamespace: false })
    if (validated.ok) themes[record.recordId] = validated.value
  }
  return themes
}

function detectImportConflict(
  state: ThemePackState,
  incoming: ThemeV1,
  incomingHash: string,
): ThemeImportConflictInfo {
  const matches = state.records.filter((record) => record.themeId === incoming.manifest.id)
  if (!matches.length) return { kind: 'none' }

  const exact = matches.find(
    (record) => record.version === incoming.manifest.version && record.contentHash === incomingHash,
  )
  if (exact) {
    return {
      kind: 'identical',
      existingRecord: exact,
      versionRelation: 'same',
      authorChanged: exact.author !== incoming.manifest.author,
    }
  }

  // 同 ID 多条时取最近更新的一条作为冲突参照。
  const latest = [...matches].sort((a, b) => b.updatedAt - a.updatedAt)[0]
  const cmp = compareSemver(incoming.manifest.version, latest.version)
  return {
    kind: 'conflict',
    existingRecord: latest,
    versionRelation: cmp > 0 ? 'upgrade' : cmp < 0 ? 'downgrade' : 'same',
    authorChanged: latest.author !== incoming.manifest.author,
  }
}

function storageFailure(detail: string): ThemePackMutationResponse<never> {
  return {
    ok: false,
    errors: [{ code: 'STORAGE_FAILED', path: '', detail }],
  }
}

async function handleGetState(): Promise<ThemePackLibrarySnapshot> {
  const state = await enqueueThemeWrite(ensureThemePackState)
  const installedThemes = await loadAllInstalledThemes(state.records)
  return { state, installedThemes }
}

async function handleInspectImport(
  request: ThemeInspectImportRequest,
): Promise<ThemeInspectImportResponse> {
  if (!request || typeof request.bytesBase64 !== 'string') {
    return {
      ok: false,
      errors: [{ code: 'BAD_ARCHIVE', path: '', detail: '无效的主题包数据' }],
    }
  }

  let bytes: Uint8Array
  try {
    bytes = base64ToUint8Array(request.bytesBase64)
  } catch {
    return {
      ok: false,
      errors: [{ code: 'BAD_ARCHIVE', path: '', detail: '主题包数据解码失败' }],
    }
  }

  const parsed = await readPackage(bytes, { allowBuiltinNamespace: false })
  if (!parsed.ok) return { ok: false, errors: parsed.errors }

  const state = await ensureThemePackState()
  const hash = computeThemeContentHash(parsed.value)
  const conflict = detectImportConflict(state, parsed.value, hash)
  const warnings = checkThemeReadability(parsed.value)

  return {
    ok: true,
    theme: parsed.value,
    conflict,
    warnings,
  }
}

async function handleInstall(
  request: ThemeInstallRequest,
): Promise<ThemePackMutationResponse<{ state: ThemePackState; recordId: string; theme: ThemeV1 }>> {
  return enqueueThemeWrite(async () => {
    if (!request || typeof request.bytesBase64 !== 'string') {
      return {
        ok: false,
        errors: [{ code: 'BAD_ARCHIVE', path: '', detail: '无效的主题包数据' }],
      }
    }

    let bytes: Uint8Array
    try {
      bytes = base64ToUint8Array(request.bytesBase64)
    } catch {
      return {
        ok: false,
        errors: [{ code: 'BAD_ARCHIVE', path: '', detail: '主题包数据解码失败' }],
      }
    }

    const parsed = await readPackage(bytes, { allowBuiltinNamespace: false })
    if (!parsed.ok) return { ok: false, errors: parsed.errors }

    const theme = parsed.value
    const contentHash = computeThemeContentHash(theme)
    const state = await ensureThemePackState()
    const conflict = detectImportConflict(state, theme, contentHash)

    if (conflict.kind === 'identical') {
      return {
        ok: false,
        errors: [
          {
            code: 'INSTALL_CONFLICT',
            path: 'manifest.id',
            detail: '完全相同的主题版本已安装，无需重复导入',
          },
        ],
      }
    }

    const now = Date.now()
    let recordId: string
    let nextRecords: InstalledThemeSummary[]

    if (request.resolution === 'update') {
      const target =
        state.records.find((r) => r.recordId === request.targetRecordId) ?? conflict.existingRecord
      if (!target || target.themeId !== theme.manifest.id) {
        return {
          ok: false,
          errors: [
            {
              code: 'INSTALL_CONFLICT',
              path: 'manifest.id',
              detail: '未找到可更新的同 ID 主题记录',
            },
          ],
        }
      }
      if (compareSemver(theme.manifest.version, target.version) < 0 && !request.allowDowngrade) {
        return {
          ok: false,
          errors: [
            {
              code: 'INSTALL_CONFLICT',
              path: 'manifest.version',
              detail: '目标版本低于已安装版本，需要明确确认降级',
            },
          ],
        }
      }
      recordId = target.recordId
      nextRecords = state.records.map((item) =>
        item.recordId === recordId
          ? {
              ...item,
              name: theme.manifest.name,
              author: theme.manifest.author,
              version: theme.manifest.version,
              baseStyle: theme.manifest.baseStyle,
              updatedAt: now,
              contentHash,
            }
          : item,
      )
    } else if (request.resolution === 'side-by-side' || conflict.kind === 'none') {
      recordId = createRecordId()
      const summary: InstalledThemeSummary = {
        recordId,
        themeId: theme.manifest.id,
        name: theme.manifest.name,
        author: theme.manifest.author,
        version: theme.manifest.version,
        baseStyle: theme.manifest.baseStyle,
        installedAt: now,
        updatedAt: now,
        contentHash,
      }
      nextRecords = [...state.records, summary]
    } else {
      return {
        ok: false,
        errors: [
          {
            code: 'INSTALL_CONFLICT',
            path: 'manifest.id',
            detail: '已存在同 ID 主题，请选择更新或并排安装',
          },
        ],
      }
    }

    const recordStorageKey = getThemePackRecordStorageKey(recordId)
    const previousRecordPayload =
      request.resolution === 'update'
        ? (await browser.storage.local.get(recordStorageKey))[recordStorageKey]
        : undefined

    // 更新记录时重新净化该记录下的控件覆盖值，剔除新版中不再存在的控件。
    const nextOverrides = { ...state.overrides }
    if (nextOverrides[recordId]) {
      nextOverrides[recordId] = {
        ...nextOverrides[recordId],
        controlValues: sanitizeControlValues(
          theme.manifest.controls,
          nextOverrides[recordId].controlValues,
        ),
      }
    }

    const nextState: ThemePackState = {
      ...state,
      revision: state.revision + 1,
      records: nextRecords,
      overrides: nextOverrides,
    }

    try {
      await browser.storage.local.set({ [recordStorageKey]: theme })
      await browser.storage.local.set({ [THEME_PACK_STATE_STORAGE_KEY]: nextState })
      return { ok: true, state: nextState, recordId, theme }
    } catch {
      // 事务回滚，避免留下孤立记录或破坏原有激活记录。
      try {
        if (previousRecordPayload !== undefined) {
          await browser.storage.local.set({ [recordStorageKey]: previousRecordPayload })
        } else {
          await browser.storage.local.remove(recordStorageKey)
        }
      } catch {
        // ignore rollback error
      }
      return storageFailure('本地存储空间不足或写入失败，当前主题保持不变')
    }
  })
}

async function handleActivate(
  request: ThemeActivateRequest,
): Promise<ThemePackMutationResponse<{ state: ThemePackState }>> {
  return enqueueThemeWrite(async () => {
    const state = await ensureThemePackState()
    const recordId = request?.recordId
    if (typeof recordId !== 'string' || !recordId) {
      return {
        ok: false,
        errors: [{ code: 'INVALID_FIELD', path: 'recordId', detail: '缺少目标主题记录 ID' }],
      }
    }

    const theme = await loadThemeByRecordId(recordId)
    if (!theme) {
      return {
        ok: false,
        errors: [{ code: 'BAD_ARCHIVE', path: 'recordId', detail: '目标主题记录不存在或已损坏' }],
      }
    }

    if (state.activeRecordId === recordId) {
      return { ok: true, state }
    }

    const nextState: ThemePackState = {
      ...state,
      revision: state.revision + 1,
      previousRecordId: state.activeRecordId,
      activeRecordId: recordId,
    }

    try {
      await browser.storage.local.set({ [THEME_PACK_STATE_STORAGE_KEY]: nextState })
      return { ok: true, state: nextState }
    } catch {
      return storageFailure('应用主题时写入本地存储失败，已保留原主题')
    }
  })
}

async function handleUndo(): Promise<ThemePackMutationResponse<{ state: ThemePackState }>> {
  return enqueueThemeWrite(async () => {
    const state = await ensureThemePackState()
    const targetId = state.previousRecordId
    if (!targetId) {
      return {
        ok: false,
        errors: [
          { code: 'INVALID_FIELD', path: 'previousRecordId', detail: '没有可撤销的上一个主题' },
        ],
      }
    }

    const validTarget = (await loadThemeByRecordId(targetId)) ? targetId : BUILTIN_CLASSIC_THEME_ID
    const nextState: ThemePackState = {
      ...state,
      revision: state.revision + 1,
      activeRecordId: validTarget,
      previousRecordId: state.activeRecordId !== validTarget ? state.activeRecordId : null,
    }

    try {
      await browser.storage.local.set({ [THEME_PACK_STATE_STORAGE_KEY]: nextState })
      return { ok: true, state: nextState }
    } catch {
      return storageFailure('撤销主题切换失败')
    }
  })
}

async function handleResetDefault(): Promise<ThemePackMutationResponse<{ state: ThemePackState }>> {
  return enqueueThemeWrite(async () => {
    const state = await ensureThemePackState()
    const nextState: ThemePackState = {
      ...state,
      revision: state.revision + 1,
      previousRecordId:
        state.activeRecordId !== BUILTIN_CLASSIC_THEME_ID
          ? state.activeRecordId
          : state.previousRecordId,
      activeRecordId: BUILTIN_CLASSIC_THEME_ID,
    }

    try {
      await browser.storage.local.set({ [THEME_PACK_STATE_STORAGE_KEY]: nextState })
      return { ok: true, state: nextState }
    } catch {
      return storageFailure('恢复默认主题失败')
    }
  })
}

async function handleRemove(
  request: ThemeRemoveRequest,
): Promise<ThemePackMutationResponse<{ state: ThemePackState }>> {
  return enqueueThemeWrite(async () => {
    const state = await ensureThemePackState()
    const recordId = request?.recordId
    if (typeof recordId !== 'string' || !recordId || isBuiltinThemeId(recordId)) {
      return {
        ok: false,
        errors: [{ code: 'INVALID_FIELD', path: 'recordId', detail: '内置主题不可移除' }],
      }
    }
    if (state.activeRecordId === recordId) {
      return {
        ok: false,
        errors: [
          {
            code: 'INSTALL_CONFLICT',
            path: 'recordId',
            detail: '使用中的主题需先切换至其他主题后再移除',
          },
        ],
      }
    }

    const exists = state.records.some((record) => record.recordId === recordId)
    if (!exists) return { ok: true, state }

    const nextOverrides = { ...state.overrides }
    delete nextOverrides[recordId]

    const nextState: ThemePackState = {
      ...state,
      revision: state.revision + 1,
      previousRecordId: state.previousRecordId === recordId ? null : state.previousRecordId,
      records: state.records.filter((record) => record.recordId !== recordId),
      overrides: nextOverrides,
    }

    try {
      await browser.storage.local.set({ [THEME_PACK_STATE_STORAGE_KEY]: nextState })
      await browser.storage.local.remove(getThemePackRecordStorageKey(recordId))
      return { ok: true, state: nextState }
    } catch {
      return storageFailure('移除主题失败')
    }
  })
}

async function handleUpdateOverrides(
  request: ThemeUpdateOverridesRequest,
): Promise<ThemePackMutationResponse<{ state: ThemePackState }>> {
  return enqueueThemeWrite(async () => {
    const state = await ensureThemePackState()
    const recordId = request?.recordId
    if (typeof recordId !== 'string' || !recordId) {
      return {
        ok: false,
        errors: [{ code: 'INVALID_FIELD', path: 'recordId', detail: '缺少主题记录 ID' }],
      }
    }

    const theme = await loadThemeByRecordId(recordId)
    if (!theme) {
      return {
        ok: false,
        errors: [{ code: 'INVALID_FIELD', path: 'recordId', detail: '目标主题记录不存在' }],
      }
    }

    const current = state.overrides[recordId] ?? createDefaultThemeOverrides()
    const next: ThemeRecordOverrides = {
      ...current,
      controlValues: { ...current.controlValues },
    }

    if (request.accentOverride === null) {
      delete next.accentOverride
    } else if (typeof request.accentOverride === 'string') {
      if (!isHexColor(request.accentOverride)) {
        const errors: ThemeError[] = [
          { code: 'INVALID_FIELD', path: 'accentOverride', detail: '强调色需为 #RRGGBB 格式' },
        ]
        return { ok: false, errors }
      }
      next.accentOverride = normalizeHexColor(request.accentOverride)
    }

    if (typeof request.useThemeWallpaperOverlay === 'boolean') {
      next.useThemeWallpaperOverlay = request.useThemeWallpaperOverlay
    }

    if (typeof request.useThemeBilibiliStyles === 'boolean') {
      next.useThemeBilibiliStyles = request.useThemeBilibiliStyles
    }

    if (request.controlValues) {
      const merged = { ...next.controlValues, ...request.controlValues }
      next.controlValues = sanitizeControlValues(theme.manifest.controls, merged)
    }

    const nextState: ThemePackState = {
      ...state,
      revision: state.revision + 1,
      overrides: {
        ...state.overrides,
        [recordId]: next,
      },
    }

    try {
      await browser.storage.local.set({ [THEME_PACK_STATE_STORAGE_KEY]: nextState })
      return { ok: true, state: nextState }
    } catch {
      return storageFailure('保存主题自定义配置失败')
    }
  })
}

async function handleClearOverrides(
  request: ThemeClearOverridesRequest,
): Promise<ThemePackMutationResponse<{ state: ThemePackState }>> {
  return enqueueThemeWrite(async () => {
    const state = await ensureThemePackState()
    const recordId = request?.recordId
    if (typeof recordId !== 'string' || !recordId) {
      return {
        ok: false,
        errors: [{ code: 'INVALID_FIELD', path: 'recordId', detail: '缺少主题记录 ID' }],
      }
    }

    const current = state.overrides[recordId]
    if (!current) return { ok: true, state }

    const nextOverrides = { ...state.overrides }
    const target = request.target ?? 'all'
    if (target === 'all') {
      delete nextOverrides[recordId]
    } else if (target === 'accent') {
      const updated = { ...current }
      delete updated.accentOverride
      nextOverrides[recordId] = updated
    } else if (target === 'controls') {
      nextOverrides[recordId] = {
        ...current,
        controlValues: {},
      }
    }

    const nextState: ThemePackState = {
      ...state,
      revision: state.revision + 1,
      overrides: nextOverrides,
    }

    try {
      await browser.storage.local.set({ [THEME_PACK_STATE_STORAGE_KEY]: nextState })
      return { ok: true, state: nextState }
    } catch {
      return storageFailure('清除主题覆盖失败')
    }
  })
}

export function setupThemePackCoordinator(): void {
  if (initialized) return
  initialized = true

  onMessage(THEME_PACK_GET_STATE_MESSAGE, handleGetState)
  onMessage(THEME_PACK_INSPECT_IMPORT_MESSAGE, handleInspectImport)
  onMessage(THEME_PACK_INSTALL_MESSAGE, handleInstall)
  onMessage(THEME_PACK_ACTIVATE_MESSAGE, handleActivate)
  onMessage(THEME_PACK_UNDO_MESSAGE, handleUndo)
  onMessage(THEME_PACK_RESET_DEFAULT_MESSAGE, handleResetDefault)
  onMessage(THEME_PACK_REMOVE_MESSAGE, handleRemove)
  onMessage(THEME_PACK_UPDATE_OVERRIDES_MESSAGE, handleUpdateOverrides)
  onMessage(THEME_PACK_CLEAR_OVERRIDES_MESSAGE, handleClearOverrides)

  // 扩展启动时主动确保主题状态初始化（含旧外观设置的一次性无损迁移）。
  void enqueueThemeWrite(ensureThemePackState).catch(() => {})
}
