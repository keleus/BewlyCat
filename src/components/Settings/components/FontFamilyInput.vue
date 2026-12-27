<script setup lang="ts">
import { useInfiniteScroll, usePreferredReducedMotion } from '@vueuse/core'
import { onBeforeUnmount, onDeactivated } from 'vue'
import type { CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'
import Draggable from 'vuedraggable'

import Button from '~/components/Button.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { settings } from '~/logic'
import { computeDropdownPosition } from '~/utils/floatingMenu'
import { dedupeFamilies, parseFontFamilyList, toCssFontFamilyList } from '~/utils/fontFamily'
import { openSettingsPage } from '~/utils/settingsPage'

interface FontDataLike {
  family: string
  fullName?: string
  postscriptName?: string
}

interface FontOption {
  family: string
  /** 归一化后的检索文本（包含 family / fullName / postscriptName） */
  keywords: string
}

type LocalFontsWindow = Window & {
  queryLocalFonts?: () => Promise<FontDataLike[]>
}

type FontLoadStatus = 'idle' | 'loading' | 'ready' | 'denied' | 'error'

const PAGE_SIZE = 60
const PREVIEW_DELAY = 120
const DROPDOWN_WIDTH = 360
const DROPDOWN_MAX_HEIGHT = 380
const DROPDOWN_GAP = 6
const DRAG_FALLBACK_TOLERANCE = 4
const CUSTOM_FONTS_VAR = '--bew-custom-fonts'

// 模块级缓存：本次页面会话内已读取过的字体不重复请求
let cachedFonts: FontOption[] | null = null
let pendingRequest: Promise<FontOption[]> | null = null

const modelValue = defineModel<string>({ default: '' })

const { t } = useI18n()
const { mainAppRef } = useBewlyApp()
const reducedMotion = usePreferredReducedMotion()
const listboxId = `font-family-${useId()}`
const fieldRef = ref<HTMLDivElement>()
const inputRef = ref<HTMLInputElement>()
const popoverRef = ref<HTMLElement>()
const optionsListRef = ref<HTMLElement>()
const searchInputRef = ref<HTMLInputElement>()
// 仅在扩展独立设置页读取本机字体，避免把权限授予 B 站宿主域及第三方脚本
const supportsLocalFonts =
  typeof window !== 'undefined' &&
  location.protocol === 'chrome-extension:' &&
  typeof (window as LocalFontsWindow).queryLocalFonts === 'function'
const isContentScriptOverlay =
  typeof window !== 'undefined' &&
  location.protocol !== 'chrome-extension:' &&
  location.protocol !== 'moz-extension:'
const status = ref<FontLoadStatus>(supportsLocalFonts && cachedFonts ? 'ready' : 'idle')
const fonts = ref<FontOption[]>(supportsLocalFonts && cachedFonts ? cachedFonts : [])
const searchQuery = ref('')
const visibleCount = ref(PAGE_SIZE)
const dropdownOpen = ref(false)
const dropdownPosition = ref<CSSProperties>({})
const dropdownWidth = ref(DROPDOWN_WIDTH)
let openUp = false
let previewing = false
let previewTimer: ReturnType<typeof setTimeout> | null = null
const open = computed({
  get: () => dropdownOpen.value,
  set: (value: boolean) => {
    if (value) showDropdown()
    else closeDropdown(false)
  },
})
const activeIndex = ref(-1)
// 标签区采用 roving tabindex：整个区域只占一个 Tab 停靠点，内部用方向键切换活动标签
const activeChipIndex = ref(0)

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

const selectedFamilies = computed(() => parseFontFamilyList(modelValue.value))
const selectedFamilySet = computed(
  () => new Set(selectedFamilies.value.map((family) => family.toLowerCase())),
)

const filteredFonts = computed(() => {
  const tokens = normalizeSearch(searchQuery.value).split(' ').filter(Boolean)
  return tokens.length
    ? fonts.value.filter((font) => tokens.every((token) => font.keywords.includes(token)))
    : fonts.value
})

const visibleFonts = computed(() => filteredFonts.value.slice(0, visibleCount.value))
const hasMoreMatches = computed(() => visibleCount.value < filteredFonts.value.length)

watch(filteredFonts, () => {
  visibleCount.value = Math.min(PAGE_SIZE, filteredFonts.value.length)
})

useInfiniteScroll(
  optionsListRef,
  () => {
    visibleCount.value = Math.min(visibleCount.value + PAGE_SIZE, filteredFonts.value.length)
  },
  { distance: 40, interval: 100, canLoadMore: () => hasMoreMatches.value },
)

watch(open, (isOpen) => {
  if (!isOpen) {
    cancelPreview()
    visibleCount.value = PAGE_SIZE
  }
})

watch(
  () => settings.value.customizeFont,
  (mode) => {
    if (mode !== 'custom') cancelPreview()
  },
)

const statusMessage = computed(() => {
  switch (status.value) {
    case 'loading':
      return t('settings.customize_font_loading')
    case 'denied':
      return t('settings.customize_font_denied')
    case 'error':
      return t('settings.customize_font_error')
    default:
      return ''
  }
})

const popoverStyle = computed(() => {
  const base: CSSProperties = { ...dropdownPosition.value }
  const rect = fieldRef.value?.getBoundingClientRect()
  const width = dropdownWidth.value
  if (rect) {
    base.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`
  }
  return {
    ...base,
    width: `${width}px`,
    maxWidth: 'calc(100vw - 16px)',
    top: openUp ? 'auto' : `${(rect?.bottom ?? 0) + DROPDOWN_GAP}px`,
    bottom: openUp ? `${window.innerHeight - (rect?.top ?? 0) + DROPDOWN_GAP}px` : 'auto',
    // 与 SettingsOverlay 一致：不位移的 transform 修正毛玻璃弹层内 SortableJS 预览坐标
    transform: 'translate(0)',
  }
})

const selectedItems = computed({
  get: () => selectedFamilies.value.map((family) => ({ key: family.toLowerCase(), family })),
  set: (items) => writeSelectedFamilies(items.map((item) => item.family)),
})
// vuedraggable 不透传 tabindex / aria / 事件监听，需通过 componentData 落到根节点
const chipsComponentData = computed(() => ({
  tabindex: '0',
  role: 'group',
  'aria-label': t('settings.customize_font_selected_keys'),
  onKeydown: handleChipsKeydown,
}))

function normalizeSearch(value: string) {
  return value
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ')
    .trim()
}

function writeSelectedFamilies(families: string[]) {
  modelValue.value = toCssFontFamilyList(dedupeFamilies(families))
}

function isFamilySelected(family: string) {
  return selectedFamilySet.value.has(family.toLowerCase())
}

function toggleFamily(family: string) {
  const target = family.toLowerCase()
  const current = dedupeFamilies(selectedFamilies.value)
  const index = current.findIndex((item) => item.toLowerCase() === target)
  if (index >= 0) {
    writeSelectedFamilies(current.filter((item) => item.toLowerCase() !== target))
    return
  }
  writeSelectedFamilies([family, ...current])
}

function selectFromOption(family: string) {
  cancelPendingPreview()
  previewing = false
  toggleFamily(family)
  applyCommittedFontsToRoot()
}

function removeSelectedFamily(family: string) {
  const target = family.toLowerCase()
  const current = selectedFamilies.value
  const index = current.findIndex((item) => item.toLowerCase() === target)
  writeSelectedFamilies(current.filter((item) => item.toLowerCase() !== target))
  if (index < activeChipIndex.value) activeChipIndex.value -= 1
  if (activeChipIndex.value >= selectedFamilies.value.length) {
    activeChipIndex.value = Math.max(selectedFamilies.value.length - 1, 0)
  }
}

function clearSelectedFamilies() {
  cancelPreview()
  modelValue.value = ''
  applyCommittedFontsToRoot()
}

function moveSelected(index: number, offset: number) {
  const targetIndex = index + offset
  if (targetIndex < 0 || targetIndex >= selectedFamilies.value.length) return
  const families = [...selectedFamilies.value]
  const [moved] = families.splice(index, 1)
  families.splice(targetIndex, 0, moved)
  writeSelectedFamilies(families)
  activeChipIndex.value = targetIndex
}

function handleChipsKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  const count = selectedFamilies.value.length
  if (!count) return
  const isLeft = event.key === 'ArrowLeft'
  const isRight = event.key === 'ArrowRight'
  if (isLeft || isRight) {
    event.preventDefault()
    event.stopPropagation()
    if (event.ctrlKey || event.metaKey) {
      moveSelected(activeChipIndex.value, isLeft ? -1 : 1)
    } else {
      activeChipIndex.value = (activeChipIndex.value + (isLeft ? -1 : 1) + count) % count
    }
    scrollActiveChipIntoView()
    return
  }
  if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault()
    event.stopPropagation()
    activeChipIndex.value = event.key === 'Home' ? 0 : count - 1
    scrollActiveChipIntoView()
    return
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    event.stopPropagation()
    removeSelectedFamily(selectedFamilies.value[activeChipIndex.value])
    if (!selectedFamilies.value.length) searchInputRef.value?.focus({ preventScroll: true })
  }
}

function scrollActiveChipIntoView() {
  const list = popoverRef.value?.querySelector<HTMLElement>('.font-family-picker__chips')
  if (!list) return
  const chip = list.querySelectorAll<HTMLElement>('[data-font-chip]')[activeChipIndex.value]
  if (!chip) return
  const listRect = list.getBoundingClientRect()
  const chipRect = chip.getBoundingClientRect()
  if (chipRect.top < listRect.top) {
    list.scrollTop -= listRect.top - chipRect.top
  } else if (chipRect.bottom > listRect.bottom) {
    list.scrollTop += chipRect.bottom - listRect.bottom
  }
}

function closeDropdown(focusMain = true) {
  cancelPreview()
  dropdownOpen.value = false
  activeIndex.value = -1
  if (focusMain) inputRef.value?.focus({ preventScroll: true })
}

function onPopoverMouseDown(event: MouseEvent) {
  // 与 Select.vue 一致：鼠标点击内部按钮不抢占搜索框焦点，避免聚焦滚动触发外部 scroll 监听提前关弹层
  // 拖拽手柄是 span 而非 button，不受影响
  const target = event.target as HTMLElement | null
  if (target?.closest('button')) event.preventDefault()
}

function getActiveElement(): Element | null {
  const rootNode = popoverRef.value?.getRootNode()
  if (rootNode && 'activeElement' in rootNode) {
    return (rootNode as Document | ShadowRoot).activeElement
  }
  return document.activeElement
}

function getFocusableElements(): HTMLElement[] {
  if (!popoverRef.value) return []
  const candidates = Array.from(
    popoverRef.value.querySelectorAll<HTMLElement>(
      'input:not(:disabled), button:not(:disabled), [tabindex="0"]',
    ),
  )
  return candidates.filter(
    (el) => (el.tabIndex >= 0 && el.getClientRects().length > 0) || el === getActiveElement(),
  )
}

function handlePopoverTab(event: KeyboardEvent) {
  if (event.key !== 'Tab') return
  if (event.isComposing || event.keyCode === 229) return
  const focusables = getFocusableElements()
  if (!focusables.length) {
    event.preventDefault()
    return
  }
  const current = getActiveElement() as HTMLElement | null
  const currentIndex = current ? focusables.indexOf(current) : -1
  let nextIndex = currentIndex + (event.shiftKey ? -1 : 1)
  // 当前焦点在 tabindex=-1 的选项按钮上时：正向 Tab 直接跳到已选标签区或底部按钮，不回到第 1 个选项
  if (currentIndex < 0 && current && optionsListRef.value?.contains(current)) {
    nextIndex = event.shiftKey
      ? 0
      : focusables.findIndex(
          (el) => !optionsListRef.value?.contains(el) && el !== searchInputRef.value,
        )
    if (nextIndex < 0) nextIndex = focusables.length - 1
  }

  // 焦点越过弹层首尾时收起下拉：向后移到触发输入框的下一个可聚焦元素，向前移回输入框
  if (nextIndex < 0 || nextIndex >= focusables.length) {
    event.preventDefault()
    const isForward = nextIndex >= focusables.length
    closeDropdown(false)
    void nextTick(() => {
      const target = inputRef.value
      if (!target) return
      if (isForward) {
        const nextTarget = findNextFocusableOutsidePicker(target)
        ;(nextTarget ?? target).focus({ preventScroll: true })
      } else {
        target.focus({ preventScroll: true })
      }
    })
    return
  }

  event.preventDefault()
  focusables[nextIndex]?.focus({ preventScroll: true })
}

function findNextFocusableOutsidePicker(from: HTMLElement): HTMLElement | null {
  const rootNode = from.getRootNode() as Document | ShadowRoot
  if (!rootNode.querySelectorAll) return null
  const all = Array.from(
    rootNode.querySelectorAll<HTMLElement>(
      'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
    ),
  )
  const index = all.indexOf(from)
  for (let i = index + 1; i < all.length; i++) {
    if (all[i].offsetParent !== null) return all[i]
  }
  return null
}

function scrollActiveOptionIntoView() {
  const list = optionsListRef.value
  if (!list || activeIndex.value < 0) return
  const option = list.querySelectorAll<HTMLElement>('[data-font-option]')[activeIndex.value]
  if (!option) return
  // 只滚动选项容器自身，不用 scrollIntoView 以免连带滚动外层页面触发外部滚动监听
  const listRect = list.getBoundingClientRect()
  const optionRect = option.getBoundingClientRect()
  if (optionRect.top < listRect.top) {
    list.scrollTop -= listRect.top - optionRect.top
  } else if (optionRect.bottom > listRect.bottom) {
    list.scrollTop += optionRect.bottom - listRect.bottom
  }
}

function cancelPreview() {
  cancelPendingPreview()
  if (!previewing) return
  previewing = false
  applyCommittedFontsToRoot()
}

function applyCommittedFontsToRoot() {
  const root = document.documentElement
  root.classList.toggle('modify-fonts', settings.value.customizeFont !== 'default')
  if (settings.value.customizeFont === 'custom' && modelValue.value) {
    root.style.setProperty(CUSTOM_FONTS_VAR, modelValue.value)
  } else {
    root.style.removeProperty(CUSTOM_FONTS_VAR)
  }
}

function showDropdown() {
  calculatePosition()
  dropdownOpen.value = true
}

function calculatePosition() {
  const rect = fieldRef.value?.getBoundingClientRect()
  if (!rect) return
  const position = computeDropdownPosition(rect, {
    desiredHeight: DROPDOWN_MAX_HEIGHT,
    maxHeight: DROPDOWN_MAX_HEIGHT,
    margin: DROPDOWN_GAP,
  })
  openUp = position.openUp
  // 宽输入框适度加宽下拉面板（不超过 480px），左边界对齐触发输入框
  dropdownWidth.value = Math.min(Math.max(DROPDOWN_WIDTH, rect.width), 480)
  dropdownPosition.value = { maxHeight: `${position.maxHeight}px` }
}

function moveActive(step: 1 | -1, count: number) {
  if (!open.value) {
    openDropdown()
    return
  }
  if (!count) return
  activeIndex.value = (activeIndex.value + step + count) % count
  if (activeIndex.value >= visibleCount.value) {
    visibleCount.value = Math.min(
      Math.ceil((activeIndex.value + 1) / PAGE_SIZE) * PAGE_SIZE,
      filteredFonts.value.length,
    )
  }
  nextTick(scrollActiveOptionIntoView)
}

function cancelPendingPreview() {
  if (previewTimer) {
    clearTimeout(previewTimer)
    previewTimer = null
  }
}

function startPreview(family: string) {
  if (!open.value) return
  const root = document.documentElement
  previewing = true
  root.classList.add('modify-fonts')
  // 预览时保留已选后备栈与通用后备字体，避免纯英文/符号字体导致界面失读
  const fallback = selectedFamilies.value.filter(
    (item) => item.toLowerCase() !== family.toLowerCase(),
  )
  root.style.setProperty(CUSTOM_FONTS_VAR, toCssFontFamilyList([family, ...fallback, 'sans-serif']))
}

function onOptionsMouseleave() {
  cancelPreview()
}

function openStandaloneSettingsForFont() {
  closeDropdown(false)
  openSettingsPage({
    menu: 'Appearance',
    secondaryPage: 'wallpaper',
    targetTitleKey: 'settings.customize_font',
  })
}

function onOptionMouseenter(family: string, index: number) {
  activeIndex.value = index
  cancelPendingPreview()
  previewTimer = setTimeout(() => {
    previewTimer = null
    startPreview(family)
  }, PREVIEW_DELAY)
}

function requestFonts(): Promise<FontOption[]> {
  if (cachedFonts) return Promise.resolve(cachedFonts)
  if (pendingRequest) return pendingRequest
  const queryLocalFonts = (window as LocalFontsWindow).queryLocalFonts
  if (!queryLocalFonts) return Promise.reject(new Error('queryLocalFonts is unavailable'))

  // 注意：queryLocalFonts 必须在用户手势回调里同步调用，不能先 await 其他任务
  pendingRequest = queryLocalFonts
    .call(window)
    .then((items) => {
      const map = new Map<string, { family: string; names: Set<string> }>()
      for (const item of items) {
        const family = item.family?.trim()
        if (!family) continue
        const key = family.toLowerCase()
        let entry = map.get(key)
        if (!entry) {
          entry = { family, names: new Set([family]) }
          map.set(key, entry)
        }
        if (item.fullName) entry.names.add(item.fullName)
        if (item.postscriptName) entry.names.add(item.postscriptName)
      }
      cachedFonts = Array.from(map.values())
        .map((entry) => ({
          family: entry.family,
          keywords: normalizeSearch(Array.from(entry.names).join(' ')),
        }))
        .sort((a, b) => collator.compare(a.family, b.family))
      return cachedFonts
    })
    .finally(() => {
      pendingRequest = null
    })
  return pendingRequest
}

function loadFonts() {
  if (!supportsLocalFonts || status.value === 'loading' || status.value === 'ready') return
  status.value = 'loading'
  requestFonts()
    .then((result) => {
      fonts.value = result
      status.value = 'ready'
      resetActiveIndex()
    })
    .catch((error: unknown) => {
      status.value =
        error instanceof DOMException && error.name === 'NotAllowedError' ? 'denied' : 'error'
    })
}

function resetActiveIndex() {
  activeIndex.value = open.value && visibleFonts.value.length ? 0 : -1
  nextTick(scrollActiveOptionIntoView)
}

watch(searchQuery, resetActiveIndex)

function openDropdown() {
  if (!supportsLocalFonts) return
  showDropdown()
  resetActiveIndex()
  loadFonts()
  nextTick(() => searchInputRef.value?.focus({ preventScroll: true }))
}

function onFieldKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'ArrowDown' || (event.key === 'Enter' && !open.value)) {
    if (!supportsLocalFonts) return
    event.preventDefault()
    openDropdown()
  }
}

function onSearchKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  const target = visibleFonts.value[activeIndex.value]
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault()
      moveActive(1, visibleFonts.value.length)
      break
    case 'ArrowUp':
      event.preventDefault()
      moveActive(-1, visibleFonts.value.length)
      break
    case 'Enter': {
      event.preventDefault()
      event.stopPropagation()
      if (target) selectFromOption(target.family)
      break
    }
  }
}

watch(visibleFonts, (fonts) => {
  if (activeIndex.value >= fonts.length) activeIndex.value = fonts.length ? 0 : -1
})

watchEffect((onCleanup) => {
  if (!open.value) return
  const handleWindowEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    event.stopPropagation()
    closeDropdown()
  }
  const handleScrollCapture = (event: Event) => {
    cancelPendingPreview()
    const path = event.composedPath()
    if (popoverRef.value && path.includes(popoverRef.value)) {
      cancelPreview()
      return
    }
    closeDropdown(false)
  }
  const handleResize = () => {
    closeDropdown(false)
  }
  window.addEventListener('keydown', handleWindowEscape, { capture: true })
  window.addEventListener('scroll', handleScrollCapture, { capture: true, passive: true })
  window.addEventListener('resize', handleResize, { passive: true })
  onCleanup(() => {
    window.removeEventListener('keydown', handleWindowEscape, { capture: true })
    window.removeEventListener('scroll', handleScrollCapture, { capture: true })
    window.removeEventListener('resize', handleResize)
  })
})

function disposeDropdownState() {
  cancelPreview()
  dropdownOpen.value = false
  activeIndex.value = -1
}

onDeactivated(disposeDropdownState)
onBeforeUnmount(cancelPreview)
</script>

<template>
  <div class="font-family-input">
    <div
      ref="fieldRef"
      class="font-family-input__field"
      rounded="$bew-interactive-radius"
      bg="$bew-fill-1"
      focus-within:ring="2px $bew-theme-color"
      flex="~ items-center"
      @keydown.stop="onFieldKeydown"
    >
      <input
        ref="inputRef"
        v-model="modelValue"
        type="text"
        autocomplete="off"
        :aria-label="t('settings.customize_font')"
        :placeholder="
          supportsLocalFonts
            ? t('settings.customize_font_placeholder')
            : t('settings.customize_font_manual_placeholder')
        "
        h="var(--bew-control-height)"
        flex-1
        min-w-0
        outline-none
        bg-transparent
      />
      <button
        v-if="supportsLocalFonts"
        type="button"
        class="font-family-input__toggle"
        :aria-label="t('settings.customize_font_select')"
        :aria-expanded="open"
        @mousedown.prevent
        @click="open ? closeDropdown() : openDropdown()"
      >
        <span
          class="bew-control-icon i-tabler-chevron-down font-family-input__arrow"
          :class="{ 'is-open': open }"
          aria-hidden="true"
        />
      </button>
    </div>

    <div v-if="isContentScriptOverlay" class="font-family-input__guide">
      <p class="font-family-input__hint">{{ t('settings.customize_font_overlay_hint') }}</p>
      <Button size="small" type="secondary" mt-2 @click="openStandaloneSettingsForFont">
        {{ t('settings.customize_font_open_settings') }}
      </Button>
    </div>
    <p v-else-if="!supportsLocalFonts" class="font-family-input__hint">
      {{ t('settings.customize_font_unsupported') }}
    </p>

    <Teleport :to="mainAppRef" :disabled="!mainAppRef">
      <div
        v-if="open"
        class="font-family-input__backdrop"
        aria-hidden="true"
        @mousedown.stop="closeDropdown(false)"
        @wheel.passive="closeDropdown(false)"
      />
      <Transition name="bew-pop">
        <div
          v-if="open"
          ref="popoverRef"
          class="font-family-picker bew-popover-surface bew-menu"
          :style="popoverStyle"
          @keydown.stop
          @keydown.tab="handlePopoverTab"
          @mousedown="onPopoverMouseDown"
        >
          <div class="font-family-picker__search">
            <span class="bew-control-icon i-tabler-search" aria-hidden="true" />
            <input
              ref="searchInputRef"
              v-model="searchQuery"
              type="text"
              autocomplete="off"
              :placeholder="t('settings.customize_font_search_placeholder')"
              :aria-label="t('settings.customize_font_search_placeholder')"
              :aria-controls="listboxId"
              :aria-activedescendant="
                activeIndex >= 0 && activeIndex < visibleFonts.length
                  ? `${listboxId}-${activeIndex}`
                  : undefined
              "
              role="combobox"
              aria-autocomplete="list"
              :aria-expanded="open"
              @keydown="onSearchKeydown"
            />
            <button
              v-if="searchQuery"
              type="button"
              class="font-family-picker__search-clear"
              :aria-label="t('settings.customize_font_clear')"
              @click="searchQuery = ''"
            >
              <span class="bew-control-icon i-tabler-x" aria-hidden="true" />
            </button>
          </div>

          <template v-if="status === 'ready'">
            <p class="font-family-picker__hint">
              {{ t('settings.customize_font_hover_hint') }}
            </p>
            <div
              :id="listboxId"
              ref="optionsListRef"
              class="font-family-picker__options"
              role="listbox"
              aria-multiselectable="true"
              @mouseleave="onOptionsMouseleave"
            >
              <button
                v-for="(font, index) in visibleFonts"
                :id="`${listboxId}-${index}`"
                :key="font.family"
                type="button"
                tabindex="-1"
                role="option"
                :aria-selected="isFamilySelected(font.family)"
                class="bew-menu__item font-family-picker__option"
                data-font-option
                :class="{
                  'is-highlighted': index === activeIndex,
                  'is-selected': isFamilySelected(font.family),
                }"
                :title="t('settings.customize_font_select_hint')"
                @mouseenter="onOptionMouseenter(font.family, index)"
                @click="selectFromOption(font.family)"
              >
                <span
                  class="bew-menu__label font-family-picker__preview"
                  :style="{ fontFamily: toCssFontFamilyList([font.family, 'sans-serif']) }"
                >
                  {{ font.family }}
                </span>
                <span class="font-family-picker__option-slot" aria-hidden="true">
                  <span
                    v-if="isFamilySelected(font.family)"
                    class="bew-control-icon i-tabler-check"
                  />
                </span>
              </button>

              <p v-if="!visibleFonts.length" class="font-family-picker__status">
                {{ t('settings.customize_font_empty') }}
              </p>
              <p v-else-if="hasMoreMatches" class="font-family-picker__status">
                {{ t('settings.customize_font_more_hint', { count: visibleFonts.length }) }}
              </p>
            </div>

            <div v-if="selectedFamilies.length" class="font-family-picker__selected">
              <span class="font-family-picker__selected-label">
                {{
                  t('settings.customize_font_selected_count', { count: selectedFamilies.length })
                }}
              </span>
              <Draggable
                v-model="selectedItems"
                :fallback-tolerance="DRAG_FALLBACK_TOLERANCE"
                item-key="key"
                handle=".font-family-picker__chip-handle"
                class="font-family-picker__chips"
                :animation="reducedMotion === 'reduce' ? 0 : 150"
                :component-data="chipsComponentData"
              >
                <template #item="{ element, index }">
                  <div
                    class="font-family-picker__chip"
                    :class="{ 'is-active': index === activeChipIndex }"
                    data-font-chip
                    :aria-current="index === activeChipIndex ? 'true' : undefined"
                  >
                    <span
                      class="font-family-picker__chip-handle"
                      :title="t('settings.customize_font_drag', { name: element.family })"
                      aria-hidden="true"
                    >
                      <span class="i-tabler-grip-vertical" aria-hidden="true" />
                    </span>
                    <span class="font-family-picker__chip-index">{{ index + 1 }}</span>
                    <span class="font-family-picker__chip-text" :title="element.family">
                      {{ element.family }}
                    </span>
                    <button
                      type="button"
                      tabindex="-1"
                      class="font-family-picker__chip-move"
                      :disabled="index === 0"
                      :aria-label="
                        t('settings.customize_font_move_before', { name: element.family })
                      "
                      :title="t('settings.customize_font_move_before', { name: element.family })"
                      @click.stop="moveSelected(index, -1)"
                    >
                      <span class="i-tabler-chevron-left" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      tabindex="-1"
                      class="font-family-picker__chip-move"
                      :disabled="index === selectedFamilies.length - 1"
                      :aria-label="
                        t('settings.customize_font_move_after', { name: element.family })
                      "
                      :title="t('settings.customize_font_move_after', { name: element.family })"
                      @click.stop="moveSelected(index, 1)"
                    >
                      <span class="i-tabler-chevron-right" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      tabindex="-1"
                      class="font-family-picker__chip-remove"
                      :aria-label="t('settings.customize_font_remove', { name: element.family })"
                      :title="t('settings.customize_font_remove', { name: element.family })"
                      @click.stop="removeSelectedFamily(element.family)"
                    >
                      <span class="i-tabler-x" aria-hidden="true" />
                    </button>
                  </div>
                </template>
              </Draggable>
            </div>

            <div class="font-family-picker__footer">
              <Button
                size="small"
                type="tertiary"
                :disabled="!selectedFamilies.length"
                @click="clearSelectedFamilies"
              >
                {{ t('settings.customize_font_clear') }}
              </Button>
              <Button size="small" type="primary" @click="closeDropdown()">
                {{ t('settings.customize_font_done') }}
              </Button>
            </div>
          </template>

          <div
            v-else
            class="font-family-picker__status font-family-picker__status--state"
            aria-live="polite"
          >
            <p>{{ statusMessage }}</p>
            <Button
              v-if="status === 'denied' || status === 'error'"
              size="small"
              mt-2
              @click="loadFonts"
            >
              {{ t('settings.customize_font_retry') }}
            </Button>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style lang="scss" scoped>
.font-family-input {
  width: 100%;
  min-width: 0;
}

.font-family-input__field {
  padding-inline-start: var(--bew-space-3);
  border: 1px solid var(--bew-border-color);
  transition:
    border-color var(--bew-duration-normal) var(--bew-ease-standard),
    box-shadow var(--bew-duration-normal) var(--bew-ease-standard);

  &:focus-within {
    border-color: var(--bew-theme-color);
  }

  input {
    color: var(--bew-text-1);
    font-size: var(--bew-font-size-body);
    line-height: var(--bew-line-height-body);
  }
}

.font-family-input__toggle {
  display: flex;
  align-items: center;
  align-self: stretch;
  justify-content: center;
  width: 32px;
  padding: 0;
  border: 0;
  border-radius: 0 var(--bew-interactive-radius) var(--bew-interactive-radius) 0;
  color: var(--bew-text-2);
  background: transparent;
  cursor: pointer;

  &:hover {
    color: var(--bew-text-1);
    background: var(--bew-fill-2);
  }
}

.font-family-input__arrow {
  transition: transform var(--bew-duration-fast) var(--bew-ease-standard);

  &.is-open {
    transform: rotate(180deg);
  }
}

.font-family-input__hint {
  margin: var(--bew-space-1) 0 0;
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.font-family-input__guide {
  margin-top: var(--bew-space-1);
}

.font-family-input__backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--bew-z-settings-popover);
}

.font-family-picker {
  position: fixed;
  // 与 Select.vue 一致：遮罩和菜单同用 --bew-z-settings-popover，靠 DOM 顺序让菜单盖住遮罩
  z-index: var(--bew-z-settings-popover);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 0;

  :deep(.sortable-ghost) {
    opacity: 0.35;
  }

  :deep(.sortable-fallback) {
    transition: none;
    background: var(--bew-elevated-solid);
    box-shadow: var(--bew-shadow-1);
  }
}

.font-family-picker__search {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--bew-space-2);
  margin: var(--bew-space-2) var(--bew-space-2) 0;
  padding: 0 var(--bew-space-2);
  border: 1px solid var(--bew-border-color);
  border-radius: var(--bew-interactive-radius);
  background: var(--bew-fill-1);
  color: var(--bew-text-3);

  &:focus-within {
    border-color: var(--bew-theme-color);
  }

  input {
    box-sizing: border-box;
    flex: 1;
    min-width: 0;
    height: var(--bew-control-item-height);
    padding: 0;
    border: 0;
    outline: none;
    color: var(--bew-text-1);
    background: transparent;
    font-size: var(--bew-font-size-control);
  }
}

.font-family-picker__search-clear {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  border: 0;
  border-radius: var(--bew-radius-sm);
  color: var(--bew-text-3);
  background: transparent;
  cursor: pointer;

  &:hover {
    color: var(--bew-text-1);
    background: var(--bew-fill-2);
  }
}

.font-family-picker__hint {
  flex: none;
  margin: var(--bew-space-2) var(--bew-space-3) var(--bew-space-1);
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.font-family-picker__selected {
  flex: none;
  margin: 0 var(--bew-space-2) var(--bew-space-1);
  padding: var(--bew-space-2);
  border-radius: var(--bew-interactive-radius);
  background: var(--bew-fill-1);
}

.font-family-picker__selected-label {
  display: block;
  margin-bottom: var(--bew-space-1);
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.font-family-picker__chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-1);
  max-height: 76px;
  overflow-y: auto;

  &:focus-visible {
    outline: 2px solid var(--bew-theme-color);
    outline-offset: var(--bew-space-0-5);
  }
}

.font-family-picker__chip {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  gap: var(--bew-space-1);
  padding: 1px var(--bew-space-0-5) 1px var(--bew-space-1);
  border-radius: var(--bew-badge-radius);
  color: var(--bew-theme-color);
  background: var(--bew-theme-color-10);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
  user-select: none;

  &.is-active {
    background: var(--bew-theme-color-20);
    box-shadow: inset 0 0 0 1px var(--bew-theme-color);
  }

  button {
    display: inline-flex;
    padding: 1px;
    border: 0;
    border-radius: 50%;
    color: inherit;
    background: transparent;
    cursor: pointer;

    &:hover {
      background: var(--bew-theme-color-20);
    }

    &:disabled {
      opacity: 0.35;
      cursor: default;
    }
  }
}

.font-family-picker__chip-handle {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  color: var(--bew-text-3);
  cursor: grab;
  touch-action: none;

  &:active {
    cursor: grabbing;
  }
}

.font-family-picker__chip-index {
  flex: none;
  min-width: 14px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.font-family-picker__chip-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.font-family-picker__options {
  flex: 1;
  min-height: 80px;
  padding: 0 var(--bew-space-1);
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.font-family-picker__option {
  display: flex;
  align-items: center;
  gap: var(--bew-space-1);
  min-height: var(--bew-control-item-height);
  padding: 2px var(--bew-space-1) 2px var(--bew-space-2);
  border-radius: var(--bew-menu-item-radius);
  transition: background-color var(--bew-duration-fast) var(--bew-ease-standard);

  &.is-selected {
    color: var(--bew-theme-color);
  }
}

.font-family-picker__preview {
  display: block;
  overflow: hidden;
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.font-family-picker__option-slot {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: var(--bew-control-icon-size);
  height: var(--bew-control-icon-size);
}

.font-family-picker__status {
  margin: 0;
  padding: var(--bew-space-2);
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);

  p {
    margin: 0;
  }
}

.font-family-picker__status--state {
  padding: var(--bew-space-3);
  font-size: var(--bew-font-size-control);
}

.font-family-picker__footer {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  padding: var(--bew-space-2);
  border-top: 1px solid var(--bew-border-color);
}
</style>
