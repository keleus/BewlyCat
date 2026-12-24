import type { Component, ComputedRef, Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { SettingsSearchEntry } from '../searchCatalog'
import type { SearchPartMatch } from '../searchMatch'
import { getSearchPartScore } from '../searchMatch'
import type { SettingsMenuDefinition, SettingsSecondaryPage } from '../settingsMenus'
import type { MenuType } from '../types'

export interface SearchResultSection {
  key: string
  menu: MenuType
  menuTitleKey: string
  page?: SettingsSecondaryPage
  component: Component
}

export interface SearchResultMenuShortcut {
  key: string
  menu: MenuType
  menuTitleKey: string
  page?: SettingsSecondaryPage
  icon: string
}

export interface UseSettingsSearchResultsOptions {
  visibleMenus: ComputedRef<SettingsMenuDefinition[]>
  isSearching: ComputedRef<boolean>
  searchQuery: Ref<string>
  searchResults: ComputedRef<SettingsSearchEntry[]>
  getSearchEntrySecondaryPage: (entry: SettingsSearchEntry) => string | undefined
}

function scoreMenuTarget(
  titleText: string,
  keywordText: string,
  query: string,
  queryParts: string[],
): number | null {
  const partMatches = queryParts
    .map((part) => getSearchPartScore({ titleText, keywordText }, part))
    .filter((match): match is SearchPartMatch => match !== null)
  if (partMatches.length !== queryParts.length) return null

  let score = 0
  if (titleText === query) score += 200
  else if (titleText.includes(query)) score += 40

  for (const partMatch of partMatches) score += partMatch.score
  return score
}

/**
 * 设置搜索命中结果对应的页面分组与直达菜单/页面快捷入口。
 *
 * 独立设置页和设置浮层共用：只按命中的菜单/二级页分组，具体渲染交给
 * `SettingsSearchResults.vue`，避免两套搜索壳各写一份分组逻辑。
 */
export function useSettingsSearchResults(options: UseSettingsSearchResultsOptions) {
  const { t } = useI18n()

  const searchResultMenuShortcuts = computed<SearchResultMenuShortcut[]>(() => {
    if (!options.isSearching.value) return []

    const query = options.searchQuery.value.trim().toLocaleLowerCase()
    if (!query) return []

    const queryParts = query.split(/\s+/).filter(Boolean)
    const matches: Array<{ shortcut: SearchResultMenuShortcut; score: number; order: number }> = []
    let order = 0

    for (const menu of options.visibleMenus.value) {
      const menuTitle = t(menu.titleKey).toLocaleLowerCase()

      if (!menu.pages) {
        const score = scoreMenuTarget(menuTitle, '', query, queryParts)
        if (score !== null) {
          matches.push({
            shortcut: {
              key: menu.value,
              menu: menu.value,
              menuTitleKey: menu.titleKey,
              icon: menu.iconActivated,
            },
            score,
            order: order++,
          })
        }
        continue
      }

      let hasMatchedChild = false
      for (const page of menu.pages) {
        const pageTitle = t(page.titleKey).toLocaleLowerCase()
        // 单词查询只匹配二级页标题本身，避免搜「关于」「交互」时误命中父菜单下的其他兄弟页；
        // 多词查询（如「外观 字体」）允许结合父菜单名定位二级页。
        const directScore = scoreMenuTarget(pageTitle, '', query, queryParts)
        const combinedScore =
          directScore ??
          (queryParts.length > 1 ? scoreMenuTarget(pageTitle, menuTitle, query, queryParts) : null)

        if (combinedScore !== null) {
          hasMatchedChild = true
          matches.push({
            shortcut: {
              key: `${menu.value}:${page.value}`,
              menu: menu.value,
              menuTitleKey: menu.titleKey,
              page,
              icon: page.iconActivated,
            },
            score: combinedScore,
            order: order++,
          })
        }
      }

      if (!hasMatchedChild) {
        const menuScore = scoreMenuTarget(menuTitle, '', query, queryParts)
        if (menuScore !== null) {
          matches.push({
            shortcut: {
              key: menu.value,
              menu: menu.value,
              menuTitleKey: menu.titleKey,
              icon: menu.iconActivated,
            },
            score: menuScore,
            order: order++,
          })
        }
      }
    }

    matches.sort((a, b) => b.score - a.score || a.order - b.order)
    return matches.map(({ shortcut }) => shortcut)
  })

  const searchResultPageKeys = computed(() => {
    const keys = new Set<string>()
    for (const entry of options.searchResults.value) {
      const secondaryPage = options.getSearchEntrySecondaryPage(entry)
      keys.add(secondaryPage ? `${entry.menu}:${secondaryPage}` : entry.menu)
    }
    return keys
  })

  // 搜索结果已按匹配度排序，取每个页面首次出现的位置作为结果页的分组顺序。
  const searchResultSectionOrder = computed(() => {
    const order = new Map<string, number>()
    for (const entry of options.searchResults.value) {
      const secondaryPage = options.getSearchEntrySecondaryPage(entry)
      const key = secondaryPage ? `${entry.menu}:${secondaryPage}` : entry.menu
      if (!order.has(key)) order.set(key, order.size)
    }
    return order
  })

  const searchResultSections = computed<SearchResultSection[]>(() => {
    if (!options.isSearching.value) return []

    const sections: SearchResultSection[] = []
    for (const menu of options.visibleMenus.value) {
      if (!menu.pages) {
        if (menu.component && searchResultPageKeys.value.has(menu.value)) {
          sections.push({
            key: menu.value,
            menu: menu.value,
            menuTitleKey: menu.titleKey,
            component: menu.component,
          })
        }
        continue
      }

      for (const page of menu.pages) {
        const key = `${menu.value}:${page.value}`
        if (page.component && searchResultPageKeys.value.has(key)) {
          sections.push({
            key,
            menu: menu.value,
            menuTitleKey: menu.titleKey,
            page,
            component: page.component,
          })
        }
      }
    }

    return sections.sort(
      (a, b) =>
        (searchResultSectionOrder.value.get(a.key) ?? Number.MAX_SAFE_INTEGER) -
        (searchResultSectionOrder.value.get(b.key) ?? Number.MAX_SAFE_INTEGER),
    )
  })

  return {
    searchResultMenuShortcuts,
    searchResultSections,
  }
}
