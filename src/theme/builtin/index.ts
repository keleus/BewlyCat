import type { ThemeV1 } from '../core'
import { APPLE_FLAT_THEME } from './appleFlat'
import { CLASSIC_THEME } from './classic'

export const BUILTIN_CLASSIC_THEME_ID = 'builtin.classic' as const
export const BUILTIN_APPLE_FLAT_THEME_ID = 'builtin.apple-flat' as const

export type BuiltinThemeId = typeof BUILTIN_CLASSIC_THEME_ID | typeof BUILTIN_APPLE_FLAT_THEME_ID

export const BUILTIN_THEMES: readonly ThemeV1[] = [CLASSIC_THEME, APPLE_FLAT_THEME]

const BUILTIN_THEME_MAP = new Map<string, ThemeV1>(
  BUILTIN_THEMES.map((theme) => [theme.manifest.id, theme]),
)

export function isBuiltinThemeId(id: string): id is BuiltinThemeId {
  return BUILTIN_THEME_MAP.has(id)
}

export function getBuiltinTheme(id: string): ThemeV1 | undefined {
  return BUILTIN_THEME_MAP.get(id)
}

/** 导出内置主题副本时切换至 custom.* 命名空间，方便导入设计器或二次安装。 */
export function toExportableTheme(theme: ThemeV1): ThemeV1 {
  if (!theme.manifest.id.startsWith('builtin.')) return theme
  return {
    ...theme,
    manifest: {
      ...theme.manifest,
      id: theme.manifest.id.replace(/^builtin\./, 'custom.'),
    },
  }
}

export { APPLE_FLAT_THEME, CLASSIC_THEME }
