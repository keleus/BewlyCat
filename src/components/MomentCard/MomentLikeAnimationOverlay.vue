<script setup lang="ts">
import { onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'

import { useBewlyApp } from '~/composables/useAppProvider'
import { settings } from '~/logic'
import { normalizeMomentLikeAnimationUrl } from '~/utils/momentLikeAnimationUrl'

interface ActiveLikeAnimation {
  id: number
  momentId: string
  url: string
  anchor: HTMLElement
  elevated: boolean
  size: number
  x: number
  y: number
  canvas: HTMLCanvasElement | null
  loadController: AbortController
  cancel: (() => void) | null
  disposed: boolean
}

const MAX_CONCURRENT_ANIMATIONS = 3
const CARD_ANIMATION_SIZE = 72
const DIALOG_ANIMATION_SIZE = 64

const { mainAppRef } = useBewlyApp()
const activeAnimations = shallowRef<ActiveLikeAnimation[]>([])
let nextAnimationUid = 0
let disposed = false

function prefersReducedMotion(): boolean {
  try {
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  } catch {
    return false
  }
}

function computeAnchorCoords(anchor: HTMLElement, size: number) {
  if (!anchor.isConnected) return null
  const rect = anchor.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  if (
    rect.bottom < 0 ||
    rect.top > window.innerHeight ||
    rect.right < 0 ||
    rect.left > window.innerWidth
  ) {
    return null
  }
  const iconEl = anchor.querySelector<HTMLElement>('[class*="i-tabler"], .bew-control-icon')
  const targetRect = iconEl?.isConnected ? iconEl.getBoundingClientRect() : rect
  const centerX =
    targetRect.width > 0 ? targetRect.left + targetRect.width / 2 : rect.left + rect.width / 2
  const centerY =
    targetRect.height > 0 ? targetRect.top + targetRect.height / 2 : rect.top + rect.height / 2
  return {
    x: Math.round(centerX - size / 2),
    y: Math.round(centerY - size / 2 - 4),
  }
}

function removeAnimation(target: ActiveLikeAnimation) {
  target.disposed = true
  target.loadController.abort()
  const cancel = target.cancel
  target.cancel = null
  cancel?.()
  if (activeAnimations.value.includes(target)) {
    activeAnimations.value = activeAnimations.value.filter((item) => item !== target)
  }
}

function cancel(momentId?: string) {
  for (const item of activeAnimations.value) {
    if (!momentId || item.momentId === momentId) removeAnimation(item)
  }
}

function cancelAll() {
  cancel()
}

function handleVisibilityChange() {
  if (document.hidden) cancelAll()
}

watch(
  () => settings.value.momentsEnableLikeAnimation,
  (enabled) => {
    if (!enabled) cancelAll()
  },
)

async function play(params: {
  momentId: string
  url?: string
  anchor: HTMLElement | null
  elevated?: boolean
}) {
  if (disposed || document.hidden || !settings.value.momentsEnableLikeAnimation) return
  if (prefersReducedMotion()) return

  const normalizedUrl = normalizeMomentLikeAnimationUrl(params.url)
  if (!normalizedUrl || !params.anchor?.isConnected) return
  if (params.anchor.dataset.momentId && params.anchor.dataset.momentId !== params.momentId) return

  const size = params.elevated ? DIALOG_ANIMATION_SIZE : CARD_ANIMATION_SIZE
  const initialCoords = computeAnchorCoords(params.anchor, size)
  if (!initialCoords) return

  // 同一动态重复触发时替换旧动效；总量限制为 3，防止无界画布堆积。
  cancel(params.momentId)
  while (activeAnimations.value.length >= MAX_CONCURRENT_ANIMATIONS) {
    removeAnimation(activeAnimations.value[0])
  }

  const entry: ActiveLikeAnimation = {
    id: ++nextAnimationUid,
    momentId: params.momentId,
    url: normalizedUrl,
    anchor: params.anchor,
    elevated: Boolean(params.elevated),
    size,
    x: initialCoords.x,
    y: initialCoords.y,
    canvas: null,
    loadController: new AbortController(),
    cancel: null,
    disposed: false,
  }
  activeAnimations.value = [...activeAnimations.value, entry]

  let releaseAsset: (() => void) | null = null
  try {
    const { loadSvgaAsset, playSvgaOnce } = await import('~/utils/svgaPlayer')
    if (entry.disposed || disposed || document.hidden || !entry.anchor.isConnected) {
      removeAnimation(entry)
      return
    }

    const asset = await loadSvgaAsset(normalizedUrl, { signal: entry.loadController.signal })
    releaseAsset = asset.release
    if (
      entry.disposed ||
      disposed ||
      document.hidden ||
      !entry.anchor.isConnected ||
      (entry.anchor.dataset.momentId && entry.anchor.dataset.momentId !== entry.momentId) ||
      !settings.value.momentsEnableLikeAnimation ||
      prefersReducedMotion()
    ) {
      removeAnimation(entry)
      return
    }

    // 等待 Teleport 画布完成挂载。
    if (!entry.canvas) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    }
    if (entry.disposed || disposed || !entry.canvas || !entry.anchor.isConnected) {
      removeAnimation(entry)
      return
    }

    const canvas = entry.canvas
    const handle = playSvgaOnce(canvas, asset, {
      displaySize: entry.size,
      beforeFrame: () => {
        if (
          entry.disposed ||
          disposed ||
          document.hidden ||
          (entry.anchor.dataset.momentId && entry.anchor.dataset.momentId !== entry.momentId) ||
          !settings.value.momentsEnableLikeAnimation ||
          prefersReducedMotion()
        )
          return false
        const coords = computeAnchorCoords(entry.anchor, entry.size)
        if (!coords) return false
        if (coords.x !== entry.x || coords.y !== entry.y) {
          entry.x = coords.x
          entry.y = coords.y
          canvas.style.transform = `translate3d(${coords.x}px, ${coords.y}px, 0)`
        }
        return true
      },
    })
    entry.cancel = handle.cancel
    await handle.finished
  } catch {
    // 动效加载、解码或播放失败静默降级，不阻塞点赞。
  } finally {
    releaseAsset?.()
    removeAnimation(entry)
  }
}

function bindCanvas(el: Element | null, entry: ActiveLikeAnimation) {
  entry.canvas = el instanceof HTMLCanvasElement ? el : null
}

onMounted(() => {
  document.addEventListener('visibilitychange', handleVisibilityChange)
})

onBeforeUnmount(() => {
  disposed = true
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  cancelAll()
})

defineExpose({ play, cancel, cancelAll })
</script>

<template>
  <Teleport v-if="mainAppRef && activeAnimations.length" :to="mainAppRef">
    <canvas
      v-for="item in activeAnimations"
      :key="item.id"
      :ref="(el) => bindCanvas(el as Element | null, item)"
      aria-hidden="true"
      class="moment-like-animation-canvas"
      :class="{ 'is-elevated': item.elevated }"
      :style="{
        width: `${item.size}px`,
        height: `${item.size}px`,
        transform: `translate3d(${item.x}px, ${item.y}px, 0)`,
      }"
    />
  </Teleport>
</template>

<style scoped lang="scss">
.moment-like-animation-canvas {
  position: fixed;
  top: 0;
  left: 0;
  z-index: calc(var(--bew-z-dialog) - 1);
  display: block;
  pointer-events: none;
  will-change: transform;
}

.moment-like-animation-canvas.is-elevated {
  z-index: calc(var(--bew-z-dialog) + 1);
}
</style>
