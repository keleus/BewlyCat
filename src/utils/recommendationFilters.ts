import type { RecommendationMode, Settings } from '~/logic/storage'

export const numericFilterFields = [
  {
    enabledKey: 'enableFilterByViewCount',
    valueKey: 'filterByViewCount',
    titleKey: 'settings.filter_by_view_count',
    labelKey: 'settings.filter_by_view_count_label',
    descKey: 'settings.filter_by_view_count_desc',
    unitKey: 'settings.filter_by_view_count_unit',
    min: 1,
    max: 1000000,
    webOnly: false,
  },
  {
    enabledKey: 'enableFilterByLikeCount',
    valueKey: 'filterByLikeCount',
    titleKey: 'settings.filter_by_like_count',
    labelKey: 'settings.filter_by_like_count_label',
    descKey: 'settings.filter_by_like_count_desc',
    unitKey: 'settings.filter_by_like_count_unit',
    min: 1,
    max: 1000000,
    webOnly: true,
  },
  {
    enabledKey: 'enableFilterByDuration',
    valueKey: 'filterByDuration',
    titleKey: 'settings.filter_by_duration',
    labelKey: 'settings.filter_by_duration_label',
    descKey: 'settings.filter_by_duration_desc',
    unitKey: 'settings.filter_by_duration_unit',
    min: 1,
    max: 1000000,
    webOnly: false,
  },
  {
    enabledKey: 'enableFilterByPublishTime',
    valueKey: 'filterByPublishTime',
    titleKey: 'settings.filter_by_publish_time',
    labelKey: 'settings.filter_by_publish_time_label',
    descKey: 'settings.filter_by_publish_time_desc',
    unitKey: 'settings.filter_by_publish_time_unit',
    min: 7,
    max: 365,
    webOnly: true,
  },
] as const

export const ruleFilters = [
  {
    enabledKey: 'enableFilterByTitle',
    listKey: 'filterByTitle',
    type: 'title',
    titleKey: 'settings.filter_by_title',
    descKey: 'settings.filter_by_title_desc',
    placeholderKey: 'common.table.title',
  },
  {
    enabledKey: 'enableFilterByUser',
    listKey: 'filterByUser',
    type: 'user',
    titleKey: 'settings.filter_by_user',
    descKey: 'settings.filter_by_user_desc',
    placeholderKey: 'settings.filter_by_user_table.username_or_mid',
  },
] as const

export type NumericFilterField = (typeof numericFilterFields)[number]
export type RuleFilter = (typeof ruleFilters)[number]

export function normalizeFilterValue(field: NumericFilterField, raw: string | number | undefined) {
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) return undefined
  return Math.min(field.max, Math.max(field.min, Math.round(value)))
}

export function getNumericFilters(mode: RecommendationMode) {
  return numericFilterFields.filter((field) => !field.webOnly || mode !== 'app')
}

type ActiveFilters = Partial<
  Record<NumericFilterField['valueKey'], number> &
    Record<RuleFilter['listKey'], string[]> & { filterOutVerticalVideos: true }
>

// 入口计数、刷新判断、风险提示和实际筛选共用同一组当前模式下生效的条件。
export function getRecommendationFilters(settings: Settings, mode = settings.recommendationMode) {
  const values: ActiveFilters = {}
  if (mode === 'app' && settings.filterOutVerticalVideos) values.filterOutVerticalVideos = true
  for (const field of getNumericFilters(mode)) {
    if (!settings[field.enabledKey]) continue
    const threshold = normalizeFilterValue(field, settings[field.valueKey])
    if (threshold !== undefined) values[field.valueKey] = threshold
  }
  for (const rule of ruleFilters) {
    if (!settings[rule.enabledKey]) continue
    const keywords = settings[rule.listKey]
      .map(({ keyword }) => keyword)
      .filter((keyword) => keyword.trim())
    if (keywords.length) values[rule.listKey] = keywords
  }
  const count = Object.keys(values).length
  const signature = count ? JSON.stringify([values, settings.disableFilterForFollowedUser]) : ''
  return { values, count, signature }
}
