import type { ComputedRef, InjectionKey, Ref } from 'vue'
import { computed, inject, onScopeDispose, provide, shallowReactive } from 'vue'

export interface SettingsSearchFilter {
  /** 搜索框是否有有效的筛选关键词。 */
  active: ComputedRef<boolean>
  /** 全站搜索结果对应的设置标题。 */
  matchedTitles: ComputedRef<Set<string>>
  /** 全站搜索结果对应的设置唯一键（用于区分同名设置项）。 */
  matchedKeys: ComputedRef<Set<string>>
}

export const settingsSearchFilterKey: InjectionKey<SettingsSearchFilter> =
  Symbol('settings-search-filter')

interface SettingsSearchNode extends SettingsSearchFilter {
  /** 祖先命中标题时，子项应一并保留，避免只显示标题而丢失控件。 */
  forceVisible: ComputedRef<boolean>
  registerChild: (visible: Ref<boolean>) => void
  unregisterChild: (visible: Ref<boolean>) => void
}

export const settingsSearchNodeKey: InjectionKey<SettingsSearchNode> =
  Symbol('settings-search-node')

export function provideSettingsSearchFilter(
  active: ComputedRef<boolean>,
  matchedTitles: ComputedRef<Set<string>>,
  matchedKeys: ComputedRef<Set<string>>,
) {
  provide(settingsSearchFilterKey, { active, matchedTitles, matchedKeys })
}

/**
 * 可搜索节点。自身标题或唯一键命中时整项保留并强制显示所有子控件；
 * 自身未命中但存在命中的子节点时，保留父级结构用于承载匹配结果。
 */
export function useSettingsSearchNode(
  title: () => string | undefined,
  options: {
    searchable?: boolean
    /** 为 true 时在搜索结果视图中隐藏（用于跨页镜像快捷项，避免搜索结果重复出现）。 */
    excludeFromSearch?: boolean
    /** 设置项唯一键；提供时优先按键匹配，避免同页内同名设置误命中。 */
    searchKey?: () => string | undefined
  } = {},
) {
  const searchable = options.searchable ?? true
  const filter = inject(settingsSearchFilterKey, null)
  const parent = inject(settingsSearchNodeKey, null)

  if (!filter || !searchable)
    return { visible: computed(() => true), selfMatch: computed(() => false) }

  if (options.excludeFromSearch) {
    return {
      visible: computed(() => !filter.active.value),
      selfMatch: computed(() => false),
    }
  }

  const children = shallowReactive(new Set<Ref<boolean>>())
  const hasVisibleChild = computed(() => {
    for (const child of children) {
      if (child.value) return true
    }
    return false
  })
  const inheritedForceVisible = parent?.forceVisible ?? computed(() => false)
  const normalizedTitle = computed(() => title()?.trim() ?? '')
  const normalizedKey = computed(() => options.searchKey?.()?.trim() ?? '')
  const selfMatch = computed(() => {
    if (!filter.active.value) return false
    if (normalizedKey.value.length > 0) return filter.matchedKeys.value.has(normalizedKey.value)
    return normalizedTitle.value.length > 0 && filter.matchedTitles.value.has(normalizedTitle.value)
  })
  const forceVisible = computed(() => inheritedForceVisible.value || selfMatch.value)
  const visible = computed(
    () => !filter.active.value || forceVisible.value || hasVisibleChild.value,
  )

  if (parent) {
    parent.registerChild(visible)
    onScopeDispose(() => parent.unregisterChild(visible))
  }

  provide(settingsSearchNodeKey, {
    ...filter,
    forceVisible,
    registerChild: (visibleRef) => children.add(visibleRef),
    unregisterChild: (visibleRef) => children.delete(visibleRef),
  })

  return { visible, selfMatch }
}
