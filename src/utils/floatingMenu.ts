function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

export interface DropdownPosition {
  top: number
  left: number
  width: number
  openUp: boolean
  maxHeight: number
}

/** 计算与触发器等宽的下拉菜单绝对位置，下方空间不足时自动向上翻转并限制最大高度 */
export function computeDropdownPosition(
  anchor: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'width'>,
  options: {
    desiredHeight: number
    maxHeight: number
    margin?: number
    viewportWidth?: number
    viewportHeight?: number
  },
): DropdownPosition {
  const margin = options.margin ?? 8
  const viewportWidth = options.viewportWidth ?? window.innerWidth
  const viewportHeight = options.viewportHeight ?? window.innerHeight
  const spaceBelow = viewportHeight - anchor.bottom - margin
  const spaceAbove = anchor.top - margin

  // 下方放不下且上方更宽敞时向上弹出；最大高度限制在所选方向的可用空间内
  const openUp =
    options.desiredHeight > 0
      ? spaceBelow < options.desiredHeight && spaceAbove > spaceBelow
      : false
  const availableSpace = openUp ? spaceAbove : spaceBelow
  const width = Math.min(anchor.width, Math.max(0, viewportWidth - margin * 2))
  const left = clamp(anchor.left, margin, Math.max(margin, viewportWidth - width - margin))

  return {
    top: openUp ? anchor.top : anchor.bottom,
    left,
    width,
    openUp,
    // 极端矮视口下也不能超过实际可用空间，否则仍会溢出贴边
    maxHeight: Math.max(Math.min(options.maxHeight, availableSpace), 0),
  }
}

export function computeFloatingMenuPosition(
  anchor: { top: number; right: number; bottom: number },
  viewportWidth: number,
  viewportHeight: number,
) {
  const inset = 8
  const gap = 8
  const availableWidth = Math.max(0, viewportWidth - inset * 2)
  const availableHeight = Math.max(0, viewportHeight - inset * 2)
  const width = Math.min(240, availableWidth)
  // 默认选项集完整展开约 470px；需与 VideoCardContextMenu 的 max-height 同步
  const preferredMaxHeight = Math.min(480, availableHeight)
  const left = clamp(anchor.right - width, inset, Math.max(inset, viewportWidth - width - inset))

  const spaceBelow = Math.max(0, viewportHeight - inset - anchor.bottom - gap)
  const spaceAbove = Math.max(0, anchor.top - gap - inset)
  const openBelow = spaceBelow >= preferredMaxHeight || spaceBelow >= spaceAbove
  const maxHeight = Math.min(preferredMaxHeight, openBelow ? spaceBelow : spaceAbove)

  // Anchor upward-opening menus by their bottom edge. Their actual height varies
  // with the visible option count, so subtracting the maximum height here would
  // leave an increasingly large gap as options are hidden.
  const top = openBelow ? `${anchor.bottom + gap}px` : undefined
  const bottom = openBelow ? undefined : `${viewportHeight - anchor.top + gap}px`

  return { left, top, bottom, width, maxHeight }
}
