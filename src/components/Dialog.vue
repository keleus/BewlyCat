<script lang="ts">
// Teleport 后不能用父子关系判断层级。离场过渡结束、实例卸载前仍由最上层占用快捷键。
const dialogStack: symbol[] = []
</script>

<script setup lang="ts">
import { onKeyStroke } from '@vueuse/core'

import Button from '~/components/Button.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { settings } from '~/logic'

const props = withDefaults(
  defineProps<{
    title?: string
    desc?: string
    center?: boolean
    frostedGlass?: boolean
    appendToBewlyBody?: boolean
    width?: string | number
    maxWidth?: string | number
    /** 对话框整体高度（含 header/footer） */
    height?: string | number
    contentHeight?: string | number
    contentMaxHeight?: string | number
    /** 顶部偏移；设置后改为顶部对齐（类似小红书 note 详情），不再垂直居中 */
    topOffset?: string | number
    /** 去掉内容区内边距（保留顶部 header），用于 iframe 详情等贴边场景 */
    contentFlush?: boolean
    /** 是否显示对话框顶栏 */
    showHeader?: boolean
    /** Vue Transition 名称；可为需要避免缩放的详情弹窗指定独立过渡 */
    transitionName?: string
    /** 是否显示边框和边缘光 */
    showBorder?: boolean
    showFooter?: boolean
    centerFooter?: boolean
    loading?: boolean
    /** 执行进度由内容区展示时，可隐藏默认的加载遮罩。 */
    showLoadingOverlay?: boolean
    preventCloseWhenLoading?: boolean
    /** 详情浮窗没有确认操作，应让链接和按钮自行响应 Enter。 */
    confirmOnEnter?: boolean
    closeOnConfirm?: boolean
  }>(),
  {
    confirmOnEnter: true,
    closeOnConfirm: true,
    preventCloseWhenLoading: true,
    showLoadingOverlay: true,
    frostedGlass: true,
    showHeader: true,
    showBorder: true,
    showFooter: true,
    contentFlush: false,
    transitionName: 'modal',
  },
)

const emit = defineEmits(['close', 'confirm'])

const showShortcut = ref<boolean>(false)
const { mainAppRef } = useBewlyApp()
const showDialog = ref<boolean>(false)
/**
 * Closing protocol:
 * 1) handleClose only sets showDialog=false (starts leave transition)
 * 2) @after-leave emits `close` so parents can v-if-unmount after DOM is clean
 * Never emit close + parent-unmount while Transition/Teleport still patching
 * (that caused insertBefore NotFoundError and "works only once" ghost overlays).
 */
let isClosing = false
let closeEmitted = false
const dialogId = Symbol('Dialog')

function canHandleKey(event: KeyboardEvent) {
  return (
    dialogStack.at(-1) === dialogId &&
    showDialog.value &&
    !isClosing &&
    !event.defaultPrevented &&
    !event.isComposing &&
    event.keyCode !== 229 &&
    !event.repeat
  )
}

onKeyStroke('Enter', (e: KeyboardEvent) => {
  if (!props.confirmOnEnter || !canHandleKey(e)) return
  // 窗口收到的 target 可能是 Shadow DOM 宿主，保留实际控件的键盘操作。
  if (
    e
      .composedPath()
      .some(
        (node) =>
          node instanceof HTMLElement &&
          (node.isContentEditable ||
            node.matches('button, a[href], input, textarea, select, summary, [role="button"]')),
      )
  )
    return
  e.preventDefault()
  handleConfirm()
})
onKeyStroke('Escape', (e: KeyboardEvent) => {
  if (!canHandleKey(e)) return

  e.preventDefault()
  if (props.loading && props.preventCloseWhenLoading) return
  handleClose()
})

const dialogWidth = computed(() => {
  return typeof props.width === 'number' ? `${props.width}px` : props.width || '400px'
})
const dialogMaxWidth = computed(() => {
  return typeof props.maxWidth === 'number' ? `${props.maxWidth}px` : props.maxWidth || 'unset'
})
const dialogHeight = computed(() => {
  if (props.height === undefined || props.height === null || props.height === '') return undefined
  return typeof props.height === 'number' ? `${props.height}px` : props.height
})
const dialogTopOffset = computed(() => {
  if (props.topOffset === undefined || props.topOffset === null || props.topOffset === '')
    return undefined
  return typeof props.topOffset === 'number' ? `${props.topOffset}px` : props.topOffset
})
const dialogContentHeight = computed(() => {
  return typeof props.contentHeight === 'number'
    ? `${props.contentHeight}px`
    : props.contentHeight || 'auto'
})
const dialogContentMaxHeight = computed(() => {
  return typeof props.contentMaxHeight === 'number'
    ? `${props.contentMaxHeight}px`
    : props.contentMaxHeight || 'auto'
})
const frostedGlassEnabled = computed(
  () => settings.value.enableFrostedGlass && props.frostedGlass !== false,
)
const dialogPanelStyle = computed(() => {
  const topAligned = dialogTopOffset.value !== undefined
  return {
    width: dialogWidth.value,
    maxWidth: dialogMaxWidth.value,
    height: dialogHeight.value,
    top: topAligned ? dialogTopOffset.value : '50%',
    left: '50%',
    transform: topAligned ? 'translateX(-50%)' : 'translate(-50%, -50%)',
    overflow: topAligned ? 'visible' : 'hidden',
  }
})

onKeyStroke(
  'Alt',
  (e: KeyboardEvent) => {
    e.preventDefault()
    showShortcut.value = true
  },
  { eventName: 'keydown' },
)
onKeyStroke(
  'Alt',
  (e: KeyboardEvent) => {
    e.preventDefault()
    showShortcut.value = false
  },
  { eventName: 'keyup' },
)

onMounted(() => {
  dialogStack.push(dialogId)
  showDialog.value = true
})

onBeforeUnmount(() => {
  const index = dialogStack.indexOf(dialogId)
  if (index !== -1) dialogStack.splice(index, 1)
  // Parent forced unmount (e.g. v-if=false while still open) — ensure close is observed once.
  emitCloseOnce()
})

function emitCloseOnce() {
  if (closeEmitted) return
  closeEmitted = true
  isClosing = true
  emit('close')
}

function onAfterLeave() {
  // Leave finished (or instant when no CSS transition) — safe for parent to unmount.
  emitCloseOnce()
}

function handleClose() {
  if (isClosing || closeEmitted) return
  if (props.loading && props.preventCloseWhenLoading) return

  isClosing = true
  // Already hidden (e.g. closed before enter finished) — no leave hook will run.
  if (!showDialog.value) {
    emitCloseOnce()
    return
  }
  showDialog.value = false
  // `close` is emitted in onAfterLeave after the leaving node is removed from DOM.
}

function handleConfirm() {
  if (isClosing || closeEmitted || props.loading) return

  emit('confirm')
  if (props.closeOnConfirm && !props.loading) handleClose()
}

defineExpose({ close: handleClose })
</script>

<template>
  <Teleport :to="mainAppRef" :disabled="!appendToBewlyBody">
    <Transition :name="transitionName" @after-leave="onAfterLeave">
      <div
        v-if="showDialog"
        class="dialog"
        :class="{ 'dialog--frosted': frostedGlassEnabled }"
        style="z-index: var(--bew-z-dialog)"
        pos="fixed top-0 left-0"
        w-full
        h-full
        pointer-events-auto
      >
        <div
          class="dialog__backdrop"
          bg="black opacity-40 dark:opacity-40"
          pos="absolute top-0 left-0"
          w-full
          h-full
          z-0
          @click="handleClose"
        />
        <slot name="floating-actions" />
        <div
          :style="dialogPanelStyle"
          pos="absolute"
          rounded="$bew-modal-radius"
          z-2
          antialiased
          class="dialog__panel"
          :class="{ 'dialog__panel--borderless': !showBorder }"
        >
          <!-- loading masking -->
          <Transition name="fade">
            <div
              v-if="loading && showLoadingOverlay"
              pos="absolute top-0 left-0"
              w-full
              h-full
              bg="white dark:black opacity-60 dark:opacity-60"
              flex="~ justify-center items-center"
              rounded="$bew-modal-radius"
              z-2
            >
              <div i-svg-spinners-ring-resize text="size-$bew-icon-size-xl" />
            </div>
          </Transition>

          <header
            v-if="showHeader"
            style="
              text-shadow:
                0 0 10px var(--bew-elevated-solid),
                0 0 15px var(--bew-elevated-solid);
            "
            pos="sticky top-0 left-0"
            w-full
            h-70px
            px-8
            flex
            items-center
            justify-between
            rounded="t-$bew-modal-radius"
            z-1
          >
            <div
              pos="absolute top-0 left-0"
              w-inherit
              h-inherit
              pointer-events-none
              :style="{
                maskImage: 'linear-gradient(to bottom, black 0%, black 60%, transparent 100%)',
                WebkitMaskImage:
                  'linear-gradient(to bottom, black 0%, black 60%, transparent 100%)',
                backdropFilter: frostedGlassEnabled ? 'blur(3px) saturate(180%)' : 'none',
                WebkitBackdropFilter: frostedGlassEnabled ? 'blur(3px) saturate(180%)' : 'none',
              }"
              z--1
              rounded-inherit
            />
            <div :style="{ textAlign: center ? 'center' : 'left' }" w-full>
              <slot name="title">
                <p class="dialog__title">
                  {{ title }}
                </p>
              </slot>
              <p class="dialog__description" text="$bew-text-2">
                <slot name="desc">
                  {{ desc }}
                </slot>
              </p>
            </div>

            <button
              type="button"
              :aria-label="$t('common.operation.close')"
              :title="$t('common.operation.close')"
              :disabled="loading && preventCloseWhenLoading"
              class="bew-modal-icon-button dialog__close"
              :class="{ 'bew-modal-icon-button--no-glass': !frostedGlassEnabled }"
              @click="handleClose"
            >
              <div class="bew-control-icon i-tabler-x" aria-hidden="true" />
            </button>
          </header>

          <main
            :style="{
              height: dialogContentHeight,
              maxHeight: dialogContentMaxHeight,
              flex: dialogHeight ? '1 1 auto' : undefined,
              minHeight: dialogHeight ? '0' : undefined,
              ...(contentFlush
                ? { padding: '0' }
                : { paddingBottom: !showFooter ? '1.5rem' : '0.5rem' }),
            }"
            :p="contentFlush ? undefined : 'x-8 y-2'"
            relative
            :overflow="contentFlush ? 'hidden' : 'x-hidden y-overlay'"
          >
            <!-- <div h-80px mt--8 /> -->
            <slot />
          </main>
          <footer
            v-if="showFooter"
            :style="{ justifyContent: centerFooter || center ? 'center' : 'flex-end' }"
            flex="~ gap-2"
            p="x-8 t-2 b-6"
          >
            <Button type="tertiary" @click="handleClose">
              <div>
                {{ $t('common.operation.cancel') }}
                <span
                  v-show="showShortcut"
                  text="xs $bew-text-2 lh-0"
                  p="x-1"
                  rounded="$bew-radius-sm"
                  bg="$bew-fill-1"
                  border="1 $bew-border-color"
                  mix-blend-color-dodge
                >
                  ESC
                </span>
              </div>
            </Button>
            <Button type="primary" @click="handleConfirm">
              <div>
                {{ $t('common.operation.confirm') }}
                <span
                  v-show="showShortcut"
                  text="xs $bew-text-2 lh-0"
                  p="x-1"
                  rounded="$bew-radius-sm"
                  bg="$bew-fill-1"
                  border="1 $bew-border-color"
                  mix-blend-color-dodge
                >
                  ENTER
                </span>
              </div>
            </Button>
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style lang="scss" scoped>
.dialog__panel {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  background-color: var(--bew-elevated-alt-solid);
  border: 1px solid var(--bew-border-color);
  box-shadow: var(--bew-shadow-4), var(--bew-shadow-edge-glow-2);
  backdrop-filter: none;
  transition:
    transform 0.4s,
    width 0.4s,
    height 0.4s;
}

.dialog__panel--borderless {
  border: 0;
  box-shadow: var(--bew-shadow-4);
}

.dialog--frosted {
  .dialog__panel {
    background-color: var(--bew-elevated-alt);
    backdrop-filter: var(--bew-filter-glass-2);
  }

  &.modal-enter-active,
  &.modal-leave-active {
    --dialog-transition-duration: var(--bew-duration-moderate, 300ms);
  }

  &.modal-enter-from,
  &.modal-leave-to,
  &.moments-dialog-enter-from,
  &.moments-dialog-leave-to {
    opacity: 1;

    > :not(.dialog__panel) {
      opacity: 0;
    }

    .dialog__panel {
      backdrop-filter: blur(0px) saturate(100%);
      background-color: transparent;
      border-color: transparent;
      box-shadow: none;
    }

    .dialog__panel > * {
      opacity: 0;
    }
  }

  &.modal-enter-active,
  &.modal-leave-active,
  &.moments-dialog-enter-active,
  &.moments-dialog-leave-active {
    > :not(.dialog__panel),
    .dialog__panel > * {
      transition: opacity var(--dialog-transition-duration) var(--bew-ease-standard, ease);
    }

    .dialog__panel {
      transition:
        transform 0.4s,
        width 0.4s,
        height 0.4s,
        backdrop-filter var(--dialog-transition-duration) var(--bew-ease-standard, ease),
        background-color var(--dialog-transition-duration) var(--bew-ease-standard, ease),
        border-color var(--dialog-transition-duration) var(--bew-ease-standard, ease),
        box-shadow var(--dialog-transition-duration) var(--bew-ease-standard, ease);
    }
  }
}

.dialog__title {
  margin: 0;
  font-size: var(--bew-font-size-title);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-title);
}

.dialog__description {
  margin: var(--bew-space-0-5) 0 0;
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-regular);
  line-height: var(--bew-line-height-control);
}

.dialog__close {
  margin-left: var(--bew-space-8);
}

.moments-dialog-enter-active,
.moments-dialog-leave-active {
  --dialog-transition-duration: 140ms;

  transition: opacity var(--dialog-transition-duration) var(--bew-ease-standard, ease);
}

// 动态和视频的 iframe 保持实底。仅遮罩和面板淡入，浮动按钮单独过渡玻璃，
// 根节点保留时长供 Vue 判定离场结束。
.dialog:not(.dialog--frosted) {
  &.moments-dialog-enter-active,
  &.moments-dialog-leave-active {
    .dialog__backdrop,
    .dialog__panel {
      transition: inherit;
    }
  }

  &.moments-dialog-enter-from,
  &.moments-dialog-leave-to {
    .dialog__backdrop,
    .dialog__panel {
      opacity: 0;
    }
  }
}

.moments-dialog-leave-active {
  pointer-events: none !important;
}

@media (prefers-reduced-motion: reduce) {
  .moments-dialog-enter-active,
  .moments-dialog-leave-active {
    --dialog-transition-duration: 0ms;

    transition: none;
  }

  .dialog--frosted {
    &.modal-enter-active,
    &.modal-leave-active,
    &.moments-dialog-enter-active,
    &.moments-dialog-leave-active {
      > :not(.dialog__panel),
      .dialog__panel,
      .dialog__panel > * {
        transition: none;
      }
    }
  }
}
</style>
