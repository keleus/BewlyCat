<script setup lang="ts">
import { useId } from 'vue'

import { useBewlyApp } from '~/composables/useAppProvider'
import type { DropdownPosition } from '~/utils/floatingMenu'
import { computeDropdownPosition } from '~/utils/floatingMenu'

const props = withDefaults(
  defineProps<{
    options: readonly OptionType[]
    modelValue: any
    disabled?: boolean
    /** 在 Dialog 内使用时，下拉菜单及其滚动遮罩需高于对话框层级 */
    inDialog?: boolean
    /** 触发器的无障碍名称，用于设置行等无可见关联标签的场景 */
    ariaLabel?: string
    /** 当前取值不匹配任何选项时展示的占位文案 */
    placeholder?: string
  }>(),
  {
    disabled: false,
    inDialog: false,
    ariaLabel: undefined,
    placeholder: '',
  },
)

const emit = defineEmits(['update:modelValue', 'change'])

interface OptionType {
  value: any
  label: string
}

const { mainAppRef } = useBewlyApp()

const DROPDOWN_MARGIN = 8
// UX 上限：菜单不应无限高，实际高度始终与可用空间取小
const DROPDOWN_MAX_HEIGHT = 300

const listboxId = `bew-select-listbox-${useId()}`

const selectedIndex = computed(
  () => props.options?.findIndex((item: OptionType) => item.value === props.modelValue) ?? -1,
)

// 显示文本始终由真实 modelValue 派生：语言切换、选项变化或父组件拒绝/回滚取值（如取消确认框）时自动同步
const label = computed(
  () =>
    (selectedIndex.value >= 0 ? props.options[selectedIndex.value]?.label : undefined) ??
    props.placeholder,
)
const showOptions = ref<boolean>(false)
const highlightedIndex = ref<number>(-1)
const dropdownPosition = ref<DropdownPosition>({
  top: 0,
  left: 0,
  width: 0,
  openUp: false,
  maxHeight: DROPDOWN_MAX_HEIGHT,
})
const containerRef = ref<HTMLElement | null>(null)
const triggerRef = ref<HTMLButtonElement | null>(null)
const dropdownRef = ref<HTMLElement | null>(null)

function getOptionId(index: number) {
  return `${listboxId}-option-${index}`
}

const activeDescendantId = computed(() =>
  showOptions.value && highlightedIndex.value >= 0 && highlightedIndex.value < props.options.length
    ? getOptionId(highlightedIndex.value)
    : undefined,
)

onMounted(() => {
  // 窗口大小变化时按真实高度重算位置
  window.addEventListener('resize', handleWindowResize)
})

onUnmounted(() => {
  window.removeEventListener('resize', handleWindowResize)
})

function handleWindowResize() {
  if (!showOptions.value) return
  calculatePosition(dropdownRef.value?.scrollHeight ?? DROPDOWN_MAX_HEIGHT)
}

/** 计算下拉菜单绝对位置，空间不足时自动向上弹出并限制最大高度 */
function calculatePosition(desiredHeight: number) {
  if (!containerRef.value) return

  dropdownPosition.value = computeDropdownPosition(containerRef.value.getBoundingClientRect(), {
    desiredHeight,
    maxHeight: DROPDOWN_MAX_HEIGHT,
    margin: DROPDOWN_MARGIN,
  })
}

function scrollOptionIntoView(index: number) {
  if (index < 0 || !dropdownRef.value) return
  const optionEl = dropdownRef.value.children[index] as HTMLElement | undefined
  optionEl?.scrollIntoView({ block: 'nearest' })
}

function openOptions(initialIndex?: number) {
  if (props.disabled) return

  const optionCount = props.options.length
  if (optionCount === 0) {
    highlightedIndex.value = -1
  } else if (initialIndex !== undefined) {
    highlightedIndex.value = Math.min(Math.max(initialIndex, 0), optionCount - 1)
  } else {
    highlightedIndex.value = selectedIndex.value >= 0 ? selectedIndex.value : 0
  }

  // 先写好坐标再挂载，避免 enter 动画把 top/left 从 0 过渡到真实位置（左上角飞入）
  calculatePosition(DROPDOWN_MAX_HEIGHT)
  showOptions.value = true
}

function toggleOptions() {
  if (props.disabled) return

  if (showOptions.value) closeOptions()
  else openOptions()
}

// 打开后再用真实内容高度校正方向与 maxHeight（此时坐标已接近正确，不再从 0,0 起步）
watch(
  showOptions,
  async (visible) => {
    if (!visible) return

    await nextTick()
    if (dropdownRef.value) {
      calculatePosition(dropdownRef.value.scrollHeight)
      scrollOptionIntoView(highlightedIndex.value)
    }
  },
  { flush: 'post' },
)

watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) closeOptions()
  },
)

watch(
  () => props.options.length,
  (length) => {
    if (length === 0) highlightedIndex.value = -1
    else if (highlightedIndex.value >= length) highlightedIndex.value = length - 1
  },
)

function onClickOption(val: OptionType) {
  if (props.disabled) return

  emit('update:modelValue', val.value)
  emit('change', val.value)
  showOptions.value = false
}

function closeOptions() {
  showOptions.value = false
}

watchEffect((onCleanup) => {
  if (!showOptions.value) return
  const handleWindowEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    closeOptions()
    triggerRef.value?.focus({ preventScroll: true })
  }
  window.addEventListener('keydown', handleWindowEscape, { capture: true })
  onCleanup(() => {
    window.removeEventListener('keydown', handleWindowEscape, { capture: true })
  })
})

function handleTriggerKeydown(event: KeyboardEvent) {
  if (props.disabled) return

  const optionCount = props.options.length

  if (!showOptions.value) {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      openOptions(selectedIndex.value >= 0 ? selectedIndex.value : 0)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      openOptions(selectedIndex.value >= 0 ? selectedIndex.value : optionCount - 1)
    }
    return
  }

  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault()
      if (optionCount > 0) {
        highlightedIndex.value =
          highlightedIndex.value < 0 ? 0 : Math.min(optionCount - 1, highlightedIndex.value + 1)
        scrollOptionIntoView(highlightedIndex.value)
      }
      break
    case 'ArrowUp':
      event.preventDefault()
      if (optionCount > 0) {
        highlightedIndex.value =
          highlightedIndex.value < 0 ? optionCount - 1 : Math.max(0, highlightedIndex.value - 1)
        scrollOptionIntoView(highlightedIndex.value)
      }
      break
    case 'Home':
      event.preventDefault()
      if (optionCount > 0) {
        highlightedIndex.value = 0
        scrollOptionIntoView(0)
      }
      break
    case 'End':
      event.preventDefault()
      if (optionCount > 0) {
        highlightedIndex.value = optionCount - 1
        scrollOptionIntoView(optionCount - 1)
      }
      break
    case 'Enter':
    case ' ': {
      event.preventDefault()
      const option = props.options[highlightedIndex.value]
      if (option) onClickOption(option)
      else closeOptions()
      break
    }
    case 'Escape':
      event.preventDefault()
      event.stopPropagation()
      closeOptions()
      break
    case 'Tab':
      closeOptions()
      break
  }
}
</script>

<template>
  <div ref="containerRef" pos="relative" data-layout-edit-control>
    <button
      ref="triggerRef"
      type="button"
      role="combobox"
      class="select-trigger"
      :class="{ 'is-disabled': props.disabled }"
      :disabled="props.disabled"
      aria-haspopup="listbox"
      :aria-expanded="showOptions"
      :aria-controls="showOptions ? listboxId : undefined"
      :aria-activedescendant="activeDescendantId"
      :aria-label="ariaLabel"
      p="x-4 y-2"
      bg="$bew-fill-1"
      rounded="$bew-interactive-radius"
      text="center $bew-text-1"
      cursor="pointer"
      flex="~"
      justify="between"
      items="center"
      w="full"
      :ring="showOptions ? '2px $bew-theme-color' : ''"
      duration-300
      @click="toggleOptions"
      @keydown="handleTriggerKeydown"
    >
      <span truncate overflow="hidden" m="r-2" class="min-h-[1.5em]" v-text="label" />

      <span class="bew-control-icon select-arrow i-tabler-chevron-down" aria-hidden="true" />
    </button>

    <Teleport :to="mainAppRef">
      <!-- 遮罩和菜单都要高于设置窗口。同层时先挂载遮罩，让后面的菜单接收选项点击。 -->
      <div
        v-if="showOptions"
        class="select-backdrop"
        data-layout-edit-control
        aria-hidden="true"
        :style="{ zIndex: inDialog ? 'calc(var(--bew-z-dialog) + 1)' : undefined }"
        @click.stop="closeOptions"
        @wheel="closeOptions"
      />

      <Transition :name="dropdownPosition.openUp ? 'dropdown-up' : 'dropdown'">
        <div
          v-if="showOptions"
          :id="listboxId"
          ref="dropdownRef"
          role="listbox"
          :aria-label="ariaLabel"
          class="bew-popover-surface bew-menu bew-menu__list select-dropdown"
          data-layout-edit-control
          :style="{
            top: `${dropdownPosition.top}px`,
            left: `${dropdownPosition.left}px`,
            width: `${dropdownPosition.width}px`,
            maxHeight: `${dropdownPosition.maxHeight}px`,
            // 向上弹出时锚点移到触发器顶部，用 transform 上移自身高度，无需先测量实际高度
            transform: dropdownPosition.openUp
              ? `translateY(calc(-100% - ${DROPDOWN_MARGIN}px))`
              : undefined,
            marginTop: dropdownPosition.openUp ? undefined : `${DROPDOWN_MARGIN}px`,
            zIndex: inDialog ? 'calc(var(--bew-z-dialog) + 2)' : undefined,
          }"
          pos="fixed"
          w="full"
          overflow-y-overlay
          will-change-transform
        >
          <div
            v-for="(option, index) in options"
            :id="getOptionId(index)"
            :key="option.value"
            role="option"
            :aria-selected="option.value === modelValue"
            class="bew-menu__item"
            :class="{ 'is-highlighted': index === highlightedIndex }"
            @mouseenter="highlightedIndex = index"
            @mousedown.prevent
            @click="onClickOption(option)"
          >
            <span class="bew-menu__label" v-text="option.label" />
            <span
              v-if="option.value === modelValue"
              class="bew-control-icon i-tabler-check"
              aria-hidden="true"
            />
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style lang="scss" scoped>
.select-trigger {
  border: 0;
  font: inherit;
  font-weight: var(--bew-font-weight-regular);
  transition:
    background-color var(--bew-duration-normal) var(--bew-ease-standard),
    box-shadow var(--bew-duration-normal) var(--bew-ease-standard);
}

.select-trigger:hover {
  background-color: var(--bew-fill-2);
}

.select-trigger:focus-visible {
  outline: 2px solid var(--bew-theme-color);
  outline-offset: var(--bew-space-0-5);
}

.select-trigger.is-disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.select-trigger.is-disabled:hover {
  background-color: var(--bew-fill-1);
}

.select-backdrop,
.select-dropdown {
  z-index: var(--bew-z-settings-popover);
}

.select-backdrop {
  position: fixed;
  inset: 0;
}

.select-dropdown {
  overscroll-behavior: contain;
}

.select-arrow {
  color: var(--bew-text-2);
  transition: transform var(--bew-duration-fast) var(--bew-ease-standard);
}

.select-trigger[aria-expanded='true'] .select-arrow {
  color: var(--bew-theme-color);
  transform: rotate(180deg);
}

// 向上弹出时的过渡：方向与全局 .dropdown（向下开）相反
// 使用独立的 translate 属性而非 transform，避免覆盖定位用的 inline transform
// 不要 transition: all，否则二次校正坐标时会带动 top/left 飞入
.dropdown-up-enter-active,
.dropdown-up-leave-active {
  transition:
    opacity 300ms ease,
    translate 300ms ease,
    filter 300ms ease;
}

.dropdown-up-enter-from,
.dropdown-up-leave-to {
  opacity: 0;
  translate: 0 12px;
  filter: blur(4px);
}
</style>
