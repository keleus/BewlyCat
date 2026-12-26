<script setup lang="ts">
import Button from '~/components/Button.vue'
import Radio from '~/components/Radio.vue'
import type { ConfirmDialogRequest } from '~/composables/useConfirmDialog'
import { settings } from '~/logic'

defineProps<{
  request: ConfirmDialogRequest
}>()

const emit = defineEmits<{
  finish: [confirmed: boolean]
}>()
</script>

<template>
  <div
    class="bew-confirm-dialog"
    :class="{ 'bew-confirm-dialog--frosted': settings.enableFrostedGlass }"
    role="alertdialog"
    aria-modal="true"
    :aria-label="$t('common.operation.confirm')"
  >
    <div class="bew-confirm-dialog__backdrop" @click="emit('finish', false)" />
    <div class="bew-confirm-dialog__panel">
      <header class="bew-confirm-dialog__header">
        <p class="bew-confirm-dialog__title">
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
        <p class="bew-confirm-dialog__message">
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
      <footer class="bew-confirm-dialog__footer">
        <Button type="tertiary" @click="emit('finish', true)">
          {{ request.confirmLabel || $t('common.operation.confirm') }}
        </Button>
        <Button type="primary" @click="emit('finish', false)">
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
</style>
