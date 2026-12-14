import type { BaseStyle, ReadabilityWarning, ThemeControlValues, ThemeError, ThemeV1 } from './core'

export const THEME_PACK_STATE_STORAGE_KEY = 'themePackState'
export const THEME_PACK_RECORD_KEY_PREFIX = 'themePackRecord:'

export function getThemePackRecordStorageKey(recordId: string): string {
  return `${THEME_PACK_RECORD_KEY_PREFIX}${recordId}`
}

export interface ThemeRecordOverrides {
  accentOverride?: string
  useThemeWallpaperOverlay: boolean
  /** 是否允许当前主题覆盖 B 站原生页面样式（含 bilibili 结构化参数与 bilibili.css） */
  useThemeBilibiliStyles: boolean
  controlValues: ThemeControlValues
}

export interface InstalledThemeSummary {
  recordId: string
  themeId: string
  name: string
  author: string
  version: string
  baseStyle: BaseStyle
  installedAt: number
  updatedAt: number
  contentHash: string
}

export interface ThemePackState {
  version: 1
  revision: number
  activeRecordId: string
  previousRecordId: string | null
  records: InstalledThemeSummary[]
  overrides: Record<string, ThemeRecordOverrides>
}

export const THEME_PACK_GET_STATE_MESSAGE = 'bewly:theme-pack:get-state'
export const THEME_PACK_INSPECT_IMPORT_MESSAGE = 'bewly:theme-pack:inspect-import'
export const THEME_PACK_INSTALL_MESSAGE = 'bewly:theme-pack:install'
export const THEME_PACK_ACTIVATE_MESSAGE = 'bewly:theme-pack:activate'
export const THEME_PACK_UNDO_MESSAGE = 'bewly:theme-pack:undo'
export const THEME_PACK_RESET_DEFAULT_MESSAGE = 'bewly:theme-pack:reset-default'
export const THEME_PACK_REMOVE_MESSAGE = 'bewly:theme-pack:remove'
export const THEME_PACK_UPDATE_OVERRIDES_MESSAGE = 'bewly:theme-pack:update-overrides'
export const THEME_PACK_CLEAR_OVERRIDES_MESSAGE = 'bewly:theme-pack:clear-overrides'

export interface ThemePackLibrarySnapshot {
  state: ThemePackState
  installedThemes: Record<string, ThemeV1>
}

export type ThemeImportConflictKind = 'none' | 'identical' | 'conflict'
export type ThemeImportVersionRelation = 'upgrade' | 'same' | 'downgrade'

export interface ThemeImportConflictInfo {
  kind: ThemeImportConflictKind
  existingRecord?: InstalledThemeSummary
  versionRelation?: ThemeImportVersionRelation
  authorChanged?: boolean
}

export interface ThemeInspectImportRequest {
  bytesBase64: string
}

export type ThemeInspectImportResponse =
  | {
      ok: true
      theme: ThemeV1
      conflict: ThemeImportConflictInfo
      warnings: ReadabilityWarning[]
    }
  | {
      ok: false
      errors: ThemeError[]
    }

export type ThemeInstallResolution = 'install' | 'update' | 'side-by-side'

export interface ThemeInstallRequest {
  bytesBase64: string
  resolution: ThemeInstallResolution
  targetRecordId?: string
  allowDowngrade?: boolean
}

export type ThemePackMutationResponse<T = { state: ThemePackState }> =
  | ({ ok: true } & T)
  | { ok: false; errors: ThemeError[] }

export interface ThemeActivateRequest {
  recordId: string
}

export interface ThemeRemoveRequest {
  recordId: string
}

export interface ThemeUpdateOverridesRequest {
  recordId: string
  accentOverride?: string | null
  useThemeWallpaperOverlay?: boolean
  useThemeBilibiliStyles?: boolean
  controlValues?: ThemeControlValues
}

export interface ThemeClearOverridesRequest {
  recordId: string
  target?: 'all' | 'accent' | 'controls'
}

export function createDefaultThemeOverrides(): ThemeRecordOverrides {
  return {
    useThemeWallpaperOverlay: true,
    useThemeBilibiliStyles: true,
    controlValues: {},
  }
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}
