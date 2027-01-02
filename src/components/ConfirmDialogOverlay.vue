<script setup lang="ts">
import { useEventListener } from '@vueuse/core'

import Button from '~/components/Button.vue'
import Radio from '~/components/Radio.vue'
import type { ConfirmDialogOriginPoint, ConfirmDialogRequest } from '~/composables/useConfirmDialog'
import { settings } from '~/logic'
import { findLeafActiveElement } from '~/utils/element'

const props = defineProps<{
  request: ConfirmDialogRequest
}>()

const emit = defineEmits<{
  finish: [confirmed: boolean, origin?: ConfirmDialogOriginPoint]
}>()

const SAME_SPOT_RADIUS_PX = 24
const PENDING_GUARDED_CLICK_TTL_MS = 100

const panel = ref<HTMLElement>()
let previousFocus: Element | undefined
let mountedAt = 0
const guardedPointerIds = new Set<number>()
let pendingGuardedPointerClick = false
let pendingGuardedClickTimer: ReturnType<typeof setTimeout> | undefined
let sameSpotGuard: { x: number; y: number; expiresAt: number } | null = null

const isDanger = computed(() => props.request.confirmVariant === 'danger')
const isSplitEnd = computed(() => props.request.confirmPlacement === 'split-end')
const isSplit = computed(() => props.request.confirmPlacement === 'split-start' || isSplitEnd.value)
const cancelButtonType = computed(() => (isDanger.value ? 'secondary' : 'primary'))
const cancelButtonClass = computed(() => ({ 'bew-confirm-dialog__cancel--danger': isDanger.value }))
const titleId = computed(() => `bew-confirm-dialog-title-${props.request.id}`)
const messageId = computed(() => `bew-confirm-dialog-message-${props.request.id}`)

function getMonotonicNow() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

function isConfirmGuarded() {
  const guardMs = props.request.confirmGuardMs ?? 0
  return guardMs > 0 && getMonotonicNow() - mountedAt < guardMs
}

function isNearSameSpot(x: number, y: number) {
  if (!sameSpotGuard) return false
  return Math.hypot(x - sameSpotGuard.x, y - sameSpotGuard.y) <= SAME_SPOT_RADIUS_PX
}

function extendSameSpotGuard(x: number, y: number, now = getMonotonicNow()) {
  const guardMs = props.request.confirmGuardMs ?? 0
  if (guardMs <= 0 || !Number.isFinite(x) || !Number.isFinite(y)) return
  sameSpotGuard = { x, y, expiresAt: now + guardMs }
}

function isSameSpotPointerBlocked(event: Pick<MouseEvent, 'clientX' | 'clientY'>) {
  if (!sameSpotGuard) return false
  const now = getMonotonicNow()
  if (now >= sameSpotGuard.expiresAt) {
    sameSpotGuard = null
    return false
  }
  if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return false
  if (!isNearSameSpot(event.clientX, event.clientY)) {
    if (!isConfirmGuarded()) sameSpotGuard = null
    return false
  }
  return true
}

function clearPendingGuardedClick() {
  pendingGuardedPointerClick = false
  if (pendingGuardedClickTimer !== undefined) {
    clearTimeout(pendingGuardedClickTimer)
    pendingGuardedClickTimer = undefined
  }
}

onMounted(() => {
  mountedAt = getMonotonicNow()
  const guardMs = props.request.confirmGuardMs ?? 0
  if (guardMs > 0 && props.request.previousConfirmOrigin) {
    sameSpotGuard = {
      x: props.request.previousConfirmOrigin.x,
      y: props.request.previousConfirmOrigin.y,
      expiresAt: mountedAt + guardMs,
    }
  }
  previousFocus = findLeafActiveElement(document)
  const initialTarget =
    props.request.initialFocus === 'cancel'
      ? panel.value?.querySelector<HTMLButtonElement>('[data-confirm-dialog-action="cancel"]')
      : undefined
  ;(initialTarget ?? panel.value)?.focus({ preventScroll: true })
})

onBeforeUnmount(() => {
  clearPendingGuardedClick()
  guardedPointerIds.clear()
  sameSpotGuard = null
  if (
    previousFocus instanceof HTMLElement &&
    previousFocus.isConnected &&
    panel.value?.contains(findLeafActiveElement(document) ?? null)
  )
    previousFocus.focus({ preventScroll: true })
})

function handleConfirmPointerDown(event: PointerEvent) {
  clearPendingGuardedClick()
  const now = getMonotonicNow()
  if (isConfirmGuarded() || isSameSpotPointerBlocked(event)) {
    guardedPointerIds.add(event.pointerId)
    extendSameSpotGuard(event.clientX, event.clientY, now)
  } else {
    guardedPointerIds.delete(event.pointerId)
  }
}

function handleWindowPointerUp(event: PointerEvent) {
  if (!guardedPointerIds.delete(event.pointerId)) return
  pendingGuardedPointerClick = true
  if (pendingGuardedClickTimer !== undefined) clearTimeout(pendingGuardedClickTimer)
  pendingGuardedClickTimer = setTimeout(() => {
    pendingGuardedPointerClick = false
    pendingGuardedClickTimer = undefined
  }, PENDING_GUARDED_CLICK_TTL_MS)
}

function handleWindowPointerCancel(event: PointerEvent) {
  guardedPointerIds.delete(event.pointerId)
}

useEventListener(window, 'pointerup', handleWindowPointerUp, { capture: true })
useEventListener(window, 'pointercancel', handleWindowPointerCancel, { capture: true })

function handleConfirmKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' && event.key !== ' ' && event.code !== 'Space') return
  if (event.repeat || isConfirmGuarded()) {
    event.preventDefault()
    event.stopPropagation()
  }
}

function handleConfirmClick(event: MouseEvent) {
  const isPointerClick =
    event.detail !== 0 || ('pointerType' in event && Boolean((event as PointerEvent).pointerType))
  const wasGuardedPointer =
    isPointerClick && (pendingGuardedPointerClick || guardedPointerIds.size > 0)
  if (isPointerClick) {
    clearPendingGuardedClick()
    guardedPointerIds.clear()
  }
  const now = getMonotonicNow()
  if (
    wasGuardedPointer ||
    isConfirmGuarded() ||
    (isPointerClick && isSameSpotPointerBlocked(event))
  ) {
    if (isPointerClick) extendSameSpotGuard(event.clientX, event.clientY, now)
    event.preventDefault()
    event.stopPropagation()
    return
  }
  const origin =
    isPointerClick && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
      ? { x: event.clientX, y: event.clientY }
      : undefined
  emit('finish', true, origin)
}

// 在 Shadow DOM 内判断实际焦点。按钮自行处理原生激活，默认仅面板本身接受回车确认。
function handleEnter(event: KeyboardEvent) {
  if (event.defaultPrevented) return
  if (event.isComposing || event.keyCode === 229 || event.repeat) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  if (event.target !== panel.value) return
  event.preventDefault()
  event.stopPropagation()
  if (props.request.confirmOnEnter === false) return
  emit('finish', true)
}

function handleSpace(event: KeyboardEvent) {
  if (event.repeat) {
    event.preventDefault()
    event.stopPropagation()
  }
}

function handleTab(event: KeyboardEvent) {
  const controls = panel.value?.querySelectorAll<HTMLElement>('button:enabled, input:enabled')
  if (!controls?.length) return
  const first = controls[0]
  const last = controls[controls.length - 1]
  if (
    event.shiftKey ? event.target === first || event.target === panel.value : event.target === last
  ) {
    event.preventDefault()
    const target = event.shiftKey ? last : first
    target.focus({ preventScroll: true })
  }
}
</script>

<template>
  <div
    class="bew-confirm-dialog"
    :class="{ 'bew-confirm-dialog--frosted': settings.enableFrostedGlass }"
  >
    <div class="bew-confirm-dialog__backdrop" @mousedown.prevent @click="emit('finish', false)" />
    <div
      ref="panel"
      class="bew-confirm-dialog__panel"
      :class="{
        'bew-confirm-dialog__panel--danger': isDanger,
        'bew-confirm-dialog__panel--split': isSplit,
      }"
      role="alertdialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      :aria-describedby="messageId"
      tabindex="-1"
      @keydown.enter.stop="handleEnter"
      @keydown.space.stop="handleSpace"
      @keydown.tab="handleTab"
    >
      <header class="bew-confirm-dialog__header">
        <p :id="titleId" class="bew-confirm-dialog__title">
          {{ request.title || $t('common.operation.confirm') }}
        </p>
        <button
          type="button"
          class="bew-modal-icon-button bew-confirm-dialog__close"
          :class="{ 'bew-modal-icon-button--no-glass': !settings.enableFrostedGlass }"
          :aria-label="$t('common.operation.close')"
          :title="$t('common.operation.close')"
          @click="emit('finish', false)"
        >
          <div class="bew-control-icon i-tabler-x" aria-hidden="true" />
        </button>
      </header>
      <div class="bew-confirm-dialog__body">
        <p :id="messageId" class="bew-confirm-dialog__message">
          {{ request.message }}
        </p>
        <div v-if="request.toggleFields?.length" class="bew-confirm-dialog__fields">
          <div
            v-for="field in request.toggleFields"
            :key="field.id"
            class="bew-confirm-dialog__field"
          >
            <span class="bew-confirm-dialog__field-label">{{ field.label }}</span>
            <!-- 调用方在确认后读取这些字段的值，因此直接写回请求对象。 -->
            <Radio
              v-model="field.value"
              :label="field.value ? field.enabledLabel : field.disabledLabel"
            />
          </div>
        </div>
      </div>
      <footer
        class="bew-confirm-dialog__footer"
        :class="{
          'bew-confirm-dialog__footer--danger': isDanger,
          'bew-confirm-dialog__footer--split': isSplit,
        }"
      >
        <Button
          v-if="isSplitEnd"
          :type="cancelButtonType"
          :class="cancelButtonClass"
          data-confirm-dialog-action="cancel"
          @click="emit('finish', false)"
        >
          {{ $t('common.operation.cancel') }}
        </Button>
        <Button
          :type="isDanger ? 'error' : 'tertiary'"
          :class="{
            'bew-confirm-dialog__confirm--danger': isDanger,
            'bew-confirm-dialog__confirm--split': isSplit && !isDanger,
          }"
          data-confirm-dialog-action="confirm"
          @pointerdown="handleConfirmPointerDown"
          @keydown="handleConfirmKeydown"
          @click="handleConfirmClick"
        >
          {{ request.confirmLabel || $t('common.operation.confirm') }}
        </Button>
        <Button
          v-if="!isSplitEnd"
          :type="cancelButtonType"
          :class="cancelButtonClass"
          data-confirm-dialog-action="cancel"
          @click="emit('finish', false)"
        >
          {{ $t('common.operation.cancel') }}
        </Button>
      </footer>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.bew-confirm-dialog {
  position: fixed;
  inset: 0;
  z-index: var(--bew-z-confirm-dialog);
  pointer-events: auto;
  animation: bew-confirm-dialog-enter var(--bew-duration-moderate, 300ms)
    var(--bew-ease-standard, ease) both;
}

.bew-confirm-dialog__backdrop {
  position: absolute;
  inset: 0;
  background: rgb(0 0 0 / 40%);
}

.bew-confirm-dialog__panel {
  position: absolute;
  top: 50%;
  left: 50%;
  display: flex;
  flex-direction: column;
  width: 420px;
  max-width: calc(100vw - 32px);
  overflow: hidden;
  background-color: var(--bew-elevated-alt-solid);
  border: 1px solid var(--bew-border-color);
  border-radius: var(--bew-modal-radius);
  box-shadow: var(--bew-shadow-4), var(--bew-shadow-edge-glow-2);
  backdrop-filter: none;
  transform: translate(-50%, -50%);
}

// 毛玻璃开启时避免在根层或面板自身做 opacity < 1 动画，防止 Chromium 跳过 backdrop-filter 而在末帧突现。
.bew-confirm-dialog--frosted {
  animation: none;

  .bew-confirm-dialog__backdrop {
    animation: bew-confirm-dialog-enter var(--bew-duration-moderate, 300ms)
      var(--bew-ease-standard, ease) both;
  }

  .bew-confirm-dialog__panel {
    background-color: var(--bew-elevated-alt);
    backdrop-filter: var(--bew-filter-glass-2);
    animation: bew-confirm-dialog-glass-enter var(--bew-duration-moderate, 300ms)
      var(--bew-ease-standard, ease) both;
  }

  .bew-confirm-dialog__panel > * {
    animation: bew-confirm-dialog-enter var(--bew-duration-moderate, 300ms)
      var(--bew-ease-standard, ease) both;
  }
}

@keyframes bew-confirm-dialog-enter {
  from {
    opacity: 0;
  }

  to {
    opacity: 1;
  }
}

@keyframes bew-confirm-dialog-glass-enter {
  from {
    backdrop-filter: blur(0px) saturate(100%);
    background-color: transparent;
    border-color: transparent;
    box-shadow: none;
  }

  to {
    backdrop-filter: var(--bew-filter-glass-2);
    background-color: var(--bew-elevated-alt);
    border-color: var(--bew-border-color);
    box-shadow: var(--bew-shadow-4), var(--bew-shadow-edge-glow-2);
  }
}

@media (prefers-reduced-motion: reduce) {
  .bew-confirm-dialog,
  .bew-confirm-dialog--frosted .bew-confirm-dialog__backdrop,
  .bew-confirm-dialog--frosted .bew-confirm-dialog__panel,
  .bew-confirm-dialog--frosted .bew-confirm-dialog__panel > * {
    animation: none;
  }
}

.bew-confirm-dialog__header {
  display: flex;
  gap: var(--bew-space-4);
  align-items: center;
  justify-content: space-between;
  min-height: 70px;
  padding: 0 var(--bew-space-8);
}

.bew-confirm-dialog__title {
  margin: 0;
  font-size: var(--bew-font-size-title);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-title);
}

.bew-confirm-dialog__body {
  max-height: min(60vh, 480px);
  padding: var(--bew-space-2) var(--bew-space-8) var(--bew-space-2);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.bew-confirm-dialog__message {
  margin: 0;
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-body);
  font-weight: var(--bew-font-weight-regular);
  line-height: var(--bew-line-height-body);
  white-space: pre-line;
}

.bew-confirm-dialog__fields {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-2);
  margin-top: var(--bew-space-4);
}

.bew-confirm-dialog__field {
  display: flex;
  min-height: 48px;
  gap: var(--bew-space-4);
  align-items: center;
  justify-content: space-between;
  padding: var(--bew-space-2) var(--bew-space-3);
  background: var(--bew-fill-1);
  border: 1px solid var(--bew-border-color);
  border-radius: var(--bew-interactive-radius);
}

.bew-confirm-dialog__field-label {
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-control);
}

.bew-confirm-dialog__footer {
  display: flex;
  gap: var(--bew-space-2);
  justify-content: flex-end;
  padding: var(--bew-space-2) var(--bew-space-8) var(--bew-space-6);
}

.bew-confirm-dialog__footer--danger {
  justify-content: space-between;
  flex-wrap: wrap;
  row-gap: var(--bew-space-3);
}

.bew-confirm-dialog__footer--split {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--bew-space-3);
  align-items: stretch;
}

.bew-confirm-dialog__footer--split > .b-button {
  --b-button-width: 100%;
  --b-button-height: auto;
  min-width: 0;
  max-width: 100%;
  min-height: var(--bew-control-height);
  padding-block: 6px;
  justify-content: center;
  white-space: normal;
  text-align: center;
  overflow-wrap: break-word;
}

.bew-confirm-dialog__footer--split .bew-confirm-dialog__confirm--split {
  --b-button-border-width: 1px;
  --b-button-border-color: var(--bew-border-color);
}

.bew-confirm-dialog__footer--danger .bew-confirm-dialog__confirm--danger {
  --b-button-color-hover: var(--bew-error-color-80);

  &:focus-visible {
    outline-color: var(--bew-error-color-40);
  }
}

.bew-confirm-dialog__footer--danger .bew-confirm-dialog__cancel--danger {
  --b-button-border-width: 1px;
  --b-button-border-color: var(--bew-border-color);
}

.bew-confirm-dialog__panel--split {
  max-height: calc(100vh - 16px);
  max-height: calc(100dvh - 16px);

  .bew-confirm-dialog__header {
    flex-shrink: 0;
    padding-block: var(--bew-space-3);
  }

  .bew-confirm-dialog__title {
    min-width: 0;
    overflow-wrap: break-word;
  }

  .bew-confirm-dialog__close {
    flex-shrink: 0;
  }

  .bew-confirm-dialog__body {
    flex: 1 1 auto;
    min-height: 0;
    max-height: none;
  }

  .bew-confirm-dialog__footer--split {
    flex-shrink: 0;
  }
}

@media (max-width: 480px), (max-height: 360px) {
  .bew-confirm-dialog__panel--split {
    max-width: calc(100vw - 16px);

    .bew-confirm-dialog__header {
      min-height: 44px;
      padding: var(--bew-space-2) var(--bew-space-4) var(--bew-space-1);
    }

    .bew-confirm-dialog__body {
      padding: var(--bew-space-1) var(--bew-space-4) var(--bew-space-2);
    }

    .bew-confirm-dialog__footer--split {
      padding: var(--bew-space-2) var(--bew-space-4) var(--bew-space-3);
    }
  }
}

@media (max-height: 260px) {
  .bew-confirm-dialog__panel--split {
    max-height: calc(100vh - 8px);
    max-height: calc(100dvh - 8px);

    .bew-confirm-dialog__header {
      min-height: 32px;
      padding: var(--bew-space-1) var(--bew-space-3) var(--bew-space-0-5);
    }

    .bew-confirm-dialog__title {
      font-size: var(--bew-font-size-control);
      line-height: var(--bew-line-height-control);
    }

    .bew-confirm-dialog__close {
      --bew-modal-icon-button-size: 28px;
      width: 28px;
      height: 28px;
    }

    .bew-confirm-dialog__body {
      padding: var(--bew-space-0-5) var(--bew-space-3) var(--bew-space-1);
    }

    .bew-confirm-dialog__message {
      font-size: var(--bew-font-size-control);
      line-height: var(--bew-line-height-control);
    }

    .bew-confirm-dialog__footer--split {
      gap: var(--bew-space-2);
      padding: var(--bew-space-1) var(--bew-space-3) var(--bew-space-2);
    }

    .bew-confirm-dialog__footer--split > .b-button {
      min-height: 28px;
      padding-block: 4px;
      --b-button-padding: 6px;
      --b-button-font-size: var(--bew-font-size-caption);
      --b-button-line-height: var(--bew-line-height-caption);
    }
  }
}
</style>
