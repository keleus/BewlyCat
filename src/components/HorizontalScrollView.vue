<script setup lang="ts">
import type { Ref } from 'vue'

import { settings } from '~/logic'

const scrollListWrap = ref<HTMLElement>() as Ref<HTMLElement | undefined>
// const showLeftMask = ref<boolean>(false)
// const showRightMask = ref<boolean>(false)
const showScrollMask = ref<boolean>(true)
let targetScrollLeft = 0
let scrollAnimationFrame: number | null = null
let lastFrameTime = 0

function cancelSmoothScroll() {
  if (scrollAnimationFrame !== null) {
    cancelAnimationFrame(scrollAnimationFrame)
    scrollAnimationFrame = null
  }
  lastFrameTime = 0
}

function stepSmoothScroll(now: number) {
  const container = scrollListWrap.value
  if (!container) {
    cancelSmoothScroll()
    return
  }

  const dt = lastFrameTime > 0 ? Math.min((now - lastFrameTime) / 1000, 0.05) : 1 / 60
  lastFrameTime = now

  const remaining = targetScrollLeft - container.scrollLeft
  if (Math.abs(remaining) <= 0.5) {
    container.scrollLeft = targetScrollLeft
    cancelSmoothScroll()
    return
  }

  // 与刷新率无关的指数缓动，避免滚轮步进直接跳变带来的顿挫感
  const factor = 1 - Math.exp(-dt * 16)
  container.scrollLeft += remaining * factor
  scrollAnimationFrame = requestAnimationFrame(stepSmoothScroll)
}

function normalizeWheelDeltaY(event: WheelEvent, container: HTMLElement): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY * 40
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return event.deltaY * container.clientWidth
  return event.deltaY
}

watch(
  [() => settings.value.enableHorizontalScrolling, scrollListWrap],
  ([enableHorizontalScrolling, container], _, onCleanup) => {
    if (!container || !enableHorizontalScrolling) {
      cancelSmoothScroll()
      return
    }

    container.addEventListener('wheel', handleMouseScroll, { passive: false })
    onCleanup(() => {
      container.removeEventListener('wheel', handleMouseScroll)
      cancelSmoothScroll()
    })
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  cancelSmoothScroll()
})

function handleMouseScroll(event: WheelEvent) {
  const container = scrollListWrap.value
  if (!container) return

  // 触控板原生横向滑动与 Shift+滚轮直接交由浏览器原生合成滚动
  if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
    cancelSmoothScroll()
    return
  }

  const maxScrollLeft = container.scrollWidth - container.clientWidth
  if (maxScrollLeft <= 0) return

  const delta = normalizeWheelDeltaY(event, container)
  if (delta === 0) return

  const baseScrollLeft = scrollAnimationFrame !== null ? targetScrollLeft : container.scrollLeft
  const nextTarget = Math.min(maxScrollLeft, Math.max(0, baseScrollLeft + delta))
  // 到达首尾边界且继续向外滚时放行，避免吞掉外层页面纵向滚动
  if (nextTarget === baseScrollLeft) return

  event.preventDefault()

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    cancelSmoothScroll()
    container.scrollLeft = nextTarget
    return
  }

  targetScrollLeft = nextTarget
  if (scrollAnimationFrame === null) {
    lastFrameTime = 0
    scrollAnimationFrame = requestAnimationFrame(stepSmoothScroll)
  }
}
</script>

<template>
  <div relative>
    <!-- <transition name="fade">
      <div
        v-show="showLeftMask"
        h-full
        w-80px
        absolute
        z-1
        style="mask-image: linear-gradient(to left, transparent, black); mask-mode: alpha;"
      />
    </transition>
    <transition name="fade">
      <div
        v-show="showRightMask"
        h-full
        w-80px
        pos="absolute right-0"
        z-1
        style="
          background: linear-gradient(to right, transparent, var(--bew-bg));
        "
      />
    </transition> -->

    <div
      ref="scrollListWrap"
      w="[calc(100%+80px)]"
      h="[calc(100%+40px)]"
      m="x--40px y--20px"
      p="x-40px y-20px"
      overflow-x-scroll
      overflow-y-hidden
      relative
      :class="{ 'scroll-mask': showScrollMask }"
    >
      <slot />
    </div>
  </div>
</template>

<style lang="scss" scoped>
.scroll-mask {
  mask-image: linear-gradient(
    to right,
    transparent 0,
    black 40px,
    black calc(100% - 40px),
    transparent 100%
  );
  -webkit-mask-image: linear-gradient(
    to right,
    transparent 0,
    black 40px,
    black calc(100% - 40px),
    transparent 100%
  );
}
</style>
