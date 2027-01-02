<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core'
import type { ComponentPublicInstance } from 'vue'
import { useI18n } from 'vue-i18n'

import { useLayoutEditMode } from '~/composables/useLayoutEditMode'
import type { MomentsPinnedGroup } from '~/logic/storage'
import { momentsPinnedUsers } from '~/logic/storage'

import type { MomentsPortalUpItem, NavigationWidget } from './momentsWidgets'
import { getSidebarAvatarUrl } from './momentsWidgets'

const props = defineProps<{
  widgets: NavigationWidget[]
  showAll: boolean
  vertical: boolean
  visiblePinnedGroups: MomentsPinnedGroup[]
  visiblePortalUpList: MomentsPortalUpItem[]
  isPortalLoading: boolean
  selectedHostMid: string
  selectedGroupId: number | null
}>()
const emit = defineEmits<{ up: [mid: string]; group: [id: number] }>()
const { t } = useI18n()
const { isLayoutEditing } = useLayoutEditMode()
const upListScrollerRef = ref<HTMLElement | null>(null)
const isPortalSkeletonVisible = computed(
  () => props.isPortalLoading && !props.visiblePortalUpList.length,
)

function setUpListScrollerRef(el: Element | ComponentPublicInstance | null) {
  upListScrollerRef.value = el instanceof HTMLElement ? el : null
}
const canScrollUpListLeft = ref(false)
const canScrollUpListRight = ref(false)
const pinnedListExpanded = ref(false)
let pinnedListCollapseTimer = 0
const UP_LIST_ITEM_WIDTH = 72
const UP_LIST_ITEM_GAP = 4
const canCollapsePinned = computed(
  () =>
    !props.vertical &&
    props.widgets.includes('frequent') &&
    !isLayoutEditing.value &&
    momentsPinnedUsers.value.length > 1,
)
const pinnedWidth = computed(() => {
  if (!canCollapsePinned.value) return undefined
  const count = pinnedListExpanded.value ? momentsPinnedUsers.value.length : 1
  return `${count * UP_LIST_ITEM_WIDTH + (count - 1) * UP_LIST_ITEM_GAP}px`
})

function expandPinnedList() {
  if (pinnedListCollapseTimer) {
    clearTimeout(pinnedListCollapseTimer)
    pinnedListCollapseTimer = 0
  }
  pinnedListExpanded.value = true
}

function collapsePinnedList() {
  if (pinnedListCollapseTimer) clearTimeout(pinnedListCollapseTimer)
  pinnedListCollapseTimer = window.setTimeout(() => {
    pinnedListExpanded.value = false
    pinnedListCollapseTimer = 0
  }, 120)
}

function handlePinnedListFocusOut(event: FocusEvent) {
  const next = event.relatedTarget
  if (next instanceof Node && (event.currentTarget as Node | null)?.contains(next)) return
  collapsePinnedList()
}

onBeforeUnmount(() => {
  if (pinnedListCollapseTimer) clearTimeout(pinnedListCollapseTimer)
})

function handleUpListWheel(event: WheelEvent) {
  const scroller = event.currentTarget as HTMLElement | null
  if (props.vertical || !scroller || scroller.scrollWidth <= scroller.clientWidth) return

  // 将纵向滚轮转为横向滚动，贴近 B 站经常访问列表交互
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return

  scroller.scrollLeft += event.deltaY
  event.preventDefault()
  updateUpListScrollState()
}

function updateUpListScrollState() {
  const scroller = upListScrollerRef.value
  if (!scroller) {
    canScrollUpListLeft.value = false
    canScrollUpListRight.value = false
    return
  }

  const maxScrollLeft = scroller.scrollWidth - scroller.clientWidth
  canScrollUpListLeft.value = scroller.scrollLeft > 1
  canScrollUpListRight.value = maxScrollLeft > 1 && scroller.scrollLeft < maxScrollLeft - 1
}

function scrollUpListBy(direction: -1 | 1) {
  const scroller = upListScrollerRef.value
  if (!scroller) return

  const distance = Math.max(Math.round(scroller.clientWidth * 0.65), 180)
  scroller.scrollBy({ left: distance * direction, behavior: 'smooth' })
}

useResizeObserver(upListScrollerRef, updateUpListScrollState)
watch([upListScrollerRef, () => props.visiblePortalUpList.length], updateUpListScrollState, {
  flush: 'post',
})
watch(
  () => props.selectedHostMid,
  (mid) => {
    if (
      mid &&
      props.widgets.includes('pinned') &&
      momentsPinnedUsers.value.some((user) => user.mid === mid)
    )
      expandPinnedList()
  },
)
</script>

<template>
  <section
    class="moments-up-list"
    :class="{ 'moments-up-list--vertical': vertical }"
    :aria-label="t('moments.posts')"
  >
    <div
      v-if="showAll"
      class="moments-up-list__start"
      role="list"
      :aria-label="t('moments.group_label')"
    >
      <button
        type="button"
        class="moments-up-list__item"
        :class="{
          'moments-up-list__item--active': !selectedHostMid && selectedGroupId === null,
        }"
        role="listitem"
        :aria-pressed="!selectedHostMid && selectedGroupId === null"
        data-up-nav="all"
        :title="t('moments.all_posts')"
        @click="emit('up', '')"
      >
        <span class="moments-up-list__avatar moments-up-list__avatar--all" aria-hidden="true">
          <span
            class="moments-up-list__all-icon"
            :class="
              !selectedHostMid && selectedGroupId === null
                ? 'i-tabler-windmill-filled'
                : 'i-tabler-windmill'
            "
          />
        </span>
        <span class="moments-up-list__name">{{ t('moments.all_posts') }}</span>
      </button>
    </div>
    <template v-for="(widget, index) in widgets" :key="widget">
      <span v-if="!vertical && index > 0" class="moments-up-list__divider" aria-hidden="true" />
      <div
        v-if="widget === 'groups'"
        class="moments-up-list__pinned-groups"
        data-layout-edit-target="moments-pinned-groups"
        data-layout-settings-menu="BewlyPages"
        data-layout-settings-page="moments"
        data-layout-settings-title-key="settings.group_moments_pinned_groups"
      >
        <span
          v-if="isLayoutEditing && !visiblePinnedGroups.length"
          class="moments-up-list__editor-placeholder"
        >
          {{ $t('settings.group_moments_pinned_groups') }}
        </span>
        <button
          v-for="group in visiblePinnedGroups"
          :key="group.tagid"
          type="button"
          class="moments-up-list__item"
          :class="{ 'moments-up-list__item--active': selectedGroupId === group.tagid }"
          role="listitem"
          :aria-pressed="selectedGroupId === group.tagid"
          :data-up-nav-group="group.tagid"
          :title="group.name"
          @click="emit('group', group.tagid)"
        >
          <span class="moments-up-list__avatar moments-up-list__avatar--all" aria-hidden="true">
            <span
              class="moments-up-list__all-icon"
              :class="
                group.tagid === -10
                  ? 'i-mingcute:star-fill'
                  : selectedGroupId === group.tagid
                    ? 'i-mingcute:folder-2-fill'
                    : 'i-mingcute:folder-2-line'
              "
            />
          </span>
          <span class="moments-up-list__name">{{ group.name }}</span>
        </button>
      </div>

      <div
        v-else-if="widget === 'frequent'"
        class="moments-up-list__main"
        data-layout-edit-target="moments-up-list"
        data-layout-settings-menu="BewlyPages"
        data-layout-settings-page="moments"
        data-layout-settings-title-key="settings.moments_show_up_list"
      >
        <span
          class="moments-up-list__fade moments-up-list__fade--prev"
          :class="{ 'moments-up-list__fade--visible': canScrollUpListLeft }"
          aria-hidden="true"
        />
        <button
          v-show="canScrollUpListLeft"
          type="button"
          class="moments-up-list__arrow moments-up-list__arrow--prev"
          :aria-label="t('moments.scroll_left')"
          :title="t('moments.scroll_left')"
          @click="scrollUpListBy(-1)"
        >
          <span i-tabler-chevron-left aria-hidden="true" />
        </button>
        <button
          v-show="canScrollUpListRight"
          type="button"
          class="moments-up-list__arrow moments-up-list__arrow--next"
          :aria-label="t('moments.scroll_right')"
          :title="t('moments.scroll_right')"
          @click="scrollUpListBy(1)"
        >
          <span i-tabler-chevron-right aria-hidden="true" />
        </button>

        <div
          :ref="setUpListScrollerRef"
          class="moments-up-list__scroller"
          :aria-hidden="isPortalSkeletonVisible ? 'true' : undefined"
          :role="isPortalSkeletonVisible ? undefined : 'list'"
          :aria-label="isPortalSkeletonVisible ? undefined : t('moments.frequent_uploaders')"
          @scroll="updateUpListScrollState"
          @wheel="handleUpListWheel"
        >
          <template v-if="isPortalSkeletonVisible">
            <div
              v-for="index in 8"
              :key="index"
              class="moments-up-list__item moments-up-list__item--skeleton"
            >
              <span class="moments-up-list__avatar moments-skeleton-block" />
              <span class="moments-up-list__name moments-skeleton-block" />
            </div>
          </template>
          <template v-else>
            <button
              v-for="up in visiblePortalUpList"
              :key="up.mid"
              type="button"
              class="moments-up-list__item"
              :data-up-nav-mid="up.mid"
              :class="{ 'moments-up-list__item--active': selectedHostMid === up.mid }"
              role="listitem"
              :aria-pressed="selectedHostMid === up.mid"
              :title="up.uname"
              @click="emit('up', up.mid)"
            >
              <span class="moments-up-list__avatar">
                <img
                  :src="getSidebarAvatarUrl(up.face, 96)"
                  :alt="up.uname"
                  loading="lazy"
                  decoding="async"
                />
                <span
                  v-if="up.has_update"
                  class="moments-up-list__dot"
                  :aria-label="t('moments.has_updates')"
                />
              </span>
              <span class="moments-up-list__name">{{ up.uname }}</span>
            </button>
          </template>
        </div>
      </div>
      <div
        v-else
        class="moments-up-list__pinned"
        :class="{ 'moments-up-list__pinned--collapsible': canCollapsePinned }"
        :style="{ width: pinnedWidth }"
        role="list"
        :aria-label="t('moments.pin_uploader')"
        data-layout-edit-target="moments-pinned-users"
        data-layout-settings-menu="BewlyPages"
        data-layout-settings-page="moments"
        data-layout-settings-title-key="settings.group_moments_pinned_users"
        @mouseenter="expandPinnedList"
        @mouseleave="collapsePinnedList"
        @focusin="expandPinnedList"
        @focusout="handlePinnedListFocusOut"
      >
        <span
          v-if="isLayoutEditing && !momentsPinnedUsers.length"
          class="moments-up-list__editor-placeholder"
        >
          {{ $t('settings.group_moments_pinned_users') }}
        </span>
        <button
          v-for="user in momentsPinnedUsers"
          :key="user.mid"
          type="button"
          class="moments-up-list__item"
          :data-up-nav-mid="user.mid"
          :class="{ 'moments-up-list__item--active': selectedHostMid === user.mid }"
          role="listitem"
          :aria-pressed="selectedHostMid === user.mid"
          :title="user.name"
          @click="emit('up', user.mid)"
        >
          <span class="moments-up-list__avatar">
            <img
              :src="getSidebarAvatarUrl(user.face, 96)"
              :alt="user.name"
              loading="lazy"
              decoding="async"
            />
          </span>
          <span class="moments-up-list__name">{{ user.name }}</span>
        </button>
      </div>
    </template>
  </section>
</template>
<style scoped lang="scss">
.moments-up-list {
  display: flex;
  align-items: stretch;
  gap: 0;
  overflow-x: auto;
  scrollbar-width: thin;
  padding: var(--bew-space-3);
  border-radius: var(--bew-card-radius);
  background: var(--bew-elevated);
  box-shadow: none;
}
.moments-up-list__main {
  position: relative;
  min-width: 64px;
  flex: 1 1 0;
}
.moments-up-list__start {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--bew-space-1);
  margin-right: var(--bew-space-2);
}
.moments-up-list__pinned-groups {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--bew-space-1);
}
.moments-up-list__scroller {
  display: flex;
  gap: var(--bew-space-1);
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
}
.moments-up-list__scroller::-webkit-scrollbar {
  display: none;
}
.moments-up-list__fade {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 1;
  width: 32px;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--bew-duration-fast) var(--bew-ease-standard);
}
.moments-up-list__fade--prev {
  left: 0;
  background: linear-gradient(90deg, var(--bew-elevated), transparent);
}
.moments-up-list__fade--visible {
  opacity: 1;
}
.moments-up-list__arrow {
  position: absolute;
  top: 50%;
  z-index: 2;
  display: grid;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 50%;
  color: var(--bew-text-1);
  background: color-mix(
    in oklab,
    var(--bew-elevated-solid, var(--bew-elevated)) 88%,
    var(--bew-text-1) 12%
  );
  box-shadow: var(--bew-shadow-1, 0 2px 8px rgb(0 0 0 / 12%));
  opacity: 0;
  place-items: center;
  pointer-events: none;
  transform: translateY(-50%);
  transition:
    opacity var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard);
  cursor: pointer;
}
.moments-up-list__arrow--prev {
  left: 4px;
}
.moments-up-list__arrow--next {
  right: 4px;
}
.moments-up-list:hover .moments-up-list__arrow,
.moments-up-list:focus-within .moments-up-list__arrow {
  opacity: 1;
  pointer-events: auto;
}
.moments-up-list__arrow:hover {
  background: color-mix(
    in oklab,
    var(--bew-elevated-solid, var(--bew-elevated)) 78%,
    var(--bew-text-1) 22%
  );
}
.moments-up-list__arrow:focus-visible {
  outline: 2px solid var(--bew-theme-color);
  outline-offset: 2px;
  opacity: 1;
  pointer-events: auto;
}
.moments-up-list__pinned {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--bew-space-1);
  background: transparent;
}
.moments-up-list__pinned--collapsible {
  overflow: clip;
  transition: width var(--bew-duration-moderate) var(--bew-ease-standard);
}
.moments-up-list__editor-placeholder {
  display: inline-flex;
  min-width: 80px;
  min-height: 40px;
  align-items: center;
  justify-content: center;
  padding: 0 var(--bew-space-2);
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-medium);
  line-height: var(--bew-line-height-caption);
  white-space: nowrap;
}
.moments-up-list__divider {
  flex: 0 0 auto;
  align-self: center;
  width: 2px;
  height: 28px;
  margin: 0 var(--bew-space-1);
  border-radius: var(--bew-radius-full);
  background: color-mix(in oklab, var(--bew-border-color), transparent 24%);
}
.moments-up-list__item {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  gap: var(--bew-space-1);
  // 72px：48px 头像 + 上下留白后内容区 64px
  width: 72px;
  min-width: 72px;
  padding: var(--bew-space-1);
  border: 0;
  border-radius: var(--bew-interactive-radius);
  background: transparent;
  color: inherit;
  cursor: pointer;
  font: inherit;
  text-decoration: none;
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    transform var(--bew-duration-fast) var(--bew-ease-standard);
}
.moments-up-list__item:focus-visible {
  outline: 2px solid var(--bew-theme-color);
  outline-offset: 2px;
}
// hover 即选中态：光环与名称变色复用 active 样式，移开时平滑过渡
@mixin up-item-selected {
  .moments-up-list__name {
    color: var(--bew-theme-color);
  }

  .moments-up-list__avatar > img,
  .moments-up-list__avatar--all {
    box-shadow:
      0 0 0 2px var(--bew-elevated),
      0 0 0 4px var(--bew-theme-color);
  }

  .moments-up-list__avatar--all {
    border-color: var(--bew-theme-color);
    color: #fff;
    background: var(--bew-theme-color);
  }
}

.moments-up-list__item--active,
.moments-up-list__item:hover:not(:disabled) {
  @include up-item-selected;
}
.moments-up-list__item--skeleton {
  pointer-events: none;
}
.moments-up-list__avatar {
  position: relative;
  width: 48px;
  height: 48px;
  flex: 0 0 auto;
}
.moments-up-list__avatar > img,
.moments-up-list__item--skeleton .moments-up-list__avatar {
  display: block;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  object-fit: cover;
  background: var(--bew-fill-1);
  transition: box-shadow var(--bew-duration-fast) var(--bew-ease-standard);
}
.moments-up-list__avatar--all {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  box-sizing: border-box;
  border: 2px solid transparent;
  border-radius: 50%;
  color: var(--bew-theme-color);
  background: var(--bew-theme-color-20);
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard),
    border-color var(--bew-duration-fast) var(--bew-ease-standard),
    box-shadow var(--bew-duration-fast) var(--bew-ease-standard);
}
.moments-up-list__item:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.moments-up-list__all-icon {
  display: block;
  width: 22px;
  height: 22px;
  line-height: 1;
}
.moments-up-list__dot {
  position: absolute;
  top: 0;
  right: 0;
  width: 10px;
  height: 10px;
  border: 2px solid var(--bew-elevated);
  border-radius: 50%;
  background: var(--bew-bili-pink);
  box-sizing: border-box;
}
.moments-up-list__name {
  display: block;
  max-width: 100%;
  overflow: hidden;
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-medium);
  line-height: var(--bew-line-height-caption);
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color var(--bew-duration-fast) var(--bew-ease-standard);
}
.moments-up-list__item--skeleton .moments-up-list__name {
  width: 40px;
  height: 12px;
  border-radius: var(--bew-radius-sm);
}

.moments-up-list--vertical {
  flex-direction: column;
  gap: var(--bew-space-2);
  padding: var(--bew-space-3);
  .moments-up-list__start,
  .moments-up-list__pinned-groups,
  .moments-up-list__scroller,
  .moments-up-list__pinned {
    flex-direction: column;
    margin: 0;
    width: 100%;
  }
  .moments-up-list__main {
    flex: none;
  }
  .moments-up-list__item {
    width: 100%;
    flex-direction: row;
    gap: var(--bew-space-3);
  }
  .moments-up-list__scroller,
  .moments-up-list__pinned {
    max-height: clamp(280px, 45dvh, 440px);
    overflow-y: auto;
    overscroll-behavior-y: contain;
    scrollbar-width: thin;
  }
  .moments-up-list__scroller::-webkit-scrollbar {
    display: block;
  }
  .moments-up-list__arrow,
  .moments-up-list__fade {
    display: none;
  }
  .moments-up-list__name {
    min-width: 0;
  }
}
</style>
