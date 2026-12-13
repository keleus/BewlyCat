<script setup lang="ts">
import type { ComponentPublicInstance, CSSProperties } from 'vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { useBewlyApp } from '~/composables/useAppProvider'

export interface ContextMenuOption {
  value: string | number
  label: string
  icon: string
  danger?: boolean
  checked?: boolean
  type?: 'radio'
  /** 在该项前插入分割线（首项忽略） */
  divider?: boolean
  /** 在该项前显示不可聚焦的分组标题 */
  group?: string
  /** 选中该项关闭菜单时是否还原焦点，传 false 避免抢走新弹窗的焦点 */
  restoreFocus?: boolean
}

const props = defineProps<{
  options: ContextMenuOption[]
  menuStyles: CSSProperties
  cursorPosition?: { x: number; y: number }
  restoreFocus?: boolean
}>()

const emit = defineEmits<{
  (event: 'select', value: string | number): void
  (event: 'close'): void
}>()

const { mainAppRef } = useBewlyApp()
const activeIndex = ref(0)
const menuRef = ref<HTMLElement>()
const cursorStyles = ref<CSSProperties>()
const containerStyles = computed(() =>
  props.cursorPosition ? cursorStyles.value : props.menuStyles,
)

function positionAtCursor() {
  if (!props.cursorPosition || !menuRef.value) return

  const inset = 8
  const { width, height } = menuRef.value.getBoundingClientRect()
  cursorStyles.value = {
    position: 'fixed',
    margin: 0,
    left: `${Math.max(inset, Math.min(props.cursorPosition.x, window.innerWidth - width - inset))}px`,
    top: `${Math.max(inset, Math.min(props.cursorPosition.y, window.innerHeight - height - inset))}px`,
    maxWidth: `calc(100vw - ${inset * 2}px)`,
    maxHeight: `calc(100vh - ${inset * 2}px)`,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
  }
}
const itemRefs = ref<Array<HTMLButtonElement | undefined>>([])

let triggerElement: HTMLElement | null = null
let shouldRestoreFocus = true

function getRootActiveElement() {
  const root = mainAppRef.value?.getRootNode()
  return root instanceof ShadowRoot
    ? (root.activeElement ?? document.activeElement)
    : document.activeElement
}

function setItemRef(element: Element | ComponentPublicInstance | null, index: number) {
  itemRefs.value[index] = element instanceof HTMLButtonElement ? element : undefined
}

function focusItem(index: number) {
  const itemCount = props.options.length
  if (!itemCount) return

  activeIndex.value = (index + itemCount) % itemCount
  nextTick(() => {
    const item = itemRefs.value[activeIndex.value]
    item?.focus({ preventScroll: true })
    if (!props.cursorPosition || !item || !menuRef.value) return

    const menuRect = menuRef.value.getBoundingClientRect()
    const itemRect = item.getBoundingClientRect()
    if (itemRect.top < menuRect.top) menuRef.value.scrollTop -= menuRect.top - itemRect.top
    else if (itemRect.bottom > menuRect.bottom)
      menuRef.value.scrollTop += itemRect.bottom - menuRect.bottom
  })
}

function dismissFromPointer() {
  shouldRestoreFocus = false
  emit('close')
}

function selectOption(option: ContextMenuOption) {
  if (option.restoreFocus === false) shouldRestoreFocus = false
  emit('select', option.value)
  if (option.checked === undefined) emit('close')
}

function handleKeydown(event: KeyboardEvent) {
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault()
      event.stopPropagation()
      focusItem(activeIndex.value + 1)
      break
    case 'ArrowUp':
      event.preventDefault()
      event.stopPropagation()
      focusItem(activeIndex.value - 1)
      break
    case 'Home':
      event.preventDefault()
      event.stopPropagation()
      focusItem(0)
      break
    case 'End':
      event.preventDefault()
      event.stopPropagation()
      focusItem(props.options.length - 1)
      break
    case 'Enter':
    case ' ':
      event.preventDefault()
      event.stopPropagation()
      if (props.options[activeIndex.value]) selectOption(props.options[activeIndex.value])
      break
    case 'Escape':
      event.preventDefault()
      event.stopPropagation()
      emit('close')
      break
    case 'Tab':
      // Let the browser continue its normal tab order after closing the menu.
      shouldRestoreFocus = false
      emit('close')
      break
  }
}

watch(
  () => [props.options.length, props.cursorPosition?.x, props.cursorPosition?.y] as const,
  ([length]) => {
    itemRefs.value.length = length
    if (length > 0 && activeIndex.value >= length) activeIndex.value = length - 1
    if (props.cursorPosition) void nextTick(positionAtCursor)
  },
)

onMounted(() => {
  positionAtCursor()
  if (props.cursorPosition) window.addEventListener('resize', positionAtCursor)
  const activeElement = getRootActiveElement()
  triggerElement = activeElement instanceof HTMLElement ? activeElement : null
  focusItem(0)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', positionAtCursor)
  if (props.restoreFocus !== false && shouldRestoreFocus && triggerElement?.isConnected)
    triggerElement.focus({ preventScroll: true })
})
</script>

<template>
  <Teleport :to="mainAppRef">
    <div
      ref="menuRef"
      class="bew-popover-surface bew-menu"
      :class="{ 'context-menu-container--cursor': cursorPosition }"
      :style="containerStyles"
      style="z-index: 9999"
      min-w-140px
      m="t-1 l-[calc(-140px+0.5rem)]"
      @contextmenu.prevent.stop
    >
      <ul class="bew-menu__list" role="menu" aria-orientation="vertical" @keydown="handleKeydown">
        <template v-for="(option, index) in options" :key="option.value">
          <li v-if="option.divider && index > 0" class="bew-menu__divider" role="separator" />
          <li v-if="option.group" class="bew-menu__group" role="presentation">
            {{ option.group }}
          </li>
          <li role="none">
            <button
              :ref="(element) => setItemRef(element, index)"
              type="button"
              :role="
                option.type === 'radio'
                  ? 'menuitemradio'
                  : option.checked === undefined
                    ? 'menuitem'
                    : 'menuitemcheckbox'
              "
              :aria-checked="option.checked"
              class="bew-menu__item"
              :class="{ 'is-danger': option.danger, 'is-highlighted': activeIndex === index }"
              :tabindex="activeIndex === index ? 0 : -1"
              @mouseenter="activeIndex = index"
              @focus="activeIndex = index"
              @click="selectOption(option)"
            >
              <i class="bew-control-icon bew-menu__icon" :class="option.icon" aria-hidden="true" />
              <span class="bew-menu__label">{{ option.label }}</span>
              <i
                v-if="option.checked !== undefined"
                class="bew-control-icon"
                :class="{ 'i-tabler-check': option.checked }"
                aria-hidden="true"
              />
            </button>
          </li>
        </template>
      </ul>
    </div>

    <!-- 点击遮罩关闭菜单 -->
    <div
      pos="fixed top-0 left-0"
      w-full
      h-full
      style="z-index: 9998"
      @click="dismissFromPointer"
      @contextmenu.prevent.stop="dismissFromPointer"
    />
  </Teleport>
</template>

<style lang="scss" scoped>
.context-menu-container--cursor {
  position: fixed;
  box-sizing: border-box;
  margin: 0;
  width: max-content;
  min-width: min(220px, calc(100vw - 16px));
  max-width: calc(100vw - 16px);
  max-height: calc(100vh - 16px);
  overflow-y: auto;
  overscroll-behavior: contain;
}
</style>
