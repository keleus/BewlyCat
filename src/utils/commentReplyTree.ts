// 共享原生评论区与动态预览的评论树几何与布局纯逻辑；本模块不访问浏览器或存储。
export interface CommentReplyAvatarAnchor {
  bottom: number
  centerX: number
  centerY: number
  left: number
  toggleY: number
}

export interface CommentReplyTreeBranch {
  childAnchors: CommentReplyAvatarAnchor[]
  collapsed: boolean
  /**
   * true（线条-收起主评论）：收起时折叠父节点本体，显示 + 与昵称
   * false（线条-不收起主评论）：收起时父节点保持完整显示，仅隐藏子回复
   */
  collapseParentBody: boolean
  key: string
  parentAnchor: CommentReplyAvatarAnchor
  parentAuthorName: string | null
  /** 平级收起后的 + 纵坐标；主干延伸至此，避免与上方连线断开 */
  trunkExtendY?: number
}

export function formatCommentReplyGuideCoordinate(value: number): string {
  return String(Math.round(value * 100) / 100)
}

export function getCommentReplyBranchExpandedToggleY(
  parentAnchor: CommentReplyAvatarAnchor,
  childAnchors: CommentReplyAvatarAnchor[],
  toggleHitRadius: number,
): number {
  if (childAnchors.length === 0)
    return Math.max(parentAnchor.bottom + toggleHitRadius, parentAnchor.toggleY)

  const branchEndY = childAnchors[childAnchors.length - 1].centerY
  const minimumY = parentAnchor.bottom + toggleHitRadius
  const maximumY = branchEndY - toggleHitRadius
  if (maximumY <= minimumY) return parentAnchor.bottom + (branchEndY - parentAnchor.bottom) / 2

  return Math.min(Math.max(parentAnchor.toggleY, minimumY), maximumY)
}

export function getCommentReplyBranchPath(
  branch: CommentReplyTreeBranch,
  branchRadius: number,
  toggleHitRadius: number,
): string | null {
  const coordinate = formatCommentReplyGuideCoordinate
  const { childAnchors, collapsed, collapseParentBody, parentAnchor, trunkExtendY } = branch
  const x = parentAnchor.centerX

  if (collapsed) {
    if (collapseParentBody) return `M ${coordinate(x)} ${coordinate(parentAnchor.centerY)}`

    // 折叠会改变布局，按钮与线条都以当前父评论的位置为准。
    const toggleY = getCommentReplyBranchToggleY(branch, toggleHitRadius)
    const startY = parentAnchor.bottom
    const endY = Math.max(toggleY + toggleHitRadius, parentAnchor.bottom + toggleHitRadius * 2)
    return [`M ${coordinate(x)} ${coordinate(startY)}`, `V ${coordinate(endY)}`].join(' ')
  }

  if (childAnchors.length === 0 && typeof trunkExtendY !== 'number') return null

  const pathCommands: string[] = []
  const childRadii = childAnchors.map((childAnchor) => {
    const horizontalGap = childAnchor.left - x
    if (horizontalGap <= 0) return 0
    const verticalRoom = Math.max(0, childAnchor.centerY - parentAnchor.bottom)
    if (verticalRoom <= 0) return 0
    return Math.min(branchRadius, horizontalGap, verticalRoom)
  })

  // 主干止于最后一条分支圆弧起点，避免竖线在拐角处多出一截；
  // 若有平级 +，再延伸到其位置
  let trunkEndY = parentAnchor.bottom
  if (childAnchors.length > 0) {
    const lastIndex = childAnchors.length - 1
    const lastChild = childAnchors[lastIndex]
    const lastRadius = childRadii[lastIndex]
    trunkEndY = lastChild.centerY - lastRadius
  }
  if (typeof trunkExtendY === 'number' && Number.isFinite(trunkExtendY))
    trunkEndY = Math.max(trunkEndY, trunkExtendY)

  if (trunkEndY > parentAnchor.bottom + 0.5) {
    pathCommands.push(
      `M ${coordinate(x)} ${coordinate(parentAnchor.bottom)}`,
      `V ${coordinate(trunkEndY)}`,
    )
  }

  // 从主干向每个可见子评论画水平分支（正圆弧，不超出竖线）
  childAnchors.forEach((childAnchor, index) => {
    const horizontalGap = childAnchor.left - x
    if (horizontalGap <= 0) return

    const radius = childRadii[index]
    if (radius <= 0) {
      pathCommands.push(
        `M ${coordinate(x)} ${coordinate(childAnchor.centerY)}`,
        `H ${coordinate(childAnchor.left)}`,
      )
      return
    }

    // 1/4 圆：从竖线 (x, cy-r) 转到水平 (x+r, cy)
    // SVG y 向下时，从左侧点到下侧点的短弧为 sweep=0（逆时针）
    pathCommands.push(
      `M ${coordinate(x)} ${coordinate(childAnchor.centerY - radius)}`,
      `A ${coordinate(radius)} ${coordinate(radius)} 0 0 0 ${coordinate(x + radius)} ${coordinate(childAnchor.centerY)}`,
      `H ${coordinate(childAnchor.left)}`,
    )
  })

  return pathCommands.length > 0 ? pathCommands.join(' ') : null
}

export function getCommentReplyBranchToggleY(
  branch: CommentReplyTreeBranch,
  toggleHitRadius: number,
): number {
  const { childAnchors, collapsed, collapseParentBody, parentAnchor } = branch
  if (collapsed) {
    if (collapseParentBody) return parentAnchor.centerY

    return Math.max(parentAnchor.bottom + toggleHitRadius, parentAnchor.toggleY)
  }

  return getCommentReplyBranchExpandedToggleY(parentAnchor, childAnchors, toggleHitRadius)
}

export interface CommentReplyFoldLike {
  expanded?: boolean
  list?: unknown[]
  loaded?: boolean
  loading?: boolean
  paginationStr?: string
}

/**
 * 累计加载模式（「加载更多」/「展开全部」）下合并前后页的原生 `fold` 状态：
 * - 单页跳转（`pageJump`）或未登录（`!hasUser`）时严格遵循当前页结果；
 * - 累计加载后续页返回空 `fold` 时保留此前已获取的 `fold` 入口（含展开态与已加载列表）；
 * - 后续页返回相同 `paginationStr` 且此前已展开/加载时保留交互状态，避免翻页收起已展开的折叠区。
 */
export function resolveMergedCommentReplyFold<TFold extends CommentReplyFoldLike>(
  previousFold: TFold | null | undefined,
  nextFold: TFold | null | undefined,
  options: { hasUser: boolean; pageJump: boolean },
): TFold | null {
  if (!options.hasUser) return null
  if (options.pageJump) return nextFold ?? null
  if (!previousFold) return nextFold ?? null
  if (!nextFold) return previousFold
  if (
    previousFold.paginationStr &&
    previousFold.paginationStr === nextFold.paginationStr &&
    (previousFold.loaded || previousFold.loading || previousFold.expanded)
  ) {
    return previousFold
  }
  return nextFold
}

/**
 * 写入单页缓存或脱离在途折叠请求恢复前剥离瞬态 `loading: true`，
 * 避免恢复一个已没有对应在途请求的永久加载态。
 */
export function sanitizeCommentReplyFoldForCache<TFold extends CommentReplyFoldLike>(
  fold: TFold | null | undefined,
): TFold | null {
  if (!fold) return null
  return fold.loading ? { ...fold, loading: false } : fold
}

/**
 * 在分页请求在途期间观察到 `this.fold` 写入时，判断是否应推进 `beforeFold` 快照：
 * - 同 `paginationStr` 已加载态（`nextFold.loaded`）：折叠请求成功或用户切换展开态，立即推进；
 * - 分页在途期间用户新触发折叠加载（`!beforeFold.loading && nextFold.loading`）：跟踪新的在途引用；
 * - `loading: true -> loading: false` 且未标记 `beforeFoldStillActive` 时推进（兼容未经过 `handleFoldToggle` 包装的结算）；
 *   若 `beforeFold` 仍处于 `handleFoldToggle` 在途期，则忽略同 token 未加载初始对象（原站 `getList` 覆写），避免丢弃即将到达的折叠结果。
 */
export function resolvePendingCommentReplyFoldTransition<TFold extends CommentReplyFoldLike>(
  beforeFold: TFold | null | undefined,
  nextFold: TFold | null | undefined,
  options?: { beforeFoldStillActive?: boolean },
): TFold | null | undefined {
  if (
    !beforeFold ||
    !nextFold ||
    nextFold === beforeFold ||
    !beforeFold.paginationStr ||
    nextFold.paginationStr !== beforeFold.paginationStr
  ) {
    return beforeFold
  }
  const isToggleLoaded = Boolean(nextFold.loaded)
  const isStartingLoad = !beforeFold.loading && Boolean(nextFold.loading)
  const isSettlingFromLoading =
    Boolean(beforeFold.loading) && !nextFold.loading && !options?.beforeFoldStillActive
  return isSettlingFromLoading || isToggleLoaded || isStartingLoad ? nextFold : beforeFold
}

/**
 * 判断待重排的回复节点组是否全部位于同一个连续的 Lit repeat 区块内。
 * 当 `this.list` 与 `this.newItems` 同时存在，或节点之间夹杂 `#fold`、
 * Lit part 边界注释（`<!--?lit$...$-->`）等外部节点时返回 null，
 * 调用方应退回纯 flex `order`，禁止跨区块搬运 DOM 节点。
 */
export function findSingleRepeatBlockInsertionReference<TNode>(
  childNodes: readonly TNode[],
  groups: readonly (readonly TNode[])[],
  litGroupStarts: ReadonlySet<TNode>,
): { hasReference: true; reference: TNode | null } | null {
  if (groups.length < 2 || litGroupStarts.size === 0) return null

  const groupStarts = new Set<TNode>()
  const groupNodes = new Set<TNode>()
  for (const group of groups) {
    if (group.length === 0) return null
    groupStarts.add(group[0])
    for (const node of group) {
      if (groupNodes.has(node)) return null
      groupNodes.add(node)
    }
  }

  let firstLitIndex = -1
  let lastLitEndIndex = -1
  let matchedLitGroups = 0
  for (let index = 0; index < childNodes.length; index += 1) {
    const node = childNodes[index]
    if (!litGroupStarts.has(node)) continue

    // Lit repeat 项固定为 3 个连续节点：<!----> host <!---->
    if (
      index + 2 >= childNodes.length ||
      !groupNodes.has(childNodes[index + 1]) ||
      !groupNodes.has(childNodes[index + 2])
    ) {
      return null
    }
    if (firstLitIndex === -1) firstLitIndex = index
    lastLitEndIndex = index + 2
    matchedLitGroups += 1
    index += 2
  }

  if (firstLitIndex === -1 || lastLitEndIndex === -1 || matchedLitGroups !== litGroupStarts.size)
    return null

  // 首个到最后一个 Lit repeat 项之间不能夹杂 #fold、Lit 边界注释或空白文本等外部节点
  for (let index = firstLitIndex; index <= lastLitEndIndex; index += 1) {
    if (!groupNodes.has(childNodes[index])) return null
  }

  let referenceIndex = lastLitEndIndex + 1
  while (referenceIndex < childNodes.length && groupStarts.has(childNodes[referenceIndex])) {
    referenceIndex += 1
  }
  return {
    hasReference: true,
    reference: referenceIndex < childNodes.length ? childNodes[referenceIndex] : null,
  }
}
