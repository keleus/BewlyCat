<script setup lang="ts">
import { computed, nextTick, ref, watch, watchEffect } from 'vue'

import { useBewlyApp } from '~/composables/useAppProvider'
import type { DropdownPosition } from '~/utils/floatingMenu'
import { computeDropdownPosition } from '~/utils/floatingMenu'

interface Episode {
  id: string
  title: string
  longTitle?: string
  url?: string
  badge?: string
}

const props = defineProps<{
  episodes: Episode[]
  fallbackUrl?: string
}>()

const { mainAppRef } = useBewlyApp()

const DROPDOWN_MARGIN = 8
const DROPDOWN_MAX_HEIGHT = 400

const isOpen = ref(false)
const dropdownPosition = ref<DropdownPosition>({
  top: 0,
  left: 0,
  width: 0,
  openUp: false,
  maxHeight: DROPDOWN_MAX_HEIGHT,
})
const containerRef = ref<HTMLElement | null>(null)
const buttonRef = ref<HTMLButtonElement | null>(null)
const dropdownRef = ref<HTMLElement | null>(null)

const normalizedEpisodes = computed(() => {
  return Array.isArray(props.episodes) ? props.episodes : []
})

const hasEpisodes = computed(() => normalizedEpisodes.value.length > 0)

const defaultLabel = computed(() => {
  if (normalizedEpisodes.value.length > 0) {
    return normalizedEpisodes.value[0].title
  }
  return '选集'
})

/** 计算下拉菜单绝对位置，下方空间不足时自动向上翻转并限制最大高度 */
function calculatePosition(desiredHeight = DROPDOWN_MAX_HEIGHT) {
  if (!containerRef.value) return

  dropdownPosition.value = computeDropdownPosition(containerRef.value.getBoundingClientRect(), {
    desiredHeight,
    maxHeight: DROPDOWN_MAX_HEIGHT,
    margin: DROPDOWN_MARGIN,
  })
}

function handleWindowResize() {
  if (!isOpen.value) return
  calculatePosition(dropdownRef.value?.scrollHeight ?? DROPDOWN_MAX_HEIGHT)
}

function handleWindowKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  closeDropdown()
  buttonRef.value?.focus()
}

function toggleDropdown() {
  if (isOpen.value) {
    closeDropdown()
    return
  }

  // 先写好坐标再挂载，避免 enter 动画从 (0, 0) 飞入
  calculatePosition(DROPDOWN_MAX_HEIGHT)
  isOpen.value = true
}

function closeDropdown() {
  isOpen.value = false
}

watch(
  isOpen,
  async (visible) => {
    if (!visible) return

    await nextTick()
    if (dropdownRef.value) calculatePosition(dropdownRef.value.scrollHeight)
  },
  { flush: 'post' },
)

watchEffect((onCleanup) => {
  if (!isOpen.value) return
  window.addEventListener('resize', handleWindowResize)
  window.addEventListener('click', closeDropdown)
  window.addEventListener('keydown', handleWindowKeydown, { capture: true })
  onCleanup(() => {
    window.removeEventListener('resize', handleWindowResize)
    window.removeEventListener('click', closeDropdown)
    window.removeEventListener('keydown', handleWindowKeydown, { capture: true })
  })
})
</script>

<template>
  <div v-if="hasEpisodes" ref="containerRef" class="media-episode-select" pos="relative">
    <button
      ref="buttonRef"
      type="button"
      :aria-expanded="isOpen"
      class="select-button"
      p="x-4 y-2"
      bg="$bew-fill-1"
      rounded="$bew-interactive-radius"
      text="$bew-text-1"
      cursor="pointer"
      flex="~"
      justify="between"
      items="center"
      w="full"
      :ring="isOpen ? '2px $bew-theme-color' : ''"
      duration-300
      @click.stop="toggleDropdown"
    >
      <span truncate>{{ defaultLabel }}</span>

      <!-- arrow -->
      <div
        border="~ solid t-0 l-0 r-2 b-2"
        :border-color="isOpen ? '$bew-theme-color' : '$bew-fill-4'"
        p="3px"
        m="l-2"
        display="inline-block"
        :transform="`~ ${!isOpen ? 'rotate-45 -translate-y-1/4' : 'rotate-225 translate-y-1/4'} `"
        transition="background-color duration-200, color duration-200, box-shadow duration-200"
      />
    </button>

    <Teleport :to="mainAppRef">
      <Transition :name="dropdownPosition.openUp ? 'dropdown-up' : 'dropdown'">
        <div
          v-if="isOpen"
          ref="dropdownRef"
          class="bew-popover-surface episode-dropdown"
          :style="{
            top: `${dropdownPosition.top}px`,
            left: `${dropdownPosition.left}px`,
            width: `${dropdownPosition.width}px`,
            maxHeight: `${dropdownPosition.maxHeight}px`,
            transform: dropdownPosition.openUp
              ? `translateY(calc(-100% - ${DROPDOWN_MARGIN}px))`
              : undefined,
            marginTop: dropdownPosition.openUp ? undefined : `${DROPDOWN_MARGIN}px`,
          }"
          pos="fixed"
          p="2"
          z="10004"
          flex="~ col gap-1"
          w="full"
          overflow-y-overlay
          will-change-transform
          @click.stop
        >
          <a
            v-for="(episode, index) in normalizedEpisodes"
            :key="episode.id || index"
            :href="episode.url || fallbackUrl"
            target="_blank"
            rel="noopener"
            class="dropdown-item"
            p="x-2 y-2"
            rounded="$bew-interactive-radius"
            w="full"
            bg="hover:$bew-fill-2"
            transition="background-color duration-200, color duration-200, box-shadow duration-200"
            cursor="pointer"
            :title="episode.longTitle || episode.title"
            @click.stop="closeDropdown"
          >
            <span class="episode-title">{{ episode.title }}</span>
            <span v-if="episode.badge" class="episode-badge">{{ episode.badge }}</span>
          </a>
        </div>
      </Transition>

      <div
        v-if="isOpen"
        pos="fixed top-0 left-0"
        w-full
        h-full
        z="10003"
        @click="closeDropdown"
        @wheel="closeDropdown"
      />
    </Teleport>
  </div>
</template>

<style scoped lang="scss">
.media-episode-select {
  display: inline-block;
  margin-top: var(--bew-space-3);
}

.select-button {
  min-height: var(--bew-control-height);
  border: 1px solid transparent;
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-control);
  user-select: none;

  &:hover {
    background: var(--bew-fill-2);
  }
}

.episode-dropdown {
  overscroll-behavior: contain;
}

.dropdown-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-3);
  color: var(--bew-text-1);
  text-decoration: none;
  font-size: var(--bew-font-size-body);
  line-height: var(--bew-line-height-body);

  .episode-title {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .episode-badge {
    flex-shrink: 0;
    padding: var(--bew-space-0-5) var(--bew-space-2);
    border-radius: var(--bew-badge-radius);
    background: var(--bew-theme-color-20);
    color: var(--bew-theme-color);
    font-size: var(--bew-font-size-control);
    line-height: var(--bew-line-height-control);
  }
}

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
