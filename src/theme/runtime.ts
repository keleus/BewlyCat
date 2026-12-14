import { computed, ref, shallowRef } from 'vue'
import browser from 'webextension-polyfill'

import {
  BUILTIN_CLASSIC_THEME_ID,
  BUILTIN_THEMES,
  CLASSIC_THEME,
  getBuiltinTheme,
  isBuiltinThemeId,
} from '~/theme/builtin'
import type { DisplayContext, ResolvedTheme, ThemeControlValues, ThemeV1 } from '~/theme/core'
import { MANAGED_THEME_CSS_VARS, resolveTheme, validateTheme } from '~/theme/core'
import type {
  InstalledThemeSummary,
  ThemeActivateRequest,
  ThemeClearOverridesRequest,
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
  uint8ArrayToBase64,
} from '~/theme/protocol'
import { sendMessage } from '~/utils/messaging'

export interface ThemePreviewSession {
  recordId: string
  theme: ThemeV1
  overrides?: ThemeRecordOverrides
}

const DEFAULT_STATE: ThemePackState = {
  version: 1,
  revision: 0,
  activeRecordId: BUILTIN_CLASSIC_THEME_ID,
  previousRecordId: null,
  records: [],
  overrides: {},
}

export const themePackState = ref<ThemePackState>({ ...DEFAULT_STATE })
export const activeExternalTheme = shallowRef<ThemeV1 | null>(null)
export const installedThemesCache = shallowRef<Record<string, ThemeV1>>({})
export const themePreviewSession = shallowRef<ThemePreviewSession | null>(null)
export const themePackReady = ref(false)

let runtimeInitialized = false
let hydrationSequence = 0

function extractValidState(raw: unknown): ThemePackState | null {
  if (typeof raw !== 'object' || raw === null) return null
  const candidate = raw as Record<string, unknown>
  if (
    candidate.version !== 1 ||
    typeof candidate.revision !== 'number' ||
    typeof candidate.activeRecordId !== 'string' ||
    !Array.isArray(candidate.records) ||
    typeof candidate.overrides !== 'object' ||
    candidate.overrides === null
  ) {
    return null
  }
  return candidate as unknown as ThemePackState
}

async function hydrateActiveThemePayload(state: ThemePackState, seq: number): Promise<void> {
  if (isBuiltinThemeId(state.activeRecordId)) {
    if (seq === hydrationSequence) activeExternalTheme.value = null
    return
  }

  const cached = installedThemesCache.value[state.activeRecordId]
  if (cached) {
    if (seq === hydrationSequence) activeExternalTheme.value = cached
    return
  }

  try {
    const key = getThemePackRecordStorageKey(state.activeRecordId)
    const stored = await browser.storage.local.get(key)
    if (seq !== hydrationSequence) return
    const validated = validateTheme(stored[key], { allowBuiltinNamespace: false })
    if (validated.ok) {
      activeExternalTheme.value = validated.value
      installedThemesCache.value = {
        ...installedThemesCache.value,
        [state.activeRecordId]: validated.value,
      }
      return
    }
  } catch (error) {
    console.warn('[BewlyCat] Failed to read active theme pack payload:', error)
  }

  // 激活记录缺失或损坏时自动回退至内置经典主题，防止界面不可用。
  if (seq === hydrationSequence) {
    activeExternalTheme.value = null
  }
}

async function applyIncomingState(nextState: ThemePackState): Promise<void> {
  if (
    themePackReady.value &&
    nextState.revision > 0 &&
    nextState.revision < themePackState.value.revision
  ) {
    return
  }
  const seq = ++hydrationSequence
  themePackState.value = nextState
  await hydrateActiveThemePayload(nextState, seq)
  if (seq === hydrationSequence) themePackReady.value = true
}

export function initThemeRuntime(): void {
  if (runtimeInitialized) return
  runtimeInitialized = true

  // 立即从 browser.storage.local 水合当前激活主题，无须等待后台唤醒。
  void browser.storage.local
    .get(THEME_PACK_STATE_STORAGE_KEY)
    .then(async (result) => {
      const state = extractValidState(result[THEME_PACK_STATE_STORAGE_KEY])
      if (state) {
        await applyIncomingState(state)
        return
      }
      // 首次初始化时由后台协调器执行旧设置迁移并持久化初始状态。
      try {
        const snapshot = await sendMessage<undefined, ThemePackLibrarySnapshot>(
          THEME_PACK_GET_STATE_MESSAGE,
        )
        if (snapshot?.state) {
          installedThemesCache.value = {
            ...installedThemesCache.value,
            ...snapshot.installedThemes,
          }
          await applyIncomingState(snapshot.state)
          return
        }
      } catch {
        // 后台暂不可用时先以内置经典主题正常渲染。
      }
      themePackReady.value = true
    })
    .catch(() => {
      themePackReady.value = true
    })

  // 监听跨标签页的主题变更通知。
  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return

    const stateChange = changes[THEME_PACK_STATE_STORAGE_KEY]
    if (stateChange?.newValue) {
      const nextState = extractValidState(stateChange.newValue)
      if (nextState) {
        // 先检查是否同时更新了当前激活主题的内容载荷。
        const activeKey = getThemePackRecordStorageKey(nextState.activeRecordId)
        const payloadChange = changes[activeKey]
        if (payloadChange?.newValue) {
          const validated = validateTheme(payloadChange.newValue, {
            allowBuiltinNamespace: false,
          })
          if (validated.ok) {
            installedThemesCache.value = {
              ...installedThemesCache.value,
              [nextState.activeRecordId]: validated.value,
            }
          }
        }
        void applyIncomingState(nextState)
      }
      return
    }

    // 同一记录就地更新内容载荷时刷新本地缓存。
    for (const [key, change] of Object.entries(changes)) {
      if (!key.startsWith('themePackRecord:')) continue
      const recordId = key.slice('themePackRecord:'.length)
      if (!change.newValue) {
        const nextCache = { ...installedThemesCache.value }
        delete nextCache[recordId]
        installedThemesCache.value = nextCache
        if (themePackState.value.activeRecordId === recordId) {
          activeExternalTheme.value = null
        }
        continue
      }
      const validated = validateTheme(change.newValue, { allowBuiltinNamespace: false })
      if (validated.ok) {
        installedThemesCache.value = {
          ...installedThemesCache.value,
          [recordId]: validated.value,
        }
        if (themePackState.value.activeRecordId === recordId) {
          activeExternalTheme.value = validated.value
        }
      }
    }
  })
}

export const activeThemeRecordId = computed(() => themePackState.value.activeRecordId)

export const activeTheme = computed<ThemeV1>(() => {
  const recordId = themePackState.value.activeRecordId
  const builtin = getBuiltinTheme(recordId)
  if (builtin) return builtin
  if (activeExternalTheme.value) return activeExternalTheme.value
  const cached = installedThemesCache.value[recordId]
  if (cached) return cached
  return CLASSIC_THEME
})

export const activeThemeOverrides = computed<ThemeRecordOverrides>(() => {
  return (
    themePackState.value.overrides[themePackState.value.activeRecordId] ??
    createDefaultThemeOverrides()
  )
})

export function getOverridesForRecord(recordId: string): ThemeRecordOverrides {
  return themePackState.value.overrides[recordId] ?? createDefaultThemeOverrides()
}

export function getThemeForRecord(recordId: string): ThemeV1 | undefined {
  return getBuiltinTheme(recordId) ?? installedThemesCache.value[recordId]
}

export const canUndoThemeSwitch = computed(() => Boolean(themePackState.value.previousRecordId))

export const isUsingDefaultTheme = computed(
  () => themePackState.value.activeRecordId === BUILTIN_CLASSIC_THEME_ID,
)

export function startThemePreview(recordId: string, theme?: ThemeV1): boolean {
  const resolved = theme ?? getThemeForRecord(recordId)
  if (!resolved) return false
  themePreviewSession.value = {
    recordId,
    theme: resolved,
    overrides: getOverridesForRecord(recordId),
  }
  return true
}

export function clearThemePreview(): void {
  themePreviewSession.value = null
}

/** 将已解析主题安全地应用到目标根元素，同时清理旧主题写入的受管变量。 */
export function applyResolvedThemeToElement(
  element: HTMLElement | null,
  resolved: ResolvedTheme,
  options: { applyFullPalette?: boolean } = {},
): void {
  if (!element) return
  const applyFullPalette = options.applyFullPalette ?? true

  element.classList.toggle('frosted-glass-flat', resolved.classes.flat)
  element.classList.toggle('disable-frosted-glass', resolved.classes.disableFrostedGlass)
  element.classList.toggle('disable-shadow', resolved.classes.disableShadow)

  if (applyFullPalette) {
    for (const cssVar of MANAGED_THEME_CSS_VARS) {
      const value = resolved.cssVariables[cssVar]
      if (value !== undefined) {
        element.style.setProperty(cssVar, value)
      } else {
        element.style.removeProperty(cssVar)
      }
    }
  } else {
    // 非插件接管的原生宿主文档只写入核心共享 token，避免污染原站无关样式。
    const minimalVars = [
      '--bew-theme-color',
      '--bew-dark-base-color',
      '--bew-glass-saturate',
      '--bew-filter-glass-1',
      '--bew-filter-glass-2',
      '--bew-filter-glass-blur-1',
      '--bew-filter-glass-blur-2',
    ] as const
    for (const cssVar of MANAGED_THEME_CSS_VARS) {
      if ((minimalVars as readonly string[]).includes(cssVar)) {
        const value = resolved.cssVariables[cssVar]
        if (value !== undefined) element.style.setProperty(cssVar, value)
      } else {
        element.style.removeProperty(cssVar)
      }
    }
  }
}

export function clearResolvedThemeFromElement(element: HTMLElement | null): void {
  if (!element) return
  element.classList.remove('frosted-glass-flat', 'disable-frosted-glass', 'disable-shadow')
  for (const cssVar of MANAGED_THEME_CSS_VARS) {
    element.style.removeProperty(cssVar)
  }
}

export function resolveThemeRecord(
  theme: ThemeV1,
  overrides: ThemeRecordOverrides | undefined,
  display: Omit<DisplayContext, 'accentOverride' | 'controlValues' | 'useThemeWallpaperOverlay'> & {
    useThemeWallpaperOverlay?: boolean
  },
): ResolvedTheme {
  const effectiveOverrides = overrides ?? createDefaultThemeOverrides()
  return resolveTheme(theme, {
    ...display,
    accentOverride: effectiveOverrides.accentOverride,
    controlValues: effectiveOverrides.controlValues,
    useThemeWallpaperOverlay:
      display.useThemeWallpaperOverlay ?? effectiveOverrides.useThemeWallpaperOverlay,
  })
}

export async function refreshThemeLibrary(): Promise<ThemePackLibrarySnapshot> {
  const snapshot = await sendMessage<undefined, ThemePackLibrarySnapshot>(
    THEME_PACK_GET_STATE_MESSAGE,
  )
  installedThemesCache.value = { ...snapshot.installedThemes }
  await applyIncomingState(snapshot.state)
  return snapshot
}

export async function inspectThemePackageBytes(
  bytes: Uint8Array,
): Promise<ThemeInspectImportResponse> {
  const request: ThemeInspectImportRequest = {
    bytesBase64: uint8ArrayToBase64(bytes),
  }
  return sendMessage<ThemeInspectImportRequest, ThemeInspectImportResponse>(
    THEME_PACK_INSPECT_IMPORT_MESSAGE,
    request,
  )
}

export async function installThemePackageBytes(
  bytes: Uint8Array,
  resolution: ThemeInstallRequest['resolution'],
  options?: { targetRecordId?: string; allowDowngrade?: boolean },
): Promise<ThemePackMutationResponse<{ state: ThemePackState; recordId: string; theme: ThemeV1 }>> {
  const request: ThemeInstallRequest = {
    bytesBase64: uint8ArrayToBase64(bytes),
    resolution,
    targetRecordId: options?.targetRecordId,
    allowDowngrade: options?.allowDowngrade,
  }
  const res = await sendMessage<
    ThemeInstallRequest,
    ThemePackMutationResponse<{ state: ThemePackState; recordId: string; theme: ThemeV1 }>
  >(THEME_PACK_INSTALL_MESSAGE, request)
  if (res.ok) {
    installedThemesCache.value = {
      ...installedThemesCache.value,
      [res.recordId]: res.theme,
    }
    await applyIncomingState(res.state)
  }
  return res
}

export async function activateThemeRecord(
  recordId: string,
): Promise<ThemePackMutationResponse<{ state: ThemePackState }>> {
  const res = await sendMessage<
    ThemeActivateRequest,
    ThemePackMutationResponse<{ state: ThemePackState }>
  >(THEME_PACK_ACTIVATE_MESSAGE, { recordId })
  if (res.ok) {
    clearThemePreview()
    await applyIncomingState(res.state)
  }
  return res
}

export async function undoThemeSwitch(): Promise<
  ThemePackMutationResponse<{ state: ThemePackState }>
> {
  const res = await sendMessage<undefined, ThemePackMutationResponse<{ state: ThemePackState }>>(
    THEME_PACK_UNDO_MESSAGE,
  )
  if (res.ok) {
    clearThemePreview()
    await applyIncomingState(res.state)
  }
  return res
}

export async function resetToDefaultTheme(): Promise<
  ThemePackMutationResponse<{ state: ThemePackState }>
> {
  const res = await sendMessage<undefined, ThemePackMutationResponse<{ state: ThemePackState }>>(
    THEME_PACK_RESET_DEFAULT_MESSAGE,
  )
  if (res.ok) {
    clearThemePreview()
    await applyIncomingState(res.state)
  }
  return res
}

export async function removeInstalledThemeRecord(
  recordId: string,
): Promise<ThemePackMutationResponse<{ state: ThemePackState }>> {
  const res = await sendMessage<
    ThemeRemoveRequest,
    ThemePackMutationResponse<{ state: ThemePackState }>
  >(THEME_PACK_REMOVE_MESSAGE, { recordId })
  if (res.ok) {
    if (themePreviewSession.value?.recordId === recordId) clearThemePreview()
    const nextCache = { ...installedThemesCache.value }
    delete nextCache[recordId]
    installedThemesCache.value = nextCache
    await applyIncomingState(res.state)
  }
  return res
}

export async function updateThemeOverrides(
  request: ThemeUpdateOverridesRequest,
): Promise<ThemePackMutationResponse<{ state: ThemePackState }>> {
  const res = await sendMessage<
    ThemeUpdateOverridesRequest,
    ThemePackMutationResponse<{ state: ThemePackState }>
  >(THEME_PACK_UPDATE_OVERRIDES_MESSAGE, request)
  if (res.ok) {
    await applyIncomingState(res.state)
  }
  return res
}

export async function clearThemeOverrides(
  recordId: string,
  target: ThemeClearOverridesRequest['target'] = 'all',
): Promise<ThemePackMutationResponse<{ state: ThemePackState }>> {
  const res = await sendMessage<
    ThemeClearOverridesRequest,
    ThemePackMutationResponse<{ state: ThemePackState }>
  >(THEME_PACK_CLEAR_OVERRIDES_MESSAGE, { recordId, target })
  if (res.ok) {
    await applyIncomingState(res.state)
  }
  return res
}

export function listLibraryEntries(): Array<{
  recordId: string
  builtin: boolean
  summary?: InstalledThemeSummary
  theme: ThemeV1
}> {
  const entries: Array<{
    recordId: string
    builtin: boolean
    summary?: InstalledThemeSummary
    theme: ThemeV1
  }> = BUILTIN_THEMES.map((theme) => ({
    recordId: theme.manifest.id,
    builtin: true,
    theme,
  }))

  for (const record of themePackState.value.records) {
    const theme = installedThemesCache.value[record.recordId]
    if (!theme) continue
    entries.push({
      recordId: record.recordId,
      builtin: false,
      summary: record,
      theme,
    })
  }
  return entries
}

export type { ThemeControlValues }
