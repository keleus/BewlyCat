export const momentsPresets = ['double', 'left', 'right', 'immersive'] as const
export type MomentsPreset = (typeof momentsPresets)[number]
export const momentsContainers = ['left', 'top', 'right'] as const
export type MomentsContainer = (typeof momentsContainers)[number]

export const momentsVisibilityKeys = {
  user: 'momentsSidebarShowUserCard',
  publish: 'momentsSidebarShowPublish',
  live: 'momentsSidebarShowLive',
  hotSearch: 'momentsSidebarShowHotSearch',
  frequent: 'momentsShowUpList',
  pinned: 'momentsShowPinnedUsers',
  groups: 'momentsShowPinnedGroups',
} as const
export type MomentsWidget = keyof typeof momentsVisibilityKeys
export type MomentsContainers = Record<MomentsContainer, MomentsWidget[]>

const defaultContainers: MomentsContainers = {
  left: ['user', 'publish', 'live'],
  top: ['groups', 'frequent', 'pinned'],
  right: ['hotSearch'],
}
export const defaultMomentsSpacing = {
  sectionGap: 12,
  cardColumnGap: 12,
  cardRowGap: 12,
} as const
export const momentsSizeLimits = {
  sidebarWidth: { min: 208, max: 360, step: 4 },
  cardMaxWidth: { min: 360, max: 960, step: 4 },
  pageMaxWidth: { min: 720, max: 3840, step: 8 },
  sectionGap: { min: 4, max: 32, step: 2 },
  cardColumnGap: { min: 4, max: 32, step: 2 },
  cardRowGap: { min: 4, max: 32, step: 2 },
} as const
export interface MomentsLayout {
  preset: MomentsPreset
  containers: MomentsContainers
  sidebarWidth: number
  /** 0 保留按实际列数计算的卡片宽度上限。 */
  cardMaxWidth: number
  pageMaxWidth: number
  /** 侧栏与中间流、顶部分类栏与内容以及侧栏/顶部组件块之间的间距（px）。 */
  sectionGap: number
  /** 多列动态卡片之间的水平间距（px）。 */
  cardColumnGap: number
  /** 同列动态卡片之间的纵向间距（px）。 */
  cardRowGap: number
}

export function acceptsMomentsWidget(container: MomentsContainer, widget: MomentsWidget) {
  return container !== 'top' || (widget !== 'user' && widget !== 'hotSearch')
}

// 插入位置按移动前的列表计算，末尾和空容器都可以作为落点。
export function moveMomentsWidget(
  containers: MomentsContainers,
  widget: MomentsWidget,
  target: MomentsContainer,
  index: number,
) {
  const source = momentsContainers.find((key) => containers[key].includes(widget))
  if (
    !source ||
    !momentsContainers.includes(target) ||
    !acceptsMomentsWidget(target, widget) ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > containers[target].length
  )
    return containers

  const from = containers[source].indexOf(widget)
  const to = source === target && from < index ? index - 1 : index
  if (source === target && from === to) return containers
  const next = {
    ...containers,
    [source]: [...containers[source]],
    [target]: [...containers[target]],
  }
  next[source].splice(from, 1)
  next[target].splice(to, 0, widget)
  return next
}

export function normalizeMomentsLayout(value?: unknown): MomentsLayout {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<MomentsLayout> & {
    gap?: unknown
  }
  const containers: MomentsContainers = { left: [], top: [], right: [] }
  const seen = new Set<MomentsWidget>()
  function append(key: MomentsContainer, widgets: MomentsWidget[]) {
    for (const widget of widgets) {
      if (
        typeof widget !== 'string' ||
        !Object.hasOwn(momentsVisibilityKeys, widget) ||
        seen.has(widget) ||
        !acceptsMomentsWidget(key, widget)
      )
        continue
      seen.add(widget)
      containers[key].push(widget)
    }
  }
  for (const key of momentsContainers) {
    const widgets = raw.containers?.[key]
    if (Array.isArray(widgets)) append(key, widgets)
  }
  // 隐藏由显示开关决定，缺失或非法的位置回到默认容器。
  for (const key of momentsContainers) append(key, defaultContainers[key])

  // 兼容旧版单一 gap 字段：正数平滑迁移到三个独立间距，0 或缺省使用新版紧凑默认值。
  const legacyGap =
    typeof raw.gap === 'number' && Number.isFinite(raw.gap) && raw.gap > 0 ? raw.gap : undefined

  function size(key: keyof typeof momentsSizeLimits, fallback: number, legacyFallback?: number) {
    const input = raw[key]
    const resolved =
      typeof input === 'number' && Number.isFinite(input) && input !== 0 ? input : legacyFallback
    if (resolved === undefined) return fallback
    const { min, max, step } = momentsSizeLimits[key]
    return Math.min(max, Math.max(min, Math.round(resolved / step) * step))
  }
  return {
    preset: momentsPresets.find((p) => p === raw.preset) ?? 'double',
    containers,
    sidebarWidth: size('sidebarWidth', 248),
    cardMaxWidth: size('cardMaxWidth', 0),
    pageMaxWidth: size('pageMaxWidth', 2560),
    sectionGap: size('sectionGap', defaultMomentsSpacing.sectionGap, legacyGap),
    cardColumnGap: size('cardColumnGap', defaultMomentsSpacing.cardColumnGap, legacyGap),
    cardRowGap: size('cardRowGap', defaultMomentsSpacing.cardRowGap, legacyGap),
  }
}

type VisibilitySettings = Record<(typeof momentsVisibilityKeys)[MomentsWidget], boolean | null>

export function normalizeMomentsVisibility(settings: VisibilitySettings) {
  // 旧版的经常访问开关同时控制整条导航，拆分时只继承一次。
  for (const key of Object.values(momentsVisibilityKeys)) {
    if (typeof settings[key] !== 'boolean')
      settings[key] =
        key === 'momentsShowPinnedUsers' || key === 'momentsShowPinnedGroups'
          ? settings.momentsShowUpList !== false
          : true
  }
}

export function resolveMomentsContainers(
  layout: MomentsLayout,
  settings: VisibilitySettings,
  editing: boolean,
) {
  const { preset, containers } = layout
  const result: MomentsContainers = { left: [], top: [], right: [] }
  if (preset === 'immersive' && !editing) return result
  for (const key of momentsContainers) {
    // 单栏合并两侧，切回双栏仍保留原位置与顺序。
    const target = key !== 'top' && (preset === 'left' || preset === 'right') ? preset : key
    for (const widget of containers[key]) {
      if (editing || settings[momentsVisibilityKeys[widget]] !== false) result[target].push(widget)
    }
  }
  return result
}

export const defaultCardWidths = [0, 720, 610, 520, 440]

export function calculateMomentsGrid(
  layout: MomentsLayout,
  width: number,
  columns: string,
  containers: MomentsContainers,
) {
  const available = Math.max(1, Math.min(Math.floor(width), layout.pageMaxWidth))
  const preferred = ['1', '2', '3', '4'].includes(columns) ? Number(columns) : 2
  const sidebar = layout.sidebarWidth + layout.sectionGap
  const gap = layout.cardColumnGap
  const wantLeft = containers.left.length > 0
  const wantRight = containers.right.length > 0
  // 与旧布局一致，先减少列数，再依次收起右、左栏。
  for (const [left, right] of [
    [wantLeft, wantRight],
    [wantLeft, false],
    [false, false],
  ]) {
    const budget = available - (Number(left) + Number(right)) * sidebar
    for (let cols = preferred; cols >= 1; cols--) {
      const cardWidth = Math.floor((budget - gap * (cols - 1)) / cols)
      if (cardWidth >= 260)
        return {
          left,
          right,
          cols,
          cardWidth: Math.min(layout.cardMaxWidth || defaultCardWidths[cols], cardWidth),
        }
    }
  }
  return { left: false, right: false, cols: 1, cardWidth: available }
}
