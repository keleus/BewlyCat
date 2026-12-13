import { settings } from '~/logic'
import { getBilibiliOriginalTitle } from '~/utils/bilibiliLocale'
import { getRecommendationFilters } from '~/utils/recommendationFilters'
import { isVerticalVideo } from '~/utils/uriParse'

const get = (obj: any, path: string[]) => path.reduce((acc, part) => acc && acc[part], obj)

// APP 推荐卡片表示已关注 UP 主的推荐理由
const APP_FOLLOWED_REASONS = ['已关注', '已關注', '新关注', '新關注']

export enum FilterType {
  filterOutVerticalVideos,
  viewCount,
  likeCount,
  viewCountStr,
  duration,
  title,
  user,
  publishTime,
}

type FuncMap = {
  [key in FilterType]: {
    func: (item: any, keyPath: string[], filterValue: any) => boolean
    key: keyof ReturnType<typeof getRecommendationFilters>['values']
  }
}

type KeyPath = Array<string>[]

export function useFilter(
  mode: 'web' | 'app',
  isFollowedKeyPath: string[],
  filterOpt: FilterType[],
  keyList: KeyPath,
) {
  function filterOutVerticalVideos(item: any, keyPath: string[], _filterValue: number) {
    const value = get(item, keyPath)
    return !isVerticalVideo(value)
  }

  /**
   * Compares a number value in an object with a filter value.
   * Return `true` if the number value is greater than the filter value, `false` otherwise.
   *
   * @param item - The object containing the number value.
   * @param keyPath - The path to the number value in the object.
   * @param filterValue - The filter value to compare with.
   * @returns `true` if the number value is greater than the filter value, `false` otherwise.
   */
  function compareNumber(item: any, keyPath: string[], filterValue: number) {
    return get(item, keyPath) > filterValue
  }

  /**
   * Compares a number or number string with a filter value.
   * @param item - The object to compare.
   * @param keyPath - The path to the property in the object.
   * @param filterValue - The value to compare against.
   * @returns `true` if the value is greater than the filter value, `false` otherwise.
   */
  function compareNumberString(item: any, keyPath: string[], filterValue: number) {
    const value = get(item, keyPath)

    // for example: `1.2万`, `1.2萬`, `-` (indicates no data)
    if (typeof value === 'string' && (value.includes('万') || value.includes('萬'))) {
      const processedValue = value.replace(/万|萬/g, '')
      return Number(processedValue) * 10000 > filterValue
    }

    const numericValue = Number(value)
    return !Number.isNaN(numericValue) && numericValue > filterValue
  }

  function createKeywordMatcher(keywords: string[], exact: boolean) {
    const strings: string[] = []
    const patterns: RegExp[] = []
    for (const keyword of keywords) {
      if (keyword.startsWith('/') && keyword.endsWith('/')) {
        try {
          patterns.push(new RegExp(keyword.slice(1, -1), 'i'))
          continue
        } catch {
          // 无效正则按普通关键词处理。
        }
      }
      strings.push(keyword.toUpperCase())
    }
    return (value: unknown) => {
      if (value == null) return false
      const text = String(value)
      const upper = text.toUpperCase()
      const matched = exact
        ? strings.includes(upper)
        : strings.some((keyword) => upper.includes(keyword))
      return matched || patterns.some((pattern) => pattern.test(text))
    }
  }

  /**
   * Compares the publish time of an item with the filter value.
   * Return `true` if the video was published within the specified number of days, `false` otherwise.
   * @param item - The item to compare.
   * @param keyPath - The path to the publish timestamp in the object.
   * @param filterValue - The number of days to filter by.
   * @returns `true` if the video was published within the specified days, `false` otherwise.
   */
  function comparePublishTime(item: any, keyPath: string[], filterValue: number) {
    const publishTimestamp = get(item, keyPath)
    if (!publishTimestamp) return false

    const now = Math.floor(Date.now() / 1000) // 当前时间戳（秒）
    const dayInSeconds = 24 * 60 * 60
    const filterTimeInSeconds = filterValue * dayInSeconds
    const timeDiff = now - publishTimestamp

    return timeDiff <= filterTimeInSeconds
  }

  const activeFilters = computed(() => getRecommendationFilters(settings.value, mode))
  const filter = computed(() => {
    const { count, values } = activeFilters.value
    if (!count) return null
    const matchesTitle = createKeywordMatcher(values.filterByTitle ?? [], false)
    const matchesUser = createKeywordMatcher(values.filterByUser ?? [], true)
    const funcMap: FuncMap = {
      [FilterType.filterOutVerticalVideos]: {
        func: filterOutVerticalVideos,
        key: 'filterOutVerticalVideos',
      },
      [FilterType.viewCount]: {
        func: compareNumber,
        key: 'filterByViewCount',
      },
      [FilterType.likeCount]: {
        func: compareNumber,
        key: 'filterByLikeCount',
      },
      [FilterType.duration]: {
        func: compareNumber,
        key: 'filterByDuration',
      },
      [FilterType.viewCountStr]: {
        func: compareNumberString,
        key: 'filterByViewCount',
      },
      [FilterType.title]: {
        // 多语言页面仍需同时匹配译文和原标题。
        func: (item, path) =>
          !matchesTitle(get(item, path)) &&
          !matchesTitle(getBilibiliOriginalTitle(get(item, path.slice(0, -1)))),
        key: 'filterByTitle',
      },
      [FilterType.user]: {
        func: (item, path) => !matchesUser(get(item, path)),
        key: 'filterByUser',
      },
      [FilterType.publishTime]: {
        func: comparePublishTime,
        key: 'filterByPublishTime',
      },
    }

    const checks = filterOpt.flatMap((type, index) => {
      const { func, key } = funcMap[type]
      const value = values[key]
      if (value === undefined) return []
      return [(item: object) => func(item, keyList[index], value)]
    })

    return (item: object) => isAllowedContent(item) || checks.every((check) => check(item))
  })

  function isAllowedContent(item: any): boolean {
    if (!settings.value.disableFilterForFollowedUser) return false
    const followed = get(item, isFollowedKeyPath)
    return mode === 'app' ? APP_FOLLOWED_REASONS.includes(followed) : Boolean(followed)
  }
  return { filter, activeFilters }
}
