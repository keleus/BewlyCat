<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core'
import { useI18n } from 'vue-i18n'

import Button from '~/components/Button.vue'
import { useLayoutEditMode } from '~/composables/useLayoutEditMode'

import type { MomentsSidebarLiveUser } from './momentsWidgets'
import { getSidebarAvatarUrl } from './momentsWidgets'

const props = defineProps<{
  sidebarLiveUsers: MomentsSidebarLiveUser[]
  sidebarLiveTotal?: number
  isSidebarLiveLoading: boolean
  sidebarLiveLoadFailed: boolean
  horizontal: boolean
}>()
const emit = defineEmits<{ more: [] }>()
const { t } = useI18n()
const { isLayoutEditing } = useLayoutEditMode()
const sidebarLiveViewportRef = ref<HTMLElement | null>(null)

function checkViewport() {
  const viewport = sidebarLiveViewportRef.value
  if (
    !viewport?.clientHeight ||
    !props.sidebarLiveUsers.length ||
    isLayoutEditing.value ||
    props.sidebarLiveLoadFailed ||
    props.isSidebarLiveLoading
  )
    return
  const remaining = props.horizontal
    ? viewport.scrollWidth - viewport.scrollLeft - viewport.clientWidth
    : viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight
  if (remaining <= 1) emit('more')
}
watch(
  [
    sidebarLiveViewportRef,
    isLayoutEditing,
    () => props.isSidebarLiveLoading,
    () => props.sidebarLiveUsers.length,
  ],
  checkViewport,
  { flush: 'post' },
)
useResizeObserver(sidebarLiveViewportRef, checkViewport)
</script>

<template>
  <section
    :class="{ 'moments-live-card--horizontal': horizontal }"
    class="moments-live-card"
    data-layout-edit-target="moments-sidebar-live"
    data-layout-settings-menu="BewlyPages"
    data-layout-settings-page="moments"
    data-layout-settings-title-key="settings.moments_show_live"
  >
    <header>
      <strong>
        {{ t('moments.live_now') }}
        <span v-if="sidebarLiveTotal !== undefined || sidebarLiveUsers.length">{{
          sidebarLiveTotal ?? sidebarLiveUsers.length
        }}</span>
      </strong>
    </header>
    <div
      v-if="sidebarLiveUsers.length || !isLayoutEditing"
      ref="sidebarLiveViewportRef"
      class="moments-live-card__list"
      :aria-busy="isSidebarLiveLoading"
      @scroll.passive="checkViewport"
    >
      <a
        v-for="liveUser in isLayoutEditing ? sidebarLiveUsers.slice(0, 1) : sidebarLiveUsers"
        :key="liveUser.key"
        :href="liveUser.link"
        target="_blank"
        rel="noopener noreferrer"
      >
        <span class="moments-live-card__avatar">
          <img
            :src="getSidebarAvatarUrl(liveUser.face, 64)"
            :alt="liveUser.uname"
            loading="lazy"
            decoding="async"
          />
        </span>
        <span class="moments-live-card__info">
          <strong>{{ liveUser.uname }}</strong>
          <small>{{ liveUser.title }}</small>
        </span>
      </a>
      <p
        v-if="!isLayoutEditing && isSidebarLiveLoading"
        class="moments-live-card__status"
        role="status"
      >
        {{ t('common.loading') }}
      </p>
      <Button
        v-else-if="!isLayoutEditing && sidebarLiveLoadFailed"
        class="shrink-0"
        type="tertiary"
        size="small"
        block
        center
        :title="t('common.load_failed')"
        @click="emit('more')"
      >
        {{ t('moments.reload') }}
      </Button>
    </div>
  </section>
</template>

<style scoped lang="scss">
.moments-live-card {
  display: flex;
  min-height: 128px;
  border-radius: var(--bew-panel-radius);
  background: var(--bew-elevated);
  flex-direction: column;
  padding: var(--bew-space-4) 0 var(--bew-space-3);
}
.moments-live-card > header {
  flex-shrink: 0;
  padding: 0 var(--bew-space-4) var(--bew-space-2);
}
.moments-live-card > header strong {
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-title);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-title);
}
.moments-live-card > header span {
  color: var(--bew-text-3);
  font-weight: var(--bew-font-weight-medium);
}
.moments-live-card__list {
  display: flex;
  min-height: 0;
  // 侧栏随页面滚动时保留列表内部滚动上限，避免矮屏压扁或一次拉空全部直播分页。
  max-height: clamp(320px, 50dvh, 460px);
  flex-direction: column;
  gap: var(--bew-space-1);
  overflow-y: auto;
  overflow-anchor: none;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  padding-inline: var(--bew-space-4);
}
.moments-live-card__status {
  flex-shrink: 0;
  margin: 0;
  padding: var(--bew-space-1) 0;
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
  text-align: center;
}
.moments-live-card__list > a {
  display: flex;
  align-items: center;
  gap: var(--bew-space-3);
  height: 72px;
  min-width: 0;
  flex: 0 0 72px;
  padding: var(--bew-space-2);
  border-radius: var(--bew-interactive-radius);
  color: inherit;
  text-decoration: none;
  transition: background-color var(--bew-duration-fast) var(--bew-ease-standard);
}
.moments-live-card__list > a:hover {
  background: var(--bew-fill-1);
}
.moments-live-card__avatar {
  position: relative;
  flex: 0 0 auto;
  width: 48px;
  height: 48px;
}
.moments-live-card__avatar::before,
.moments-live-card__avatar::after {
  content: '';
  position: absolute;
  /* 2px 环 + 2px 外偏移：静止时与顶部 UP 切换列表头像光环位置一致 */
  inset: -2px;
  border: 2px solid var(--bew-theme-color);
  border-radius: 50%;
  pointer-events: none;
  animation: moments-live-ripple 2s var(--bew-ease-standard) infinite;
}
.moments-live-card__avatar::after {
  animation-delay: -1s;
}
.moments-live-card__avatar img {
  display: block;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: var(--bew-fill-1);
  object-fit: cover;
}
@media (prefers-reduced-motion: reduce) {
  .moments-live-card__avatar::before {
    animation: none;
    opacity: 0.8;
  }

  .moments-live-card__avatar::after {
    display: none;
  }
}
.moments-live-card__info {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: var(--bew-space-1);
}
.moments-live-card__info strong,
.moments-live-card__info small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.moments-live-card__info strong {
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-body);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-body);
}
.moments-live-card__info small {
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
}
@keyframes moments-live-ripple {
  /* 淡入出生：首尾均为 opacity 0，消除循环接缝处的闪现 */
  0% {
    opacity: 0;
    transform: scale(0.94);
  }

  15% {
    opacity: 0.8;
    transform: scale(1);
  }

  70%,
  100% {
    opacity: 0;
    transform: scale(1.28);
  }
}

.moments-live-card--horizontal .moments-live-card__list {
  max-height: none;
  flex-direction: row;
  overflow-x: auto;
  overflow-y: hidden;
  align-items: center;
  scrollbar-width: thin;
  overscroll-behavior-x: contain;
}
.moments-live-card--horizontal .moments-live-card__list > a {
  flex-basis: min(216px, 100%);
}
</style>
