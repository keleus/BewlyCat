export const DEFAULT_HOME_SETTINGS_SECTIONS = [
  'search-page-mode',
  'home-tabs',
  'recommendation-mode',
  'immersive-mode',
  'recommendation-filters',
  'following',
  'live',
] as const

export type HomeSettingsSection = (typeof DEFAULT_HOME_SETTINGS_SECTIONS)[number]

const VALID_HOME_SETTINGS_SECTIONS: ReadonlySet<string> = new Set(DEFAULT_HOME_SETTINGS_SECTIONS)

/**
 * 完整设置页按默认分组顺序渲染；「本页相关」传入 sections 时按传入顺序去重渲染，
 * 避免仅靠模板固定顺序导致当前标签页专属设置排在通用分组后面。
 */
export function resolveOrderedHomeSettingsSections(
  sections?: readonly HomeSettingsSection[],
): readonly HomeSettingsSection[] {
  if (!sections) return DEFAULT_HOME_SETTINGS_SECTIONS

  const seen = new Set<HomeSettingsSection>()
  const ordered: HomeSettingsSection[] = []
  for (const section of sections) {
    if (!VALID_HOME_SETTINGS_SECTIONS.has(section) || seen.has(section)) continue
    seen.add(section)
    ordered.push(section)
  }
  return ordered
}
