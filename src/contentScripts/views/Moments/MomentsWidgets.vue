<script setup lang="ts">
import { useLayoutEditMode } from '~/composables/useLayoutEditMode'
import type { MomentsPinnedGroup } from '~/logic/storage'
import type { MomentsContainer, MomentsWidget } from '~/utils/momentsLayout'

import MomentsHotSearch from './MomentsHotSearch.vue'
import MomentsLive from './MomentsLive.vue'
import MomentsPublish from './MomentsPublish.vue'
import MomentsUpList from './MomentsUpList.vue'
import MomentsUserCard from './MomentsUserCard.vue'
import type {
  MomentsPortalUser,
  MomentsPortalUpItem,
  MomentsSidebarLiveUser,
  NavigationWidget,
} from './momentsWidgets'
import { isNavigationWidget } from './momentsWidgets'

const props = defineProps<{
  location: MomentsContainer
  widgets: MomentsWidget[]
  portalUser: MomentsPortalUser | null
  isPortalLoading: boolean
  live: {
    sidebarLiveUsers: MomentsSidebarLiveUser[]
    sidebarLiveTotal?: number
    isSidebarLiveLoading: boolean
    sidebarLiveLoadFailed: boolean
  }
  navigation: {
    visiblePinnedGroups: MomentsPinnedGroup[]
    visiblePortalUpList: MomentsPortalUpItem[]
    selectedHostMid: string
    selectedGroupId: number | null
  }
  firstNavigation?: NavigationWidget
}>()
const emit = defineEmits<{ up: [mid: string]; group: [id: number]; more: [] }>()
const { isLayoutEditing } = useLayoutEditMode()

// 相邻的导航组件共用原来的横幅，独立移动后各自在目标容器内显示。
const blocks = computed(() => {
  const result: { key: MomentsWidget; navigation?: NavigationWidget[] }[] = []
  for (const widget of props.widgets) {
    if (!isNavigationWidget(widget)) result.push({ key: widget })
    else {
      const previous = result.at(-1)?.navigation
      if (previous) previous.push(widget)
      else result.push({ key: widget, navigation: [widget] })
    }
  }
  return result
})
</script>

<template>
  <component
    :is="location === 'top' ? 'div' : 'aside'"
    :class="location === 'top' ? 'moments-top' : 'moments-sidebar'"
  >
    <template v-for="block in blocks" :key="block.key">
      <MomentsUpList
        v-if="block.navigation"
        v-bind="navigation"
        :widgets="block.navigation"
        :show-all="firstNavigation === block.key"
        :vertical="location !== 'top'"
        :is-portal-loading="isPortalLoading"
        @up="emit('up', $event)"
        @group="emit('group', $event)"
      />
      <MomentsHotSearch
        v-else-if="block.key === 'hotSearch'"
        data-layout-edit-target="moments-sidebar-hot-search"
        data-layout-settings-menu="BewlyPages"
        data-layout-settings-page="moments"
        data-layout-settings-title-key="settings.moments_show_hot_search"
      />
      <div
        v-else-if="isPortalLoading && !isLayoutEditing"
        class="moments-sidebar-skeleton"
        aria-hidden="true"
      >
        <div v-if="block.key === 'user'" class="moments-sidebar-skeleton__profile">
          <span class="moments-sidebar-skeleton__avatar moments-skeleton-block" />
          <span class="moments-sidebar-skeleton__name moments-skeleton-block" />
        </div>
        <div v-if="block.key === 'user'" class="moments-sidebar-skeleton__stats">
          <span v-for="index in 3" :key="index" class="moments-skeleton-block" />
        </div>
        <div
          v-if="block.key === 'publish'"
          class="moments-sidebar-skeleton__button moments-skeleton-block"
        />
        <div v-if="block.key === 'live'" class="moments-sidebar-skeleton__live">
          <span v-for="index in 3" :key="index" class="moments-skeleton-block" />
        </div>
      </div>
      <MomentsUserCard v-else-if="block.key === 'user'" :portal-user="portalUser" />
      <MomentsPublish v-else-if="block.key === 'publish'" />
      <MomentsLive
        v-else-if="block.key === 'live'"
        v-bind="live"
        :horizontal="location === 'top'"
        @more="emit('more')"
      />
    </template>
  </component>
</template>

<style scoped lang="scss">
.moments-top {
  display: flex;
  flex-direction: column;
  gap: var(--moments-row-gap);
  padding-bottom: var(--moments-row-gap);
  min-width: 0;
}
.moments-sidebar {
  position: sticky;
  top: calc(var(--bew-top-bar-height, 64px) + var(--bew-space-3));
  z-index: 7;
  display: flex;
  width: 100%;
  max-width: 100%;
  flex-direction: column;
  gap: var(--moments-widget-gap);
  min-width: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  // 少量直播按内容收缩，仅以实际顶部位置到视口底部的剩余空间作为高度上限。
  max-height: calc(
    100dvh - max(var(--moments-sidebar-top), var(--bew-top-bar-height, 64px) + var(--bew-space-3)) -
      var(--bew-space-3)
  );
}
.moments-sidebar > :not(.moments-live-card) {
  flex-shrink: 0;
}
.moments-sidebar-skeleton {
  padding: var(--bew-space-4);
  overflow: hidden;
  border: 0;
  border-radius: var(--bew-panel-radius);
  background: var(--bew-elevated);
  box-shadow: none;
}
.moments-sidebar-skeleton__profile {
  display: flex;
  align-items: center;
  gap: var(--bew-space-3);
}
.moments-sidebar-skeleton__avatar {
  width: 58px;
  height: 58px;
  border-radius: 50%;
}
.moments-sidebar-skeleton__name {
  width: 104px;
  height: var(--bew-line-height-control);
  border-radius: var(--bew-radius-half);
}
.moments-sidebar-skeleton__stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--bew-space-4);
  margin-top: var(--bew-space-5);
}
.moments-sidebar-skeleton__stats > span {
  height: 34px;
  border-radius: var(--bew-radius-md);
}
.moments-sidebar-skeleton__button {
  display: block;
  height: 44px;
  border-radius: var(--bew-radius-lg);
}
.moments-sidebar-skeleton__live {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-1);
}
.moments-top .moments-sidebar-skeleton__live {
  flex-direction: row;
  > span {
    flex: 1;
  }
}
/* 与 .moments-live-card__list > a 的尺寸和圆角一致，加载完成后不跳动。 */
.moments-sidebar-skeleton__live > span {
  height: 72px;
  border-radius: var(--bew-interactive-radius);
}
</style>
