<script lang="ts">
let activeBarCloser: (() => void) | null = null
let instanceCounter = 0

export const WATCH_LATER_ACTION_OPEN_DELAY_MS = 120
export const WATCH_LATER_ACTION_CLOSE_DELAY_MS = 250
</script>

<script setup lang="ts">
import type { CSSProperties } from 'vue'
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'

import ALink from '~/components/ALink.vue'
import Tooltip from '~/components/Tooltip.vue'
import type { BewlyAppProvider } from '~/composables/useAppProvider'
import { settings } from '~/logic'
import {
  computeWatchLaterAvailableHorizontalWidth,
  computeWatchLaterVerticalMenuLayout,
  createHoverRevealClickGuard,
  isElementFocusWithin,
  isHiddenControlForPointerEvent,
  isHoverNonePointerEnvironment,
  isTouchPointerEvent,
  isWatchLaterTriggerVisible,
  WATCH_LATER_HOVER_PANEL_GUARD_MS,
} from '~/utils/watchLater'

type OpenSource = 'hover' | 'touch' | 'keyboard'

interface ActiveActionSession {
  id: number
  itemKey: string | number
}

const props = withDefaults(
  defineProps<{
    /** 当前条目唯一标识；虚拟卡片复用切项时自动收起并清理状态 */
    itemKey: string | number
    /** 列表播放链接（/list/watchlater?bvid=...） */
    playlistUrl: string
    /** 普通视频页链接（/video/...） */
    videoPageUrl: string
    /** 遵循的链接打开模式来源 */
    linkType: 'videoCard' | 'topBar'
    /** 触发按钮视觉底衬：封面暗底或常规表面 */
    surface?: 'overlay' | 'surface'
    /** 紧凑尺寸（Pop 卡片 / 纵卡封面） */
    compact?: boolean
    /** 是否在展开栏中包含「列表播放」项（纵卡左上角已独立保留该图标时传 false 避免重复） */
    includePlaylistPlay?: boolean
    /** 移除请求进行中或已移除，禁止重入 */
    removing?: boolean
    /** 是否包含原卡片「更多操作」菜单入口 */
    showMoreOptions?: boolean
    /** 计算向左展开可用宽度的宿主选择器 */
    boundsSelector?: string
    /** 向左展开时必须避让的同卡片元素选择器（例如纵卡左上角列表播放图标） */
    avoidSelector?: string
    /** 纵向回退菜单挂载容器；Pop 传入根容器保持在同一悬停树内 */
    menuContainer?: HTMLElement | null
    /** 触发器实际所在的滚动裁切容器（如 Pop 内部 `<main>`） */
    scrollClipContainer?: HTMLElement | null
    /** 是否常驻显示触发按钮 */
    alwaysVisible?: boolean
  }>(),
  {
    surface: 'surface',
    compact: false,
    includePlaylistPlay: true,
    removing: false,
    showMoreOptions: false,
    boundsSelector: undefined,
    avoidSelector: undefined,
    menuContainer: null,
    scrollClipContainer: null,
    alwaysVisible: false,
  },
)

const emit = defineEmits<{
  openAndRemove: []
  remove: []
  moreOptions: [anchor: HTMLElement]
  openChange: [open: boolean]
}>()

const { t } = useI18n()
const app = inject<BewlyAppProvider | undefined>('BEWLY_APP', undefined)

const panelIdPrefix = `bew-watch-later-actions-${++instanceCounter}`
const DIRECT_REMOVE_GUARD_MS = 300

const rootRef = ref<HTMLElement | null>(null)
const anchorRef = ref<HTMLElement | null>(null)
const triggerRef = ref<HTMLButtonElement | null>(null)
const removeBtnRef = ref<HTMLButtonElement | null>(null)
const trayRef = ref<HTMLElement | null>(null)
const verticalMenuRef = ref<HTMLElement | null>(null)
const verticalMenuListRef = ref<HTMLElement | null>(null)

const isOpen = ref(false)
const activeSession = ref<ActiveActionSession | null>(null)
const layoutMode = ref<'horizontal' | 'vertical'>('horizontal')
const openSource = ref<OpenSource>('hover')
const opensUpward = ref(false)
const verticalMenuStyles = ref<CSSProperties>({})
const isDirectRemoveLocked = ref(false)

const isPointerInsideAnchor = ref(false)
const isPointerInsideMenu = ref(false)

let sessionSeq = 0
let openTimer: ReturnType<typeof setTimeout> | null = null
let closeTimer: ReturnType<typeof setTimeout> | null = null
let directRemoveUnlockTimer: ReturnType<typeof setTimeout> | null = null
let repositionRaf = 0
let globalListenersBound = false
let scrollRoot: ShadowRoot | undefined
let boundScrollClipContainer: HTMLElement | null = null
let lastTriggerPointerType: string | null = null
let isSwitchingLayout = false
let isPointerDownInsideRegion = false
let armedRemoveItemKey: string | number | null = null
let autoHoverOpenedAt: number | null = null
let panelPointerDownBlocked = false
let boundRevealHost: HTMLElement | null = null
let isHostHovered = false
let disposed = false

const hoverRevealGuard = createHoverRevealClickGuard()

const teleportTarget = computed(() => props.menuContainer ?? app?.mainAppRef.value ?? null)
const isTouchOnlyMode = computed(() => settings.value.touchScreenOptimization)
const activePanelId = computed(() =>
  activeSession.value ? `${panelIdPrefix}-${activeSession.value.id}` : undefined,
)

function getMonotonicNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

function isAlwaysVisibleControl(): boolean {
  return props.alwaysVisible || isTouchOnlyMode.value || isHoverNonePointerEnvironment()
}

function isAlreadyVisibleForPointer(): boolean {
  return isAlwaysVisibleControl() || isOpen.value
}

function isAlreadyVisibleBeforeEnter(): boolean {
  return isAlreadyVisibleForPointer() || isElementFocusWithin(boundRevealHost)
}

function handleRevealHostPointerEnter(event: PointerEvent) {
  if (isTouchPointerEvent(event)) return
  isHostHovered = true
  // 控件在进入前已因聚焦、展开或常驻而清晰可见时，首次鼠标点击不应被划入保护误吞
  if (isAlreadyVisibleBeforeEnter()) {
    hoverRevealGuard.reset()
    return
  }
  hoverRevealGuard.markEntered()
}

function handleRevealHostPointerLeave(event: PointerEvent) {
  if (isTouchPointerEvent(event)) return
  isHostHovered = false
  hoverRevealGuard.markLeft()
}

function bindRevealHostListeners() {
  const host = rootRef.value?.closest<HTMLElement>('.watch-later-action-host') ?? rootRef.value
  if (boundRevealHost === host) return
  unbindRevealHostListeners()
  if (!host) return
  boundRevealHost = host
  host.addEventListener('pointerenter', handleRevealHostPointerEnter)
  host.addEventListener('pointerleave', handleRevealHostPointerLeave)
}

function unbindRevealHostListeners() {
  if (!boundRevealHost) return
  boundRevealHost.removeEventListener('pointerenter', handleRevealHostPointerEnter)
  boundRevealHost.removeEventListener('pointerleave', handleRevealHostPointerLeave)
  boundRevealHost = null
  isHostHovered = false
  hoverRevealGuard.reset()
}

function clearOpenTimer() {
  if (openTimer !== null) {
    clearTimeout(openTimer)
    openTimer = null
  }
}

function clearCloseTimer() {
  if (closeTimer !== null) {
    clearTimeout(closeTimer)
    closeTimer = null
  }
}

function clearDirectRemoveLock() {
  if (directRemoveUnlockTimer !== null) {
    clearTimeout(directRemoveUnlockTimer)
    directRemoveUnlockTimer = null
  }
  isDirectRemoveLocked.value = false
}

function clearBarTimers() {
  clearOpenTimer()
  clearCloseTimer()
  if (repositionRaf) {
    cancelAnimationFrame(repositionRaf)
    repositionRaf = 0
  }
}

function isScrollableOverflow(value: string): boolean {
  return value === 'auto' || value === 'scroll' || value === 'hidden' || value === 'clip'
}

function findClippingAncestor(element: HTMLElement): HTMLElement | null {
  let current = element.parentElement
  while (current && current !== document.body && current !== document.documentElement) {
    const style = window.getComputedStyle(current)
    if (isScrollableOverflow(style.overflowX) || isScrollableOverflow(style.overflowY)) {
      return current
    }
    current = current.parentElement
  }
  return null
}

function resolveBoundsElement(): HTMLElement | null {
  const root = rootRef.value
  if (!root || !props.boundsSelector) return null

  const ancestor = root.closest<HTMLElement>(props.boundsSelector)
  if (ancestor) return ancestor

  const host = root.closest<HTMLElement>('.watch-later-action-host')
  if (host) {
    if (host.matches(props.boundsSelector)) return host
    const withinHost = host.querySelector<HTMLElement>(props.boundsSelector)
    if (withinHost) return withinHost
  }

  return root.parentElement?.querySelector<HTMLElement>(props.boundsSelector) ?? null
}

function resolveScrollClipElement(): HTMLElement | null {
  if (props.scrollClipContainer) return props.scrollClipContainer
  return triggerRef.value ? findClippingAncestor(triggerRef.value) : null
}

function resolveAvoidElement(): HTMLElement | null {
  const root = rootRef.value
  if (!root || !props.avoidSelector) return null
  const host = root.closest<HTMLElement>('.watch-later-action-host') ?? resolveBoundsElement()
  return host?.querySelector<HTMLElement>(props.avoidSelector) ?? null
}

function estimateHorizontalWidth(): number {
  const buttonCount = (props.includePlaylistPlay ? 1 : 0) + 2 + (props.showMoreOptions ? 1 : 0) + 1
  const btnSize = props.compact ? 28 : 30
  const pad = props.compact ? 3 : 4
  const gap = 4
  const dividerExtra = props.showMoreOptions ? 5 : 0
  return buttonCount * btnSize + (buttonCount - 1) * gap + pad * 2 + dividerExtra
}

function getAvailableHorizontalWidth(): number {
  const trigger = triggerRef.value
  if (!trigger) return 0

  const trayPad = props.compact ? 3 : 4
  const clipEl = resolveScrollClipElement() ?? props.menuContainer

  return computeWatchLaterAvailableHorizontalWidth({
    triggerRect: trigger.getBoundingClientRect(),
    removeRect: removeBtnRef.value?.getBoundingClientRect() ?? null,
    boundsRect: resolveBoundsElement()?.getBoundingClientRect() ?? null,
    clipRect: clipEl?.getBoundingClientRect() ?? null,
    avoidRect: resolveAvoidElement()?.getBoundingClientRect() ?? null,
    viewportWidth: window.innerWidth,
    inset: 8,
    avoidGap: 8,
    removeGap: trayPad,
    trayRightOverhang: trayPad,
  })
}

function updateVerticalMenuPosition() {
  const trigger = triggerRef.value
  if (!trigger) return

  const measuredHeight = verticalMenuRef.value?.getBoundingClientRect().height || 0
  const layout = computeWatchLaterVerticalMenuLayout({
    triggerRect: trigger.getBoundingClientRect(),
    containerRect: props.menuContainer?.getBoundingClientRect() ?? null,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    preferredWidth: props.compact ? 184 : 204,
    estimatedHeight: measuredHeight || (props.showMoreOptions ? 168 : 128),
    maxHeight: 360,
  })

  opensUpward.value = layout.opensUpward
  verticalMenuStyles.value = {
    position: layout.position,
    left: `${layout.left}px`,
    top: layout.top !== undefined ? `${layout.top}px` : undefined,
    bottom: layout.bottom !== undefined ? `${layout.bottom}px` : undefined,
    width: `${layout.width}px`,
    maxHeight: `${layout.maxHeight}px`,
    '--wl-menu-bridge-left': `${layout.bridgeLeft}px`,
    '--wl-menu-bridge-width': `${layout.bridgeWidth}px`,
  }
}

function getInteractiveItems(): HTMLElement[] {
  const container = layoutMode.value === 'vertical' ? verticalMenuRef.value : trayRef.value
  if (!container) return []

  return Array.from(
    container.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)'),
  ).filter((el) => el !== triggerRef.value)
}

function scrollMenuItemIntoView(item: HTMLElement) {
  const list = verticalMenuListRef.value
  if (!list || layoutMode.value !== 'vertical' || !list.contains(item)) return

  const listRect = list.getBoundingClientRect()
  const itemRect = item.getBoundingClientRect()
  if (listRect.height <= 0 || itemRect.height <= 0) return

  const pad = Math.min(4, Math.max(0, Math.floor((listRect.height - itemRect.height) / 2)))
  if (itemRect.top < listRect.top + pad) {
    list.scrollTop = Math.max(0, list.scrollTop - (listRect.top + pad - itemRect.top))
  } else if (itemRect.bottom > listRect.bottom - pad) {
    const maxScroll = Math.max(0, list.scrollHeight - list.clientHeight)
    list.scrollTop = Math.min(
      maxScroll,
      list.scrollTop + (itemRect.bottom - (listRect.bottom - pad)),
    )
  }
}

function focusActionItem(item: HTMLElement | undefined) {
  if (!item) return
  item.focus({ preventScroll: true })
  scrollMenuItemIntoView(item)
}

function focusFirstItem() {
  focusActionItem(getInteractiveItems()[0])
}

function isNodeInsideActionRegion(node: EventTarget | null): boolean {
  if (!(node instanceof Node)) return false
  return Boolean(anchorRef.value?.contains(node) || verticalMenuRef.value?.contains(node))
}

function getActiveElementInRoot(container?: Element | null): Element | null {
  const rootNode = (container ?? rootRef.value)?.getRootNode()
  if (rootNode instanceof ShadowRoot || rootNode instanceof Document) {
    return rootNode.activeElement
  }
  return document.activeElement
}

function isControlHiddenForPointer(event: Event): boolean {
  return isHiddenControlForPointerEvent(rootRef.value, event)
}

function handleDocumentPointerDown(event: PointerEvent) {
  if (!isOpen.value) return
  const path = event.composedPath()
  if (
    (anchorRef.value && path.includes(anchorRef.value)) ||
    (verticalMenuRef.value && path.includes(verticalMenuRef.value))
  ) {
    return
  }
  closeBar(false)
}

function handleViewportOrScrollChange(event?: Event) {
  if (!isOpen.value || repositionRaf) return
  if (
    event?.type === 'scroll' &&
    event.target instanceof Node &&
    verticalMenuRef.value?.contains(event.target)
  ) {
    return
  }

  repositionRaf = requestAnimationFrame(() => {
    repositionRaf = 0
    if (disposed || !isOpen.value) return

    const trigger = triggerRef.value
    if (!trigger || !trigger.isConnected) {
      closeBar(false)
      return
    }

    const triggerRect = trigger.getBoundingClientRect()
    const viewportRect = {
      top: 0,
      left: 0,
      right: window.innerWidth,
      bottom: window.innerHeight,
      width: window.innerWidth,
      height: window.innerHeight,
    }
    const scrollClipRect = resolveScrollClipElement()?.getBoundingClientRect() ?? null

    if (
      !isWatchLaterTriggerVisible(triggerRect, viewportRect) ||
      (scrollClipRect && !isWatchLaterTriggerVisible(triggerRect, scrollClipRect))
    ) {
      closeBar(false)
      return
    }

    if (layoutMode.value === 'vertical') {
      syncVerticalMenuPositionAndFocusedItem()
    } else if (
      trayRef.value &&
      Math.ceil(trayRef.value.scrollWidth) > getAvailableHorizontalWidth()
    ) {
      void switchHorizontalToVertical()
    }
  })
}

function syncVerticalMenuPositionAndFocusedItem() {
  const session = activeSession.value
  if (!session || layoutMode.value !== 'vertical') return

  const prevMaxHeight = verticalMenuStyles.value.maxHeight
  const prevOpensUpward = opensUpward.value
  updateVerticalMenuPosition()
  if (
    verticalMenuStyles.value.maxHeight === prevMaxHeight &&
    opensUpward.value === prevOpensUpward
  ) {
    return
  }

  const { id: sessionId, itemKey } = session
  void nextTick(() => {
    if (!isSessionActive(sessionId, itemKey) || layoutMode.value !== 'vertical') return
    const activeEl = getActiveElementInRoot(verticalMenuRef.value)
    if (activeEl instanceof HTMLElement && verticalMenuListRef.value?.contains(activeEl)) {
      scrollMenuItemIntoView(activeEl)
    }
  })
}

async function switchHorizontalToVertical() {
  const session = activeSession.value
  if (!session || layoutMode.value === 'vertical') return

  const activeEl = getActiveElementInRoot()
  const wasFocusInTray = Boolean(activeEl && trayRef.value?.contains(activeEl))
  const focusedActionId =
    activeEl instanceof Element
      ? (activeEl.closest<HTMLElement>('[data-action-id]')?.dataset.actionId ?? null)
      : null

  isSwitchingLayout = true
  layoutMode.value = 'vertical'
  try {
    await nextTick()
    if (!isSessionActive(session.id, session.itemKey)) return
    updateVerticalMenuPosition()

    if (wasFocusInTray) {
      await nextTick()
      if (!isSessionActive(session.id, session.itemKey)) return
      const nextTarget =
        (focusedActionId
          ? verticalMenuRef.value?.querySelector<HTMLElement>(
              `[data-action-id="${focusedActionId}"]:not(:disabled)`,
            )
          : null) ?? getInteractiveItems()[0]
      if (nextTarget) {
        focusActionItem(nextTarget)
      } else if (triggerRef.value?.isConnected) {
        triggerRef.value.focus({ preventScroll: true })
      }
    }
  } finally {
    isSwitchingLayout = false
  }
}

function bindGlobalListeners() {
  if (globalListenersBound) return
  const root = rootRef.value?.getRootNode()
  scrollRoot = root instanceof ShadowRoot ? root : undefined
  boundScrollClipContainer = resolveScrollClipElement()
  document.addEventListener('pointerdown', handleDocumentPointerDown, true)
  boundScrollClipContainer?.addEventListener('scroll', handleViewportOrScrollChange, {
    passive: true,
  })
  scrollRoot?.addEventListener('scroll', handleViewportOrScrollChange, {
    capture: true,
    passive: true,
  })
  window.addEventListener('scroll', handleViewportOrScrollChange, {
    capture: true,
    passive: true,
  })
  window.addEventListener('resize', handleViewportOrScrollChange, { passive: true })
  window.visualViewport?.addEventListener('resize', handleViewportOrScrollChange)
  globalListenersBound = true
}

function unbindGlobalListeners() {
  if (!globalListenersBound) return
  document.removeEventListener('pointerdown', handleDocumentPointerDown, true)
  boundScrollClipContainer?.removeEventListener('scroll', handleViewportOrScrollChange)
  boundScrollClipContainer = null
  scrollRoot?.removeEventListener('scroll', handleViewportOrScrollChange, { capture: true })
  scrollRoot = undefined
  window.removeEventListener('scroll', handleViewportOrScrollChange, { capture: true })
  window.removeEventListener('resize', handleViewportOrScrollChange)
  window.visualViewport?.removeEventListener('resize', handleViewportOrScrollChange)
  globalListenersBound = false
}

const closeFromOutsideRegistry = () => closeBar(false)

function isSessionActive(sessionId: number, expectedItemKey: string | number): boolean {
  return (
    !disposed &&
    isOpen.value &&
    !props.removing &&
    activeSession.value?.id === sessionId &&
    activeSession.value?.itemKey === expectedItemKey &&
    props.itemKey === expectedItemKey
  )
}

/** 面板关闭/退场瞬间立即失活 DOM 并移除旧 id，防止离场期间误触发或重复 ID。 */
function markPanelLeaving(el: Element | null | undefined) {
  if (!(el instanceof HTMLElement)) return
  el.removeAttribute('id')
  el.dataset.actionLeaving = '1'
  el.inert = true
  el.setAttribute('aria-hidden', 'true')
  el.style.pointerEvents = 'none'
  el.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
    button.disabled = true
  })
  el.querySelectorAll<HTMLElement>('a[href], button').forEach((node) => {
    node.tabIndex = -1
  })
}

function isPanelEventActive(event: Event): boolean {
  if (disposed || !isOpen.value || props.removing || !activeSession.value) return false
  const target =
    event.currentTarget instanceof Element
      ? event.currentTarget
      : event.target instanceof Element
        ? event.target
        : null
  const panel = target?.closest<HTMLElement>('[data-action-session]')
  if (!panel || panel.inert || panel.dataset.actionLeaving === '1') return false
  if (panel !== trayRef.value && panel !== verticalMenuRef.value) return false
  return (
    panel.dataset.actionSession === String(activeSession.value.id) &&
    panel.dataset.actionItemKey === String(activeSession.value.itemKey) &&
    String(props.itemKey) === String(activeSession.value.itemKey)
  )
}

async function openBar(
  source: OpenSource,
  focusFirst = false,
  options: { forceVertical?: boolean; autoHover?: boolean } = {},
) {
  if (disposed || props.removing) return

  clearBarTimers()
  if (activeBarCloser && activeBarCloser !== closeFromOutsideRegistry) {
    activeBarCloser()
  }
  activeBarCloser = closeFromOutsideRegistry

  const session: ActiveActionSession = {
    id: ++sessionSeq,
    itemKey: props.itemKey,
  }
  openSource.value = source
  activeSession.value = session
  autoHoverOpenedAt = options.autoHover ? getMonotonicNow() : null
  panelPointerDownBlocked = false

  const initialVertical =
    Boolean(options.forceVertical) || getAvailableHorizontalWidth() < estimateHorizontalWidth()
  layoutMode.value = initialVertical ? 'vertical' : 'horizontal'
  isOpen.value = true
  bindGlobalListeners()

  await nextTick()
  if (!isSessionActive(session.id, session.itemKey)) return

  if (initialVertical) {
    updateVerticalMenuPosition()
    if (focusFirst) {
      await nextTick()
      if (!isSessionActive(session.id, session.itemKey)) return
      focusFirstItem()
    }
    return
  }

  if (trayRef.value && Math.ceil(trayRef.value.scrollWidth) > getAvailableHorizontalWidth()) {
    isSwitchingLayout = true
    layoutMode.value = 'vertical'
    try {
      await nextTick()
      if (!isSessionActive(session.id, session.itemKey)) return
      updateVerticalMenuPosition()
      if (focusFirst) {
        await nextTick()
        if (!isSessionActive(session.id, session.itemKey)) return
      }
    } finally {
      isSwitchingLayout = false
    }
  }

  if (focusFirst) focusFirstItem()
}

function closeBar(restoreFocus = false) {
  clearBarTimers()
  unbindGlobalListeners()
  isSwitchingLayout = false
  isPointerInsideMenu.value = false
  autoHoverOpenedAt = null
  panelPointerDownBlocked = false

  markPanelLeaving(trayRef.value)
  markPanelLeaving(verticalMenuRef.value)

  if (activeBarCloser === closeFromOutsideRegistry) {
    activeBarCloser = null
  }

  const wasOpen = isOpen.value
  activeSession.value = null
  isOpen.value = false

  if (restoreFocus && wasOpen && triggerRef.value?.isConnected) {
    triggerRef.value.focus({ preventScroll: true })
  }
}

function scheduleCloseIfPointerLeft() {
  clearOpenTimer()
  if (!isOpen.value || openSource.value !== 'hover') return
  if (isPointerInsideAnchor.value || isPointerInsideMenu.value) return

  clearCloseTimer()
  closeTimer = setTimeout(() => {
    closeTimer = null
    if (
      !isPointerInsideAnchor.value &&
      !isPointerInsideMenu.value &&
      openSource.value === 'hover'
    ) {
      closeBar(false)
    }
  }, WATCH_LATER_ACTION_CLOSE_DELAY_MS)
}

function handlePointerRegion(region: 'anchor' | 'menu', inside: boolean, event: PointerEvent) {
  if (event.pointerType === 'touch') return
  const targetRef = region === 'anchor' ? isPointerInsideAnchor : isPointerInsideMenu
  targetRef.value = inside
  if (inside) {
    clearCloseTimer()
    return
  }
  if (isNodeInsideActionRegion(event.relatedTarget)) return
  scheduleCloseIfPointerLeft()
}

function handleTriggerPointerEnter(event: PointerEvent) {
  if (
    event.pointerType === 'touch' ||
    isTouchOnlyMode.value ||
    props.removing ||
    isControlHiddenForPointer(event)
  ) {
    return
  }

  isPointerInsideAnchor.value = true
  clearCloseTimer()
  if (isOpen.value) return

  clearOpenTimer()
  openTimer = setTimeout(() => {
    openTimer = null
    void openBar('hover', false, { autoHover: true })
  }, WATCH_LATER_ACTION_OPEN_DELAY_MS)
}

function handleTriggerPointerDown(event: PointerEvent) {
  lastTriggerPointerType = event.pointerType
  hoverRevealGuard.onPointerDown(event, isAlreadyVisibleForPointer())
}

function handleTriggerClick(event: MouseEvent) {
  event.preventDefault()
  event.stopPropagation()
  if (props.removing || isControlHiddenForPointer(event)) return

  const pointerType =
    ('pointerType' in event && typeof event.pointerType === 'string' && event.pointerType) ||
    lastTriggerPointerType
  lastTriggerPointerType = null
  const isTouchTap = isTouchOnlyMode.value || pointerType === 'touch'
  if (hoverRevealGuard.shouldBlockClick(event, isAlreadyVisibleForPointer() || isTouchTap)) return

  clearOpenTimer()
  if (isOpen.value) {
    closeBar(false)
  } else {
    if (!isTouchTap) isPointerInsideAnchor.value = true
    void openBar(isTouchTap ? 'touch' : 'hover', false, { forceVertical: isTouchTap })
  }
}

function handleTriggerKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    event.stopPropagation()
    if (props.removing) return
    if (isOpen.value) closeBar(true)
    else void openBar('keyboard', true)
    return
  }

  if (event.key === 'Escape' && isOpen.value) {
    event.preventDefault()
    event.stopPropagation()
    closeBar(true)
  }
}

function handleRootEscape(event: KeyboardEvent) {
  if (!isOpen.value) return
  event.preventDefault()
  event.stopPropagation()
  closeBar(true)
}

function promoteKeyboardControl() {
  if (!isOpen.value || openSource.value !== 'hover') return
  openSource.value = 'keyboard'
  clearCloseTimer()
}

function handleRegionPointerDown() {
  isPointerDownInsideRegion = true
  queueMicrotask(() => {
    isPointerDownInsideRegion = false
  })
}

function handleRegionFocusIn(event: FocusEvent) {
  if (!isOpen.value || openSource.value !== 'hover' || isPointerDownInsideRegion) return
  const target = event.target instanceof Node ? event.target : null
  if (!target) return
  if (trayRef.value?.contains(target) || verticalMenuRef.value?.contains(target)) {
    promoteKeyboardControl()
  }
}

function handleActionContainerKeydown(event: KeyboardEvent) {
  if (!isPanelEventActive(event)) {
    event.preventDefault()
    event.stopPropagation()
    return
  }

  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeBar(true)
    return
  }

  if (event.key === 'Tab') {
    promoteKeyboardControl()
    return
  }

  const items = getInteractiveItems()
  if (!items.length) return

  const currentIndex = items.findIndex(
    (item) => item === event.target || item.contains(event.target as Node),
  )
  const isVertical = layoutMode.value === 'vertical'
  const nextKey = isVertical ? 'ArrowDown' : 'ArrowRight'
  const prevKey = isVertical ? 'ArrowUp' : 'ArrowLeft'

  if (event.key === nextKey) {
    event.preventDefault()
    event.stopPropagation()
    promoteKeyboardControl()
    focusActionItem(items[currentIndex >= 0 ? (currentIndex + 1) % items.length : 0])
  } else if (event.key === prevKey) {
    event.preventDefault()
    event.stopPropagation()
    promoteKeyboardControl()
    focusActionItem(
      items[
        currentIndex >= 0 ? (currentIndex - 1 + items.length) % items.length : items.length - 1
      ],
    )
  } else if (event.key === 'Home') {
    event.preventDefault()
    event.stopPropagation()
    promoteKeyboardControl()
    focusActionItem(items[0])
  } else if (event.key === 'End') {
    event.preventDefault()
    event.stopPropagation()
    promoteKeyboardControl()
    focusActionItem(items[items.length - 1])
  }
}

function handleRegionFocusOut(event: FocusEvent) {
  if (!isOpen.value || isSwitchingLayout || isNodeInsideActionRegion(event.relatedTarget)) return

  queueMicrotask(() => {
    if (disposed || !isOpen.value || isSwitchingLayout) return
    if (isNodeInsideActionRegion(getActiveElementInRoot())) return
    if (
      openSource.value === 'hover' &&
      (isPointerInsideAnchor.value || isPointerInsideMenu.value)
    ) {
      return
    }
    closeBar(false)
  })
}

function isAutoHoverPanelGuarded(): boolean {
  return (
    autoHoverOpenedAt !== null &&
    getMonotonicNow() - autoHoverOpenedAt < WATCH_LATER_HOVER_PANEL_GUARD_MS
  )
}

function handlePanelPointerDownCapture(event: PointerEvent) {
  if (isTouchPointerEvent(event) || isHoverNonePointerEnvironment()) {
    panelPointerDownBlocked = false
    return
  }
  panelPointerDownBlocked = isAutoHoverPanelGuarded()
}

function handlePanelClickCapture(event: MouseEvent) {
  const wasBlockedOnDown = panelPointerDownBlocked
  panelPointerDownBlocked = false
  if (
    event.detail === 0 ||
    isTouchPointerEvent(event) ||
    isHoverNonePointerEnvironment() ||
    autoHoverOpenedAt === null
  ) {
    return
  }
  if (wasBlockedOnDown || isAutoHoverPanelGuarded()) {
    event.preventDefault()
    event.stopImmediatePropagation()
    event.stopPropagation()
  }
}

function guardStaleLinkClick(event: MouseEvent) {
  if (!isPanelEventActive(event)) {
    event.preventDefault()
    event.stopImmediatePropagation()
    event.stopPropagation()
  }
}

function handleLinkActivate(event: MouseEvent) {
  if (!isPanelEventActive(event)) return
  const sessionId = activeSession.value?.id
  void nextTick(() => {
    if (sessionId !== undefined && activeSession.value?.id === sessionId) closeBar(false)
  })
}

function handleOpenAndRemove(event: MouseEvent) {
  if (!isPanelEventActive(event)) return
  closeBar(false)
  emit('openAndRemove')
}

function armDirectRemove(event: PointerEvent) {
  armedRemoveItemKey = props.itemKey
  hoverRevealGuard.onPointerDown(event, isAlreadyVisibleForPointer())
}

function handleDirectRemoveKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' || event.key === ' ') {
    armedRemoveItemKey = props.itemKey
  }
}

function handleDirectRemove(event: MouseEvent) {
  const armedKey = armedRemoveItemKey
  armedRemoveItemKey = null

  if (disposed || props.removing || isDirectRemoveLocked.value) return
  if (isControlHiddenForPointer(event)) return
  if (hoverRevealGuard.shouldBlockClick(event, isAlreadyVisibleForPointer())) return
  if (armedKey !== null && armedKey !== props.itemKey) return

  const btn =
    event.currentTarget instanceof HTMLButtonElement ? event.currentTarget : removeBtnRef.value
  if (!btn || !btn.isConnected || btn.disabled || btn !== removeBtnRef.value) return
  if (btn.dataset.actionItemKey !== String(props.itemKey)) return

  isDirectRemoveLocked.value = true
  if (directRemoveUnlockTimer !== null) clearTimeout(directRemoveUnlockTimer)
  directRemoveUnlockTimer = setTimeout(() => {
    directRemoveUnlockTimer = null
    if (!disposed && !props.removing) isDirectRemoveLocked.value = false
  }, DIRECT_REMOVE_GUARD_MS)

  closeBar(false)
  emit('remove')
}

function handleMoreOptions(event: MouseEvent) {
  if (!isPanelEventActive(event)) return
  const anchor = triggerRef.value
  closeBar(false)
  if (anchor) emit('moreOptions', anchor)
}

watch(isOpen, (open) => {
  emit('openChange', open)
})

// 虚拟卡片复用或移除态变化时立即复位，杜绝跨项串状态与残留锁定
watch(
  () => [props.itemKey, props.removing] as const,
  ([nextKey, removing], [prevKey, prevRemoving]) => {
    if (prevKey !== nextKey) {
      isPointerInsideAnchor.value = false
      isPointerInsideMenu.value = false
      armedRemoveItemKey = null
      hoverRevealGuard.reset()
      if (isHostHovered && !isAlreadyVisibleBeforeEnter()) hoverRevealGuard.markEntered()
      clearDirectRemoveLock()
      closeBar(false)
      return
    }
    if (removing) {
      isPointerInsideAnchor.value = false
      isPointerInsideMenu.value = false
      closeBar(false)
    } else if (prevRemoving) {
      clearDirectRemoveLock()
    }
  },
)

onMounted(() => {
  bindRevealHostListeners()
})

onDeactivated(() => {
  isPointerInsideAnchor.value = false
  isPointerInsideMenu.value = false
  hoverRevealGuard.reset()
  clearDirectRemoveLock()
  closeBar(false)
})

onBeforeUnmount(() => {
  disposed = true
  unbindRevealHostListeners()
  isPointerInsideAnchor.value = false
  isPointerInsideMenu.value = false
  clearDirectRemoveLock()
  closeBar(false)
})
</script>

<template>
  <div
    ref="rootRef"
    class="watch-later-action-bar"
    :class="[
      `watch-later-action-bar--${surface}`,
      {
        'watch-later-action-bar--compact': compact,
        'watch-later-action-bar--open': isOpen,
        'watch-later-action-bar--horizontal': isOpen && layoutMode === 'horizontal',
        'watch-later-action-bar--always-visible': alwaysVisible || isTouchOnlyMode,
      },
    ]"
    @click.stop
    @keydown.escape="handleRootEscape"
  >
    <!-- 左侧固定锚点 ••• 及向左展开悬浮条（指针移向选项时不途经右侧删除按钮） -->
    <div
      ref="anchorRef"
      class="watch-later-action-bar__anchor"
      @pointerdown="handleRegionPointerDown"
      @pointerenter="handlePointerRegion('anchor', true, $event)"
      @pointerleave="handlePointerRegion('anchor', false, $event)"
      @focusin="handleRegionFocusIn"
      @focusout="handleRegionFocusOut"
    >
      <Transition name="watch-later-tray" @before-leave="markPanelLeaving">
        <div
          v-if="isOpen && layoutMode === 'horizontal' && activeSession"
          :id="`${panelIdPrefix}-${activeSession.id}`"
          :key="activeSession.id"
          ref="trayRef"
          :data-action-session="activeSession.id"
          :data-action-item-key="String(activeSession.itemKey)"
          role="toolbar"
          :aria-label="t('watch_later.actions')"
          class="watch-later-action-bar__tray bew-popover-surface"
          @pointerdown.capture="handlePanelPointerDownCapture"
          @click.capture="handlePanelClickCapture"
          @keydown="handleActionContainerKeydown"
        >
          <Tooltip
            v-if="includePlaylistPlay"
            :content="t('watch_later.play_in_watch_later')"
            placement="top"
            floating
          >
            <ALink
              :href="playlistUrl"
              :type="linkType"
              :disabled="!isOpen || removing"
              :stop-propagation="true"
              data-action-id="playlist-play"
              class="watch-later-action-bar__btn"
              :aria-label="t('watch_later.play_in_watch_later')"
              @click.capture="guardStaleLinkClick"
              @activate="handleLinkActivate"
            >
              <i class="watch-later-action-bar__icon i-mdi:playlist-play" aria-hidden="true" />
            </ALink>
          </Tooltip>

          <Tooltip :content="t('watch_later.open_video_page')" placement="top" floating>
            <ALink
              :href="videoPageUrl"
              :type="linkType"
              :disabled="!isOpen || removing"
              :stop-propagation="true"
              data-action-id="open-video-page"
              class="watch-later-action-bar__btn"
              :aria-label="t('watch_later.open_video_page')"
              @click.capture="guardStaleLinkClick"
              @activate="handleLinkActivate"
            >
              <i class="watch-later-action-bar__icon i-tabler:external-link" aria-hidden="true" />
            </ALink>
          </Tooltip>

          <Tooltip :content="t('watch_later.open_and_remove')" placement="top" floating>
            <button
              type="button"
              data-action-id="open-and-remove"
              class="watch-later-action-bar__btn watch-later-action-bar__btn--play-remove"
              :disabled="!isOpen || removing"
              :aria-label="t('watch_later.open_and_remove')"
              @click.prevent.stop="handleOpenAndRemove"
            >
              <svg
                class="watch-later-action-bar__icon watch-later-action-bar__svg-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M5 4.5v13l10.5-6.5z" />
                <path d="M13.5 18.5h7" />
              </svg>
            </button>
          </Tooltip>

          <template v-if="showMoreOptions">
            <span class="watch-later-action-bar__divider" aria-hidden="true" />
            <Tooltip :content="t('video_card.operation.more_options')" placement="top" floating>
              <button
                type="button"
                data-action-id="more-options"
                class="watch-later-action-bar__btn"
                :disabled="!isOpen"
                aria-haspopup="menu"
                :aria-label="t('video_card.operation.more_options')"
                @click.prevent.stop="handleMoreOptions"
              >
                <i class="watch-later-action-bar__icon i-mingcute:menu-line" aria-hidden="true" />
              </button>
            </Tooltip>
          </template>
        </div>
      </Transition>

      <button
        ref="triggerRef"
        type="button"
        class="watch-later-action-bar__control watch-later-action-bar__trigger"
        :aria-label="t('watch_later.actions')"
        aria-haspopup="true"
        :aria-expanded="isOpen"
        :aria-controls="isOpen ? activePanelId : undefined"
        :disabled="removing"
        @pointerdown="handleTriggerPointerDown"
        @pointerenter="handleTriggerPointerEnter"
        @click="handleTriggerClick"
        @keydown="handleTriggerKeydown"
      >
        <i class="watch-later-action-bar__icon i-tabler:dots" aria-hidden="true" />
      </button>
    </div>

    <!-- 右侧并排固定按钮：单点仅移出稍后再看（按 itemKey 重建节点避免复用跨项旧事件） -->
    <Tooltip :content="t('watch_later.remove_from_watch_later')" placement="top" floating>
      <button
        :key="String(itemKey)"
        ref="removeBtnRef"
        type="button"
        class="watch-later-action-bar__control watch-later-action-bar__remove"
        :data-action-item-key="String(itemKey)"
        :aria-label="t('watch_later.remove_from_watch_later')"
        :disabled="removing || isDirectRemoveLocked"
        @pointerdown="armDirectRemove"
        @keydown="handleDirectRemoveKeydown"
        @click.prevent.stop="handleDirectRemove"
      >
        <i class="watch-later-action-bar__icon i-tabler:playlist-x" aria-hidden="true" />
      </button>
    </Tooltip>

    <!-- 宽度不足或触屏模式时：退化为纵向浮动菜单（不重复「仅移出」） -->
    <Teleport :to="teleportTarget || 'body'" :disabled="!teleportTarget">
      <Transition name="bew-pop" appear @before-leave="markPanelLeaving">
        <div
          v-if="isOpen && layoutMode === 'vertical' && activeSession"
          :id="`${panelIdPrefix}-${activeSession.id}`"
          :key="activeSession.id"
          ref="verticalMenuRef"
          :data-action-session="activeSession.id"
          :data-action-item-key="String(activeSession.itemKey)"
          role="menu"
          aria-orientation="vertical"
          :aria-label="t('watch_later.actions')"
          class="watch-later-action-bar__menu bew-popover-surface bew-menu"
          :class="{
            'watch-later-action-bar__menu--up': opensUpward,
            'watch-later-action-bar__menu--hover-bridge': openSource === 'hover',
          }"
          :style="verticalMenuStyles"
          @pointerdown.capture="handlePanelPointerDownCapture"
          @click.capture="handlePanelClickCapture"
          @click.stop
          @pointerdown="handleRegionPointerDown"
          @pointerenter="handlePointerRegion('menu', true, $event)"
          @pointerleave="handlePointerRegion('menu', false, $event)"
          @keydown="handleActionContainerKeydown"
          @focusin="handleRegionFocusIn"
          @focusout="handleRegionFocusOut"
        >
          <ul ref="verticalMenuListRef" class="watch-later-action-bar__menu-list bew-menu__list">
            <li v-if="includePlaylistPlay" role="none">
              <ALink
                :href="playlistUrl"
                :type="linkType"
                :disabled="!isOpen || removing"
                :stop-propagation="true"
                data-action-id="playlist-play"
                role="menuitem"
                class="bew-menu__item watch-later-action-bar__menu-link"
                :aria-label="t('watch_later.play_in_watch_later')"
                @click.capture="guardStaleLinkClick"
                @activate="handleLinkActivate"
              >
                <i class="bew-control-icon bew-menu__icon i-mdi:playlist-play" aria-hidden="true" />
                <span class="bew-menu__label">{{ t('watch_later.menu_play_in_watch_later') }}</span>
              </ALink>
            </li>

            <li role="none">
              <ALink
                :href="videoPageUrl"
                :type="linkType"
                :disabled="!isOpen || removing"
                :stop-propagation="true"
                data-action-id="open-video-page"
                role="menuitem"
                class="bew-menu__item watch-later-action-bar__menu-link"
                :aria-label="t('watch_later.open_video_page')"
                @click.capture="guardStaleLinkClick"
                @activate="handleLinkActivate"
              >
                <i
                  class="bew-control-icon bew-menu__icon i-tabler:external-link"
                  aria-hidden="true"
                />
                <span class="bew-menu__label">{{ t('watch_later.menu_open_video_page') }}</span>
              </ALink>
            </li>

            <li role="none">
              <button
                type="button"
                data-action-id="open-and-remove"
                role="menuitem"
                class="bew-menu__item watch-later-action-bar__menu-play-remove"
                :disabled="!isOpen || removing"
                :aria-label="t('watch_later.open_and_remove')"
                @click.prevent.stop="handleOpenAndRemove"
              >
                <svg
                  class="bew-control-icon bew-menu__icon watch-later-action-bar__svg-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 4.5v13l10.5-6.5z" />
                  <path d="M13.5 18.5h7" />
                </svg>
                <span class="bew-menu__label">{{ t('watch_later.menu_open_and_remove') }}</span>
              </button>
            </li>

            <template v-if="showMoreOptions">
              <li class="bew-menu__divider" role="separator" />
              <li role="none">
                <button
                  type="button"
                  data-action-id="more-options"
                  role="menuitem"
                  class="bew-menu__item"
                  :disabled="!isOpen"
                  aria-haspopup="menu"
                  :aria-label="t('video_card.operation.more_options')"
                  @click.prevent.stop="handleMoreOptions"
                >
                  <i
                    class="bew-control-icon bew-menu__icon i-mingcute:menu-line"
                    aria-hidden="true"
                  />
                  <span class="bew-menu__label">{{ t('video_card.operation.more_options') }}</span>
                </button>
              </li>
            </template>
          </ul>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style lang="scss" scoped>
.watch-later-action-bar {
  --wl-trigger-size: 30px;
  --wl-control-gap: 8px;
  --wl-tray-pad: 4px;
  --wl-tray-gap: 4px;

  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--wl-control-gap);
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--bew-duration-fast) var(--bew-ease-standard);
}

.watch-later-action-bar--compact {
  --wl-trigger-size: 28px;
  --wl-control-gap: 8px;
  --wl-tray-pad: 3px;
}

.watch-later-action-bar--open,
.watch-later-action-bar--always-visible,
.watch-later-action-bar:hover,
.watch-later-action-bar:focus-within {
  opacity: 1;
  pointer-events: auto;
  transition-duration: 0ms;
}

@media (hover: none) {
  .watch-later-action-bar {
    opacity: 1;
    pointer-events: auto;
    transition-duration: 0ms;
  }
}

.watch-later-action-bar__anchor {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
}

.watch-later-action-bar__control {
  position: relative;
  z-index: 2;
  display: grid;
  place-items: center;
  width: var(--wl-trigger-size);
  height: var(--wl-trigger-size);
  padding: 0;
  border: 1px solid var(--bew-border-color);
  border-radius: var(--bew-radius-full);
  color: var(--bew-text-2);
  background: var(--bew-elevated);
  box-shadow: var(--bew-shadow-1);
  backdrop-filter: var(--bew-filter-glass-1);
  cursor: pointer;
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard),
    border-color var(--bew-duration-fast) var(--bew-ease-standard);

  &:hover:not(:disabled),
  &:focus-visible {
    color: var(--bew-text-1);
    background: var(--bew-elevated-solid-hover);
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
}

.watch-later-action-bar__remove {
  &:hover:not(:disabled),
  &:focus-visible {
    border-color: var(--bew-error-color-20);
    color: var(--bew-error-color);
    background: var(--bew-error-color-10);
  }
}

.watch-later-action-bar--overlay .watch-later-action-bar__control {
  border-color: rgb(255 255 255 / 16%);
  color: #fff;
  background: var(--bew-media-button-bg);
  box-shadow: none;
  backdrop-filter: none;

  &:hover:not(:disabled),
  &:focus-visible {
    color: #fff;
    background: var(--bew-media-button-bg-hover);
  }
}

.watch-later-action-bar--overlay .watch-later-action-bar__remove {
  &:hover:not(:disabled),
  &:focus-visible {
    border-color: transparent;
    color: #fff;
    background: var(--bew-error-color);
  }
}

/* 横向展开时，锚点原地融入悬浮条右端，位置零偏移 */
.watch-later-action-bar--horizontal .watch-later-action-bar__trigger {
  border-color: transparent;
  color: var(--bew-text-1);
  background: var(--bew-fill-1);
  box-shadow: none;
  backdrop-filter: none;

  &:hover:not(:disabled),
  &:focus-visible {
    color: var(--bew-text-1);
    background: var(--bew-fill-2);
  }
}

.watch-later-action-bar__tray {
  position: absolute;
  top: 50%;
  right: calc(-1 * var(--wl-tray-pad));
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: var(--wl-tray-gap);
  padding: var(--wl-tray-pad) calc(var(--wl-trigger-size) + var(--wl-tray-pad) + var(--wl-tray-gap))
    var(--wl-tray-pad) var(--wl-tray-pad);
  border-radius: var(--bew-radius-full);
  white-space: nowrap;
  transform: translateY(-50%);
  transform-origin: right center;
}

.watch-later-action-bar__btn {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: var(--wl-trigger-size);
  height: var(--wl-trigger-size);
  padding: 0;
  border: 0;
  border-radius: var(--bew-radius-full);
  color: var(--bew-text-1);
  background: transparent;
  font-family: inherit;
  text-decoration: none;
  cursor: pointer;
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard);

  &:hover:not(:disabled),
  &:focus-visible {
    color: var(--bew-theme-color);
    background: var(--bew-fill-2);
  }

  &:active:not(:disabled) {
    background: var(--bew-fill-3);
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

.watch-later-action-bar__btn--play-remove {
  color: var(--bew-warning-text-color);

  &:hover:not(:disabled),
  &:focus-visible {
    color: var(--bew-warning-text-color);
    background: var(--bew-warning-color-10);
  }

  &:active:not(:disabled) {
    background: var(--bew-warning-color-20);
  }
}

.watch-later-action-bar__menu-play-remove {
  --bew-menu-icon-color: var(--bew-warning-text-color);
  color: var(--bew-warning-text-color);

  &:hover:not(:disabled),
  &:focus-visible {
    color: var(--bew-warning-text-color);
    background: var(--bew-warning-color-10);
  }

  &:active:not(:disabled) {
    background: var(--bew-warning-color-20);
  }
}

.watch-later-action-bar__divider {
  width: 1px;
  height: 16px;
  flex-shrink: 0;
  background: var(--bew-border-color);
}

.watch-later-action-bar__icon {
  font-size: var(--bew-control-icon-size);
  line-height: 1;
}

.watch-later-action-bar__svg-icon {
  display: inline-block;
  flex-shrink: 0;
  width: 1.2em;
  height: 1.2em;
  vertical-align: middle;
}

.watch-later-tray-enter-active,
.watch-later-tray-leave-active {
  transition:
    opacity var(--bew-duration-fast) var(--bew-ease-standard),
    scale var(--bew-duration-fast) var(--bew-ease-standard);
}

.watch-later-tray-enter-from,
.watch-later-tray-leave-to {
  opacity: 0;
  scale: 0.94 1;
}

.watch-later-tray-leave-active {
  pointer-events: none;
}

.watch-later-action-bar__menu {
  z-index: 9999;
  display: flex;
  flex-direction: column;
  overflow: visible;
  transform-origin: top right;

  &.bew-pop-leave-active {
    pointer-events: none;
  }
}

/* 仅在悬停展开时于触发器正下方/正上方提供窄桥接，覆盖 6px 间隙且不拦截卡片其余区域或移出钮 */
.watch-later-action-bar__menu--hover-bridge::before {
  content: '';
  position: absolute;
  left: var(--wl-menu-bridge-left, auto);
  right: auto;
  top: -6px;
  width: var(--wl-menu-bridge-width, 32px);
  height: 6px;
}

.watch-later-action-bar__menu--up {
  transform-origin: bottom right;

  &.watch-later-action-bar__menu--hover-bridge::before {
    top: auto;
    bottom: -6px;
  }
}

.watch-later-action-bar__menu-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.watch-later-action-bar__menu-link {
  text-decoration: none;
}

@media (prefers-reduced-motion: reduce) {
  .watch-later-action-bar,
  .watch-later-action-bar__control,
  .watch-later-action-bar__btn,
  .watch-later-tray-enter-active,
  .watch-later-tray-leave-active {
    transition: none;
  }
}
</style>

<!-- 宿主卡片/列表行悬停或焦点落入时显露固定 [•••][仅移出] 按钮组 -->
<style lang="scss">
.watch-later-action-host:is(:hover, :focus-within) .watch-later-action-bar {
  opacity: 1;
  pointer-events: auto;
  transition-duration: 0ms;
}
</style>
