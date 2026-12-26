<script setup lang="ts">
import { settings } from '~/logic'

defineProps<{
  url: string
  immersive: boolean
  openLabel: string
  closeLabel: string
}>()

const emit = defineEmits<{
  syncUrl: []
  open: []
  close: []
}>()
</script>

<template>
  <div class="frame-actions">
    <div class="frame-actions__bar">
      <a
        v-if="!immersive"
        class="bew-modal-icon-button frame-actions__open"
        :class="{ 'bew-modal-icon-button--no-glass': !settings.enableFrostedGlass }"
        :href="url"
        target="_blank"
        rel="noopener noreferrer"
        @pointerdown="emit('syncUrl')"
        @focus="emit('syncUrl')"
        @contextmenu="emit('syncUrl')"
        @click.prevent.stop="emit('open')"
      >
        <span>{{ openLabel }}</span>
        <span class="bew-control-icon i-tabler-external-link" aria-hidden="true" />
      </a>
      <button
        type="button"
        class="bew-modal-icon-button"
        :class="{ 'bew-modal-icon-button--no-glass': !settings.enableFrostedGlass }"
        :aria-label="closeLabel"
        @click="emit('close')"
      >
        <span class="bew-control-icon i-tabler-x" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped lang="scss">
.frame-actions {
  position: absolute;
  top: 50%;
  left: 50%;
  z-index: 3;
  pointer-events: none;
  transform: translate(-50%, -50%);
}

.frame-actions__bar {
  position: absolute;
  right: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  gap: var(--bew-space-2);
  pointer-events: auto;
  transform: translateY(calc(100% + var(--bew-space-3)));
}

.frame-actions__open {
  gap: var(--bew-space-1);
  width: auto;
  padding: 0 var(--bew-space-3);
  text-decoration: none;
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-control);
}

// 悬浮于内容上方，深色下也需要足够的不透明度。
.frame-actions .bew-modal-icon-button {
  background: var(--bew-elevated);

  &:hover {
    color: var(--bew-text-1);
    background: var(--bew-control-action-hover);
  }
}

:is(.moments-dialog-enter-active, .moments-dialog-leave-active) .frame-actions {
  .bew-modal-icon-button {
    transition-property: background-color, border-color, box-shadow, backdrop-filter;
    transition-duration: var(--dialog-transition-duration);
    transition-timing-function: var(--bew-ease-standard);
  }

  span {
    transition: opacity var(--dialog-transition-duration) var(--bew-ease-standard);
  }
}

:is(.moments-dialog-enter-from, .moments-dialog-leave-to) .frame-actions {
  .bew-modal-icon-button {
    background: transparent;
    border-color: transparent;
    box-shadow: none;
  }

  .bew-modal-icon-button:not(.bew-modal-icon-button--no-glass) {
    backdrop-filter: blur(0px) saturate(100%);
  }

  span {
    opacity: 0;
  }
}
</style>
