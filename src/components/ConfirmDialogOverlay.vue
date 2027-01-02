<script setup lang="ts">
import Button from '~/components/Button.vue'
import Radio from '~/components/Radio.vue'
import type { ConfirmDialogRequest } from '~/composables/useConfirmDialog'
import { settings } from '~/logic'
import { findLeafActiveElement } from '~/utils/element'

const props = defineProps<{
  request: ConfirmDialogRequest
}>()

const emit = defineEmits<{
  finish: [confirmed: boolean]
}>()

const panel = ref<HTMLElement>()
let previousFocus: Element | undefined
let mountedAt = 0
let confirmPointerDownGuarded = false

const isDanger = computed(() => props.request.confirmVariant === 'danger')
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

onMounted(() => {
  mountedAt = getMonotonicNow()
  previousFocus = findLeafActiveElement(document)
  const initialTarget =
    props.request.initialFocus === 'cancel'
      ? panel.value?.querySelector<HTMLButtonElement>('[data-confirm-dialog-action="cancel"]')
      : undefined
  ;(initialTarget ?? panel.value)?.focus({ preventScroll: true })
})

onBeforeUnmount(() => {
  if (
    previousFocus instanceof HTMLElement &&
    previousFocus.isConnected &&
    panel.value?.contains(findLeafActiveElement(document) ?? null)
  )
    previousFocus.focus({ preventScroll: true })
})

function handleConfirmPointerDown() {
  confirmPointerDownGuarded = isConfirmGuarded()
}

function resetConfirmPointerGuard() {
  confirmPointerDownGuarded = false
}

function handleConfirmKeydown(event: KeyboardEvent) {
  resetConfirmPointerGuard()
  if (event.key !== 'Enter' && event.key !== ' ' && event.code !== 'Space') return
  if (event.repeat || isConfirmGuarded()) {
    event.preventDefault()
    event.stopPropagation()
  }
}

function handleConfirmClick(event: MouseEvent) {
  const wasPointerDownGuarded = event.detail !== 0 && confirmPointerDownGuarded
  confirmPointerDownGuarded = false
  if (wasPointerDownGuarded || isConfirmGuarded()) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  emit('finish', true)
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
    <div class="bew-confirm-dialog__backdrop" @click="emit('finish', false)" />
    <div
      ref="panel"
      class="bew-confirm-dialog__panel"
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
        :class="{ 'bew-confirm-dialog__footer--danger': isDanger }"
      >
        <Button
          :type="isDanger ? 'error' : 'tertiary'"
          :class="{ 'bew-confirm-dialog__confirm--danger': isDanger }"
          data-confirm-dialog-action="confirm"
          @pointerdown="handleConfirmPointerDown"
          @pointercancel="resetConfirmPointerGuard"
          @blur="resetConfirmPointerGuard"
          @keydown="handleConfirmKeydown"
          @click="handleConfirmClick"
        >
          {{ request.confirmLabel || $t('common.operation.confirm') }}
        </Button>
        <Button
          :type="isDanger ? 'secondary' : 'primary'"
          :class="{ 'bew-confirm-dialog__cancel--danger': isDanger }"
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
</style>
