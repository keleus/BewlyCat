<script setup lang="ts">
import { useMutationObserver, useResizeObserver } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import ALink from '~/components/ALink.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { useLayoutEditMode } from '~/composables/useLayoutEditMode'
import { settings } from '~/logic'
import { isFlatThemeStyle } from '~/logic/appearance'
import { useTopBarStore } from '~/stores/topBarStore'
import { isComponentVisible } from '~/utils/topBarBadge'

import {
  getPinnedVisibleCount,
  pinnedChannelLayout,
  validPinnedChannelKeys,
} from '../composables/usePinnedChannels'
import { useTopBarPanel } from '../composables/useTopBarPanel'
import { allChannelConfigs } from '../constants/channels'
import ChannelIcon from './ChannelIcon.vue'
import TopBarItemEditor from './TopBarItemEditor.vue'

defineProps<{ forceWhiteIcon: boolean }>()
const { t, locale } = useI18n()
const { openSettings } = useBewlyApp()
const { isLayoutEditing } = useLayoutEditMode()
const store = useTopBarStore()
const anchor = ref<HTMLElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const measurement = ref<HTMLElement | null>(null)
const channelMap = new Map(allChannelConfigs.map((channel) => [channel.key, channel]))
const visibleCount = ref(0)
const compact = ref(false)
const header = computed(() => anchor.value?.closest<HTMLElement>('.top-bar-header') ?? null)
const fixed = computed(
  () => header.value?.querySelector<HTMLElement>('[data-top-bar-fixed]') ?? null,
)
const right = computed(() => header.value?.querySelector<HTMLElement>('.right-side') ?? null)
const search = computed(
  () => header.value?.querySelector<HTMLElement>('.top-bar-header__search') ?? null,
)

// Only the pinned strip adapts. Other controls retain their existing breakpoints
// and behavior; reserve space for the search input before allocating channels.
function getAvailableWidth() {
  if (!header.value || !fixed.value || !right.value) return 0
  const style = getComputedStyle(header.value)
  const width =
    header.value.clientWidth -
    Number.parseFloat(style.paddingLeft) -
    Number.parseFloat(style.paddingRight)
  const gap = Number.parseFloat(style.columnGap) || 0
  const logoGap = Number.parseFloat(getComputedStyle(fixed.value.parentElement!).columnGap) || 0
  const searchReserve = search.value?.querySelector('.search-bar')
    ? Number.parseFloat(style.getPropertyValue('--bew-top-bar-pinned-search-reserve')) || 320
    : 0
  return Math.max(
    0,
    width -
      fixed.value.getBoundingClientRect().width -
      right.value.getBoundingClientRect().width -
      gap * 2 -
      logoGap -
      searchReserve,
  )
}
const open = computed({
  get: () => store.popupVisible.pinnedChannels,
  set: (value) => (store.popupVisible.pinnedChannels = value),
})
const channels = computed(() => validPinnedChannelKeys.value.map((key) => channelMap.get(key)!))
const visible = computed(() => channels.value.slice(0, visibleCount.value))
const overflow = computed(() => channels.value.slice(visibleCount.value))
const enabled = computed(
  () =>
    isLayoutEditing.value || (isComponentVisible('pinnedChannels') && channels.value.length > 0),
)

function close(restoreFocus = false) {
  if (!open.value) return
  open.value = false
  if (restoreFocus) trigger.value?.focus()
}
const { panelStyle, position } = useTopBarPanel(anchor, panel, open, close, {
  width: 'content',
  minWidth: 160,
  maxWidth: 240,
  align: 'end',
  trigger,
})
function toggle() {
  if (isLayoutEditing.value) return
  if (open.value) {
    close(true)
  } else {
    store.closeAllPopups()
    open.value = true
  }
}
function manage() {
  close()
  openSettings({
    menu: 'BewlyComponents',
    secondaryPage: 'topbar',
    targetTitleKey: 'settings.topbar_pinned_channels_title',
  })
}
let frame = 0
let disposed = false
let metrics:
  | {
      itemWidths: number[]
      moreWidths: number[]
      gap: number
      inset: number
      collapsedWidth: number
      naturalWidth: number
    }
  | undefined
function invalidateMetrics() {
  metrics = undefined
  measure()
}
function measure() {
  if (disposed || frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    const el = measurement.value
    if (!el || !enabled.value) {
      pinnedChannelLayout.value = null
      return
    }
    // Resizing only reallocates cached widths. Remeasure for content/font changes.
    if (!metrics) {
      const style = getComputedStyle(el)
      const inset =
        Number.parseFloat(style.paddingLeft) +
        Number.parseFloat(style.paddingRight) +
        Number.parseFloat(style.borderLeftWidth) +
        Number.parseFloat(style.borderRightWidth)
      const itemWidths = Array.from(
        el.querySelectorAll<HTMLElement>('[data-measure-item]'),
        (item) => item.getBoundingClientRect().width,
      )
      const moreWidths = [
        0,
        ...Array.from(
          el.querySelectorAll<HTMLElement>('[data-measure-more]'),
          (item) => item.getBoundingClientRect().width,
        ),
      ]
      const gap = Number.parseFloat(style.columnGap) || 0
      const collapsedWidth =
        inset +
        (el.querySelector<HTMLElement>('[data-measure-collapsed]')?.getBoundingClientRect().width ??
          0)
      const naturalWidth = itemWidths.length
        ? inset + itemWidths.reduce((sum, width) => sum + width, 0) + (itemWidths.length - 1) * gap
        : Number.parseFloat(style.getPropertyValue('--bew-control-height')) || 34
      metrics = { itemWidths, moreWidths, gap, inset, collapsedWidth, naturalWidth }
    }
    const { itemWidths, moreWidths, gap, inset, collapsedWidth, naturalWidth } = metrics
    // Expanding a small selection is cheaper than showing the collapsed label;
    // do not apply expansion hysteresis when it would consume MORE space.
    const previousCount =
      naturalWidth <= collapsedWidth ? channels.value.length : visibleCount.value
    const availableWidth = getAvailableWidth()
    const count = getPinnedVisibleCount(
      availableWidth,
      itemWidths,
      moreWidths,
      gap,
      inset,
      previousCount,
    )
    compact.value = count === 0 && availableWidth < collapsedWidth
    const root = anchor.value?.getRootNode() as ShadowRoot | undefined
    const focusedKey = root?.activeElement?.getAttribute('data-channel-key')
    visibleCount.value = count
    const nextLayout = {
      visibleKeys: validPinnedChannelKeys.value.slice(0, count),
      overflowKeys: validPinnedChannelKeys.value.slice(count),
      collapsed: count === 0,
    }
    if (JSON.stringify(nextLayout) !== JSON.stringify(pinnedChannelLayout.value))
      pinnedChannelLayout.value = nextLayout
    if (focusedKey && !validPinnedChannelKeys.value.slice(0, count).includes(focusedKey))
      void nextTick(() => trigger.value?.focus())
    if (!overflow.value.length) {
      // 无溢出时 trigger 未渲染（null），activeElement 也可能为 null，必须先确认确有焦点。
      const activeElement = root?.activeElement ?? null
      const hadFocus =
        !!activeElement && (panel.value?.contains(activeElement) || activeElement === trigger.value)
      close()
      if (hadFocus)
        void nextTick(() => anchor.value?.querySelector<HTMLElement>('[data-channel-key]')?.focus())
    }
    position()
  })
}
watch(
  [() => channels.value.length, locale, enabled],
  async () => {
    metrics = undefined
    await nextTick()
    measure()
  },
  { immediate: true },
)
watch(channels, measure)
useResizeObserver(
  computed(() => [header.value, fixed.value, right.value, search.value]),
  measure,
)
useMutationObserver(
  search,
  (records) => {
    // Only mounting/unmounting the search input changes the reserved space.
    const changed = records.some((record) =>
      [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)].some(
        (node) =>
          node instanceof Element &&
          (node.matches('.search-bar') || node.querySelector('.search-bar')),
      ),
    )
    if (changed) measure()
  },
  { childList: true, subtree: true },
)
watch([enabled, isLayoutEditing], () => close())
useResizeObserver(measurement, invalidateMetrics)
onMounted(() => {
  void document.fonts.ready.then(invalidateMetrics)
  document.fonts.addEventListener('loadingdone', invalidateMetrics)
})
onBeforeUnmount(() => {
  disposed = true
  document.fonts.removeEventListener('loadingdone', invalidateMetrics)
  cancelAnimationFrame(frame)
  store.popupVisible.pinnedChannels = false
  pinnedChannelLayout.value = null
})
</script>

<template>
  <TopBarItemEditor
    component-key="pinnedChannels"
    :title="t('settings.topbar_pinned_channels_title')"
  >
    <div
      v-if="enabled"
      ref="anchor"
      class="pinned-channels-anchor"
      data-top-bar-editor-anchor
      data-top-bar-panel-anchor
    >
      <div
        class="pinned-channels bew-segment-control bew-segment-control--surface"
        :class="{
          'pinned-channels--flat': isFlatThemeStyle,
          'white-theme': forceWhiteIcon && settings.enableFrostedGlass,
          'bew-segment-control--solid': !settings.enableFrostedGlass,
          'pinned-channels--collapsed': channels.length > 0 && !visible.length && !compact,
        }"
      >
        <ALink
          v-for="channel in visible"
          :key="channel.key"
          :href="channel.href"
          type="topBar"
          class="pinned-channels__item bew-segment-control__item bew-segment-control__item--icon"
          :title="t(channel.nameKey)"
          :aria-label="t(channel.nameKey)"
          :data-channel-key="channel.key"
          :custom-click-event="isLayoutEditing"
          :custom-click-event-includes-modifiers="isLayoutEditing"
          @auxclick="isLayoutEditing && $event.preventDefault()"
        >
          <ChannelIcon :icon="channel.icon" :color="forceWhiteIcon ? undefined : channel.color" />
        </ALink>
        <button
          v-if="overflow.length || !channels.length"
          ref="trigger"
          type="button"
          class="bew-segment-control__item"
          :class="{ 'bew-segment-control__item--icon': compact || !channels.length }"
          :aria-label="t('settings.pinned_manager.open', { count: overflow.length })"
          :aria-expanded="open"
          aria-controls="pinned-channels-panel"
          :title="t('settings.topbar_pinned_channels_title')"
          @click="toggle"
        >
          <i v-if="compact || !channels.length" i-mingcute:pin-line aria-hidden="true" />
          <template v-else>
            {{ visible.length ? `+${overflow.length}` : t('settings.pinned_manager.channels') }}
          </template>
        </button>
      </div>
      <div
        v-if="open"
        id="pinned-channels-panel"
        ref="panel"
        class="pinned-panel bew-popover bew-popover-surface"
        :style="panelStyle"
        :aria-label="t('settings.topbar_pinned_channels_title')"
      >
        <ALink
          v-for="channel in overflow"
          :key="channel.key"
          :href="channel.href"
          type="topBar"
          class="pinned-panel__row"
        >
          <ChannelIcon :icon="channel.icon" :color="channel.color" />{{ t(channel.nameKey) }}
        </ALink>
        <button type="button" class="pinned-panel__row pinned-panel__manage" @click="manage">
          {{ t('settings.pinned_manager.manage') }}
        </button>
      </div>
      <div ref="measurement" class="pinned-measure bew-segment-control" aria-hidden="true" inert>
        <span
          v-for="channel in channels"
          :key="channel.key"
          data-measure-item
          class="bew-segment-control__item bew-segment-control__item--icon"
        />
        <span data-measure-collapsed class="bew-segment-control__item">{{
          t('settings.pinned_manager.channels')
        }}</span>
        <span
          v-for="count in channels.length"
          :key="`more-${count}`"
          data-measure-more
          class="bew-segment-control__item"
          >+{{ count }}</span
        >
      </div>
    </div>
  </TopBarItemEditor>
</template>

<style scoped lang="scss">
.pinned-channels-anchor {
  position: relative;
  flex: none;
  min-width: var(--bew-control-height);
}
.pinned-channels {
  --bew-segment-item-color: var(--bew-top-bar-fg, var(--bew-text-1));
  &--collapsed {
    justify-content: center;
  }
  &.bew-segment-control--solid {
    --bew-segment-surface-background: var(--bew-elevated-solid);
  }
  &--flat {
    --bew-segment-surface-background: transparent;
    --bew-segment-item-color: var(--bew-top-bar-ink);

    .pinned-channels__item:not(:hover, :focus-visible) :deep(.channel-icon) {
      filter: var(--bew-top-bar-channel-filter);
    }
  }
  &.white-theme {
    --bew-segment-item-color: white;
    --bew-segment-item-hover-current-color: white;
    --bew-segment-item-hover-current-bg: var(--bew-segment-item-hover-bg-white);
    --bew-segment-surface-background: var(--bew-control-background-white);
  }
}
.pinned-measure {
  position: absolute;
  visibility: hidden;
  pointer-events: none;
  width: 0;
  height: 0;
  overflow: hidden;
  top: 0;
  left: 0;
}
.pinned-panel {
  position: absolute;
  z-index: 999;
  box-sizing: border-box;
  padding: var(--bew-space-2);
  overflow-y: auto;
  scrollbar-gutter: stable;
  overscroll-behavior: contain;
  color: var(--bew-text-1);
}
.pinned-panel__row {
  display: flex;
  align-items: center;
  gap: var(--bew-space-2);
  width: 100%;
  min-height: var(--bew-control-height);
  padding: var(--bew-space-2);
  border-radius: var(--bew-interactive-radius);
  text-align: start;
  white-space: normal;
  overflow-wrap: anywhere;
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
  &:hover {
    background: var(--bew-fill-2);
  }
}
.pinned-panel__manage {
  margin-top: var(--bew-space-2);
  color: var(--bew-theme-color);
}
</style>
