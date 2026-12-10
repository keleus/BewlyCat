import { nextTick } from 'vue'

const REMOVE_ANIMATION_DURATION = 300
const REMOVE_ANIMATION_EASING = 'cubic-bezier(0.2, 0, 0, 1)'
const GHOST_ATTR = 'data-bew-leaving-ghost'

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

export function findListItemElement(
  container: HTMLElement | null | undefined,
  key: string,
): HTMLElement | null {
  if (!container) return null
  for (const child of Array.from(container.children)) {
    if (
      child instanceof HTMLElement &&
      !child.hasAttribute(GHOST_ATTR) &&
      child.dataset.listKey === key
    ) {
      return child
    }
  }
  return null
}

/**
 * 仅在删除单条列表项时执行离场与可见后续项的 FLIP 补位动画，
 * 替代整表 TransitionGroup（后者在分页追加等每次更新都会全量读取所有已有行的 getBoundingClientRect）。
 */
export function animateListRemoval(
  container: HTMLElement | null | undefined,
  removedKey: string,
  commitRemoval: () => void,
) {
  const removedElement = findListItemElement(container, removedKey)
  if (
    !container ||
    !removedElement ||
    !removedElement.isConnected ||
    prefersReducedMotion() ||
    typeof removedElement.animate !== 'function'
  ) {
    commitRemoval()
    return
  }

  const removedRect = removedElement.getBoundingClientRect()
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight
  const removedInView = removedRect.bottom > 0 && removedRect.top < viewportHeight
  if (!removedInView || removedRect.height <= 0) {
    commitRemoval()
    return
  }

  // 只测量视口内及下方一小段缓冲内的后续兄弟节点，避免长列表全量重排
  const maxTrackTop = viewportHeight + removedRect.height + 120
  const followingItems: Array<{ el: HTMLElement; oldTop: number }> = []
  let cursor = removedElement.nextElementSibling
  while (cursor) {
    if (cursor instanceof HTMLElement && !cursor.hasAttribute(GHOST_ATTR)) {
      const rect = cursor.getBoundingClientRect()
      if (rect.top > maxTrackTop) break
      followingItems.push({ el: cursor, oldTop: rect.top })
    }
    cursor = cursor.nextElementSibling
  }

  // 用脱离文档流的视觉替身播放离场动画，避免阻塞或干扰 Vue 对真实列表节点的更新
  const ghost = removedElement.cloneNode(true) as HTMLElement
  ghost.setAttribute(GHOST_ATTR, 'true')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.setAttribute('inert', '')
  ghost.style.position = 'absolute'
  ghost.style.top = `${removedElement.offsetTop}px`
  ghost.style.left = `${removedElement.offsetLeft}px`
  ghost.style.width = `${removedRect.width}px`
  ghost.style.height = `${removedRect.height}px`
  ghost.style.margin = '0'
  ghost.style.pointerEvents = 'none'
  ghost.style.zIndex = '1'
  container.appendChild(ghost)

  const leaveAnimation = ghost.animate(
    [
      { opacity: 1, transform: 'translateY(0)' },
      { opacity: 0, transform: 'translateY(-24px)' },
    ],
    {
      duration: REMOVE_ANIMATION_DURATION,
      easing: REMOVE_ANIMATION_EASING,
      fill: 'forwards',
    },
  )
  const cleanupGhost = () => ghost.remove()
  leaveAnimation.onfinish = cleanupGhost
  leaveAnimation.oncancel = cleanupGhost

  commitRemoval()

  if (!followingItems.length) return
  void nextTick(() => {
    const deltas: Array<{ el: HTMLElement; dy: number }> = []
    for (const item of followingItems) {
      if (!item.el.isConnected) continue
      const newTop = item.el.getBoundingClientRect().top
      const dy = item.oldTop - newTop
      if (Math.abs(dy) > 0.5) deltas.push({ el: item.el, dy })
    }
    for (const { el, dy } of deltas) {
      el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], {
        duration: REMOVE_ANIMATION_DURATION,
        easing: REMOVE_ANIMATION_EASING,
      })
    }
  })
}
