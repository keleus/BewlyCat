<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { computed, inject, nextTick, onBeforeUnmount, ref, useId, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '~/components/Button.vue'
import type { BewlyAppProvider } from '~/composables/useAppProvider'
import type { LiveAreaParent, LiveAreaSelection } from '~/models/live/getLiveAreaList'

import type { LiveAreaPopoverPosition } from './liveFeed'
import {
  ALL_LIVE_AREA_SELECTION,
  computeLiveAreaPopoverPosition,
  formatLiveAreaSelectionLabel,
  isAllLiveAreaSelection,
} from './liveFeed'

const props = withDefaults(
  defineProps<{
    selectedArea: LiveAreaSelection
    areas: readonly LiveAreaParent[]
    loading?: boolean
    failed?: boolean
    disabled?: boolean
  }>(),
  {
    loading: false,
    failed: false,
    disabled: false,
  },
)

const emit = defineEmits<{
  (e: 'open'): void
  (e: 'select', selection: LiveAreaSelection): void
  (e: 'reset'): void
  (e: 'retry'): void
}>()

const { t } = useI18n()
const bewlyApp = inject<BewlyAppProvider | undefined>('BEWLY_APP', undefined)
const teleportTarget = computed(() => bewlyApp?.mainAppRef?.value ?? null)

const PANEL_PREFERRED_WIDTH = 460
const PANEL_MAX_HEIGHT = 380
const PANEL_MARGIN = 8
const PANEL_GAP = 8

const panelId = `bew-live-area-filter-${useId()}`
const triggerRef = ref<HTMLButtonElement | null>(null)
const panelRef = ref<HTMLElement | null>(null)
const parentsListRef = ref<HTMLElement | null>(null)
const childrenListRef = ref<HTMLElement | null>(null)

const open = ref<boolean>(false)
const browsingParentId = ref<number>(0)
let pendingKeyboardFocus = false
const popoverPosition = ref<LiveAreaPopoverPosition>({
  top: 0,
  left: 0,
  width: PANEL_PREFERRED_WIDTH,
  openUp: false,
  maxHeight: PANEL_MAX_HEIGHT,
})

const isAllArea = computed(() => isAllLiveAreaSelection(props.selectedArea))

const displayLabel = computed(() =>
  formatLiveAreaSelectionLabel(props.selectedArea, t('home.live_area_all')),
)

const triggerAriaLabel = computed(() => `${t('home.live_area_filter')}: ${displayLabel.value}`)

const activeParent = computed<LiveAreaParent | undefined>(() => {
  if (!props.areas.length) return undefined
  return props.areas.find((area) => area.id === browsingParentId.value) ?? props.areas[0]
})

function syncBrowsingParent() {
  if (props.selectedArea.parentAreaId > 0) {
    const matched = props.areas.find((area) => area.id === props.selectedArea.parentAreaId)
    if (matched) {
      browsingParentId.value = matched.id
      return
    }
  }
  browsingParentId.value = props.areas[0]?.id ?? 0
}

function updatePosition() {
  const trigger = triggerRef.value
  if (!trigger) return
  popoverPosition.value = computeLiveAreaPopoverPosition(trigger.getBoundingClientRect(), {
    preferredWidth: PANEL_PREFERRED_WIDTH,
    desiredHeight: PANEL_MAX_HEIGHT,
    maxHeight: PANEL_MAX_HEIGHT,
    margin: PANEL_MARGIN,
    gap: PANEL_GAP,
  })
}

function canApplyDeferredKeyboardFocus(): boolean {
  if (!open.value || !pendingKeyboardFocus) return false
  const trigger = triggerRef.value
  const root = (trigger?.getRootNode?.() as Document | ShadowRoot | null) ?? null
  if (root && 'activeElement' in root) {
    // 焦点移至同根节点其他控件或移出 Shadow DOM（activeElement 变为 null）时立即放弃补焦。
    if (root.activeElement !== trigger) {
      pendingKeyboardFocus = false
      return false
    }
  }
  return true
}

function focusInitialItem(): boolean {
  const parentsContainer = parentsListRef.value
  if (parentsContainer) {
    const selectedEl = parentsContainer.querySelector<HTMLButtonElement>(
      'button[data-browsing="true"], button[aria-selected="true"]',
    )
    const firstEl = parentsContainer.querySelector<HTMLButtonElement>('button:not(:disabled)')
    const target = selectedEl ?? firstEl
    if (target) {
      target.focus({ preventScroll: true })
      return true
    }
  }
  if (props.loading) return false
  const fallback = panelRef.value?.querySelector<HTMLButtonElement>('button:not(:disabled)')
  if (fallback) {
    fallback.focus({ preventScroll: true })
    return true
  }
  return false
}

function openPopover(focusPanel = false) {
  if (props.disabled) return
  pendingKeyboardFocus = focusPanel
  syncBrowsingParent()
  updatePosition()
  open.value = true
  emit('open')
  void nextTick(() => {
    if (!open.value) return
    updatePosition()
    if (canApplyDeferredKeyboardFocus() && focusInitialItem()) pendingKeyboardFocus = false
  })
}

function closePopover(options: { restoreFocus?: boolean } = {}) {
  pendingKeyboardFocus = false
  if (!open.value) return
  open.value = false
  if (options.restoreFocus) triggerRef.value?.focus({ preventScroll: true })
}

function togglePopover() {
  if (props.disabled) return
  if (open.value) closePopover()
  else openPopover(false)
}

function selectAllAreas() {
  emit('select', { ...ALL_LIVE_AREA_SELECTION })
  closePopover({ restoreFocus: true })
}

function handleReset() {
  emit('reset')
  closePopover({ restoreFocus: true })
}

function selectParentAll(parent: LiveAreaParent) {
  emit('select', {
    parentAreaId: parent.id,
    areaId: 0,
    parentName: parent.name,
    areaName: '',
  })
  closePopover({ restoreFocus: true })
}

function selectChildArea(parent: LiveAreaParent, childId: number, childName: string) {
  emit('select', {
    parentAreaId: parent.id,
    areaId: childId,
    parentName: parent.name,
    areaName: childName,
  })
  closePopover({ restoreFocus: true })
}

function focusParent(parentId: number) {
  browsingParentId.value = parentId
}

function handleTriggerKeydown(event: KeyboardEvent) {
  if (props.disabled) return
  if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
    if (!open.value) {
      event.preventDefault()
      openPopover(true)
    }
  }
}

function getFocusableButtons(container: HTMLElement | null): HTMLButtonElement[] {
  if (!container) return []
  return Array.from(container.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
}

function moveFocusInList(container: HTMLElement | null, delta: number, edge?: 'start' | 'end') {
  const buttons = getFocusableButtons(container)
  if (!buttons.length) return null
  const activeElement = (container?.getRootNode() as Document | ShadowRoot | null)?.activeElement
  const currentIndex = buttons.findIndex((button) => button === activeElement)
  let nextIndex = 0
  if (edge === 'start') nextIndex = 0
  else if (edge === 'end') nextIndex = buttons.length - 1
  else if (currentIndex < 0) nextIndex = delta >= 0 ? 0 : buttons.length - 1
  else nextIndex = Math.min(Math.max(currentIndex + delta, 0), buttons.length - 1)

  const target = buttons[nextIndex]
  target?.focus({ preventScroll: true })
  target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  return target ?? null
}

function handleParentsKeydown(event: KeyboardEvent) {
  switch (event.key) {
    case 'ArrowDown': {
      event.preventDefault()
      const target = moveFocusInList(parentsListRef.value, 1)
      const parentId = Number(target?.dataset.parentId)
      if (Number.isSafeInteger(parentId) && parentId > 0) browsingParentId.value = parentId
      break
    }
    case 'ArrowUp': {
      event.preventDefault()
      const target = moveFocusInList(parentsListRef.value, -1)
      const parentId = Number(target?.dataset.parentId)
      if (Number.isSafeInteger(parentId) && parentId > 0) browsingParentId.value = parentId
      break
    }
    case 'Home': {
      event.preventDefault()
      moveFocusInList(parentsListRef.value, 0, 'start')
      break
    }
    case 'End': {
      event.preventDefault()
      const target = moveFocusInList(parentsListRef.value, 0, 'end')
      const parentId = Number(target?.dataset.parentId)
      if (Number.isSafeInteger(parentId) && parentId > 0) browsingParentId.value = parentId
      break
    }
    case 'ArrowRight': {
      const childButtons = getFocusableButtons(childrenListRef.value)
      if (!childButtons.length) return
      event.preventDefault()
      const selectedChild =
        childButtons.find((button) => button.getAttribute('aria-selected') === 'true') ??
        childButtons[0]
      selectedChild?.focus({ preventScroll: true })
      selectedChild?.scrollIntoView?.({ block: 'nearest' })
      break
    }
  }
}

function handleChildrenKeydown(event: KeyboardEvent) {
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault()
      moveFocusInList(childrenListRef.value, 1)
      break
    case 'ArrowUp':
      event.preventDefault()
      moveFocusInList(childrenListRef.value, -1)
      break
    case 'Home':
      event.preventDefault()
      moveFocusInList(childrenListRef.value, 0, 'start')
      break
    case 'End':
      event.preventDefault()
      moveFocusInList(childrenListRef.value, 0, 'end')
      break
    case 'ArrowLeft': {
      const parentButton = parentsListRef.value?.querySelector<HTMLButtonElement>(
        `button[data-parent-id="${browsingParentId.value}"]`,
      )
      if (!parentButton) return
      event.preventDefault()
      parentButton.focus({ preventScroll: true })
      parentButton.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
      break
    }
  }
}

watch(
  [() => props.areas, () => props.loading, () => props.failed],
  async () => {
    if (!open.value) return
    if (props.areas.length > 0) syncBrowsingParent()
    await nextTick()
    if (!open.value) return
    updatePosition()
    if (!props.loading && canApplyDeferredKeyboardFocus() && focusInitialItem())
      pendingKeyboardFocus = false
  },
  { flush: 'post' },
)

onBeforeUnmount(() => {
  pendingKeyboardFocus = false
})

watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) closePopover()
  },
)

watchEffect((onCleanup) => {
  if (!open.value || typeof window === 'undefined') return

  const handleWindowEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    closePopover({ restoreFocus: true })
  }

  const handleOutsidePointerDown = (event: PointerEvent) => {
    const path = event.composedPath()
    if (
      (panelRef.value && path.includes(panelRef.value)) ||
      (triggerRef.value && path.includes(triggerRef.value))
    )
      return
    closePopover()
  }

  window.addEventListener('keydown', handleWindowEscape, { capture: true })
  window.addEventListener('pointerdown', handleOutsidePointerDown, { capture: true })
  onCleanup(() => {
    window.removeEventListener('keydown', handleWindowEscape, { capture: true })
    window.removeEventListener('pointerdown', handleOutsidePointerDown, { capture: true })
  })
})

const windowTarget = typeof window !== 'undefined' ? window : undefined

useEventListener(windowTarget, 'resize', () => {
  if (!open.value) return
  updatePosition()
})

useEventListener(
  windowTarget,
  'scroll',
  (event) => {
    if (!open.value) return
    if (panelRef.value && event.target instanceof Node && panelRef.value.contains(event.target))
      return
    const rect = triggerRef.value?.getBoundingClientRect()
    if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) {
      closePopover()
      return
    }
    updatePosition()
  },
  { capture: true, passive: true },
)

defineExpose({ close: closePopover })
</script>

<template>
  <div class="live-area-filter">
    <button
      ref="triggerRef"
      type="button"
      class="live-area-filter__trigger"
      :class="{
        'is-active': !isAllArea,
        'is-open': open,
      }"
      :disabled="disabled"
      aria-haspopup="dialog"
      :aria-expanded="open"
      :aria-controls="open ? panelId : undefined"
      :aria-label="triggerAriaLabel"
      :title="displayLabel"
      @click="togglePopover"
      @keydown="handleTriggerKeydown"
    >
      <span
        class="bew-control-icon live-area-filter__icon"
        :class="isAllArea ? 'i-tabler-filter' : 'i-tabler-filter-filled'"
        aria-hidden="true"
      />
      <span class="live-area-filter__label">{{ displayLabel }}</span>
      <span
        class="bew-control-icon live-area-filter__chevron i-tabler-chevron-down"
        aria-hidden="true"
      />
    </button>

    <Teleport :to="teleportTarget || 'body'" :disabled="!teleportTarget">
      <Transition name="bew-pop">
        <div
          v-if="open"
          :id="panelId"
          ref="panelRef"
          role="dialog"
          :aria-label="$t('home.live_area_filter')"
          class="bew-popover-surface bew-menu live-area-filter__panel"
          :style="{
            top: `${popoverPosition.top}px`,
            left: `${popoverPosition.left}px`,
            width: `${popoverPosition.width}px`,
            maxHeight: `${popoverPosition.maxHeight}px`,
            transform: popoverPosition.openUp ? 'translateY(-100%)' : undefined,
            transformOrigin: popoverPosition.openUp ? 'bottom left' : 'top left',
          }"
        >
          <div class="live-area-filter__header">
            <span class="live-area-filter__title">{{ $t('home.live_area_filter') }}</span>
            <button
              v-if="!isAllArea"
              type="button"
              class="live-area-filter__reset"
              @click="handleReset"
            >
              {{ $t('home.live_area_reset') }}
            </button>
          </div>

          <div v-if="loading && areas.length === 0" class="live-area-filter__state" role="status">
            <span class="live-area-filter__state-text">{{ $t('common.loading') }}</span>
            <Button v-if="!isAllArea" size="small" type="secondary" @click="selectAllAreas">
              {{ $t('home.live_area_all') }}
            </Button>
          </div>

          <div
            v-else-if="failed && areas.length === 0"
            class="live-area-filter__state"
            role="alert"
          >
            <span class="live-area-filter__state-text">
              {{ $t('home.live_area_load_failed') }}
            </span>
            <div class="live-area-filter__state-actions">
              <Button size="small" type="primary" @click="emit('retry')">
                {{ $t('home.live_retry') }}
              </Button>
              <Button size="small" type="secondary" @click="selectAllAreas">
                {{ $t('home.live_area_all') }}
              </Button>
            </div>
          </div>

          <div v-else-if="areas.length > 0" class="live-area-filter__body">
            <div
              ref="parentsListRef"
              class="live-area-filter__parents"
              role="listbox"
              :aria-label="$t('home.live_area_filter')"
              @keydown="handleParentsKeydown"
            >
              <button
                type="button"
                role="option"
                class="bew-menu__item live-area-filter__parent-item"
                :aria-selected="isAllArea"
                @click="selectAllAreas"
              >
                <span class="bew-menu__label live-area-filter__item-text">
                  {{ $t('home.live_area_all') }}
                </span>
              </button>

              <button
                v-for="parent in areas"
                :key="parent.id"
                type="button"
                role="option"
                class="bew-menu__item live-area-filter__parent-item"
                :class="{
                  'is-browsing': activeParent?.id === parent.id,
                  'has-selection': selectedArea.parentAreaId === parent.id,
                }"
                :data-parent-id="parent.id"
                :data-browsing="activeParent?.id === parent.id ? 'true' : undefined"
                :aria-selected="selectedArea.parentAreaId === parent.id"
                :title="parent.name"
                @click="focusParent(parent.id)"
              >
                <span class="bew-menu__label live-area-filter__item-text">
                  {{ parent.name }}
                </span>
                <span
                  v-if="parent.list.length > 0"
                  class="bew-control-icon live-area-filter__parent-arrow i-tabler-chevron-right"
                  aria-hidden="true"
                />
              </button>
            </div>

            <div
              v-if="activeParent"
              ref="childrenListRef"
              class="live-area-filter__children"
              role="listbox"
              :aria-label="activeParent.name"
              @keydown="handleChildrenKeydown"
            >
              <button
                type="button"
                role="option"
                class="bew-menu__item live-area-filter__child-item live-area-filter__child-item--all"
                :aria-selected="
                  selectedArea.parentAreaId === activeParent.id && selectedArea.areaId === 0
                "
                :title="$t('home.live_area_parent_all', { name: activeParent.name })"
                @click="selectParentAll(activeParent)"
              >
                <span class="bew-menu__label live-area-filter__child-text">
                  {{ $t('home.live_area_parent_all', { name: activeParent.name }) }}
                </span>
                <span
                  v-if="selectedArea.parentAreaId === activeParent.id && selectedArea.areaId === 0"
                  class="bew-control-icon i-tabler-check"
                  aria-hidden="true"
                />
              </button>

              <button
                v-for="child in activeParent.list"
                :key="child.id"
                type="button"
                role="option"
                class="bew-menu__item live-area-filter__child-item"
                :aria-selected="
                  selectedArea.parentAreaId === activeParent.id && selectedArea.areaId === child.id
                "
                :title="child.name"
                @click="selectChildArea(activeParent, child.id, child.name)"
              >
                <span class="bew-menu__label live-area-filter__child-text">
                  {{ child.name }}
                </span>
                <span
                  v-if="
                    selectedArea.parentAreaId === activeParent.id &&
                    selectedArea.areaId === child.id
                  "
                  class="bew-control-icon i-tabler-check"
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style lang="scss" scoped>
.live-area-filter {
  position: relative;
  display: inline-flex;
  min-width: 0;
  max-width: 100%;
}

.live-area-filter__trigger {
  display: inline-flex;
  align-items: center;
  gap: var(--bew-space-1);
  box-sizing: border-box;
  height: 28px;
  min-width: 0;
  max-width: min(260px, 100%);
  padding: 0 var(--bew-space-2);
  border: 0;
  border-radius: var(--bew-interactive-radius);
  background: var(--bew-fill-1);
  color: var(--bew-text-1);
  font-family: inherit;
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-caption);
  appearance: none;
  cursor: pointer;
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard),
    opacity var(--bew-duration-fast) var(--bew-ease-standard);

  &:enabled:hover {
    background: var(--bew-fill-2);
  }

  &:focus-visible {
    outline: 2px solid var(--bew-theme-color-40);
    outline-offset: var(--bew-space-0-5);
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  &.is-active {
    background: var(--bew-theme-color-10);
    color: var(--bew-theme-color);

    &:enabled:hover {
      background: var(--bew-theme-color-20);
    }
  }
}

.live-area-filter__icon,
.live-area-filter__chevron {
  flex: none;
  width: 14px;
  height: 14px;
  font-size: 14px;
}

.live-area-filter__chevron {
  color: currentColor;
  opacity: 0.8;
  transition: transform var(--bew-duration-fast) var(--bew-ease-standard);
}

.live-area-filter__trigger.is-open .live-area-filter__chevron {
  transform: rotate(180deg);
}

.live-area-filter__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.live-area-filter__panel {
  container-type: inline-size;
  position: fixed;
  z-index: calc(var(--bew-z-top-bar) - 1);
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  overflow: hidden;
  padding: var(--bew-space-2);
  overscroll-behavior: contain;
}

.live-area-filter__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-2);
  padding: var(--bew-space-1) var(--bew-space-2) var(--bew-space-2);
  border-bottom: 1px solid var(--bew-border-color);
  flex: none;
}

.live-area-filter__title {
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-control);
}

.live-area-filter__reset {
  padding: 0 var(--bew-space-1);
  border: 0;
  background: transparent;
  color: var(--bew-theme-color);
  font: inherit;
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-medium);
  line-height: var(--bew-line-height-caption);
  cursor: pointer;

  &:hover,
  &:focus-visible {
    text-decoration: underline;
  }
}

.live-area-filter__state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--bew-space-3);
  padding: var(--bew-space-5) var(--bew-space-3);
  text-align: center;
}

.live-area-filter__state-text {
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
}

.live-area-filter__state-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--bew-space-2);
}

.live-area-filter__body {
  display: grid;
  grid-template-columns: minmax(120px, 140px) minmax(0, 1fr);
  min-height: 0;
  flex: 1 1 auto;
  overflow: hidden;
  padding-top: var(--bew-space-2);
  gap: var(--bew-space-2);
}

.live-area-filter__parents {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-0-5);
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: var(--bew-space-2);
  border-right: 1px solid var(--bew-border-color);
}

.live-area-filter__parent-item {
  min-height: 30px;
  padding: var(--bew-space-1) var(--bew-space-2);

  &.is-browsing:not([aria-selected='true']) {
    background: var(--bew-fill-1);
    color: var(--bew-text-1);
  }
}

.live-area-filter__parent-arrow {
  flex: none;
  width: 14px;
  height: 14px;
  font-size: 14px;
  opacity: 0.6;
}

.live-area-filter__item-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.live-area-filter__children {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-content: start;
  gap: var(--bew-space-1);
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: var(--bew-space-1);
}

.live-area-filter__child-item {
  min-height: 32px;
  padding: var(--bew-space-1) var(--bew-space-2);
  align-items: center;
}

.live-area-filter__child-item--all {
  grid-column: 1 / -1;
}

.live-area-filter__child-text {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
  line-height: 1.3;
}

@container (max-width: 390px) {
  .live-area-filter__body {
    display: flex;
    flex-direction: column;
    gap: var(--bew-space-2);
  }

  .live-area-filter__parents {
    flex-direction: row;
    flex: none;
    overflow-x: auto;
    overflow-y: hidden;
    padding-right: 0;
    padding-bottom: var(--bew-space-2);
    border-right: 0;
    border-bottom: 1px solid var(--bew-border-color);
  }

  .live-area-filter__parent-item {
    width: auto;
    flex: 0 0 auto;
  }

  .live-area-filter__parent-arrow {
    display: none;
  }
}

@container (max-width: 280px) {
  .live-area-filter__children {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (prefers-reduced-motion: reduce) {
  .live-area-filter__trigger,
  .live-area-filter__chevron {
    transition: none;
  }
}
</style>
