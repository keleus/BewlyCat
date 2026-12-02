<script lang="ts">
// Only strings are retained. Image/DOM/bitmap objects must not be kept alive.
const MAX_REMEMBERED_PICTURES = 240
const loadedPictureSources = new Set<string>()

function hasLoadedPicture(src: string): boolean {
  if (!src || !loadedPictureSources.has(src)) return false

  // Refresh insertion order so recently reused covers are evicted later.
  loadedPictureSources.delete(src)
  loadedPictureSources.add(src)
  return true
}

function rememberLoadedPicture(src: string) {
  if (!src) return

  loadedPictureSources.delete(src)
  loadedPictureSources.add(src)

  while (loadedPictureSources.size > MAX_REMEMBERED_PICTURES) {
    const oldestSource = loadedPictureSources.values().next().value
    if (!oldestSource) break
    loadedPictureSources.delete(oldestSource)
  }
}

function forgetLoadedPicture(src: string) {
  if (src) loadedPictureSources.delete(src)
}
</script>

<script setup lang="ts">
/**
 * 封面图片组件：直接依赖浏览器原生 `loading="lazy"` 与 `decoding="async"`，
 * 不再维护额外的 IntersectionObserver 与 JS 队列门控；离屏卡片的资源回收交由
 * 虚拟窗口卸载触发的 `onBeforeUnmount` / `onDeactivated` 处理。
 */

interface Props {
  src: string
  alt?: string
  loading?: 'lazy' | 'eager'
  showSkeleton?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  alt: '',
  loading: 'lazy',
  showSkeleton: true,
})

const emit = defineEmits<{
  loaded: []
  error: []
}>()

const pictureRef = ref<HTMLElement>()
const imageElRef = ref<HTMLImageElement | null>(null)
const isActive = ref(true)
const isLoaded = ref(false)
const skipRevealTransition = ref(hasLoadedPicture(props.src))
let loadGeneration = 0

function bindImageEl(el: Element | { $el?: unknown } | null) {
  const raw = el && typeof el === 'object' && '$el' in el ? el.$el : el
  imageElRef.value = raw instanceof HTMLImageElement ? raw : null
}

function detachImageElement() {
  pictureRef.value?.querySelectorAll('source').forEach((source) => source.removeAttribute('srcset'))
  const imageEl = imageElRef.value
  if (imageEl) {
    // 卸载或失活时清空真实元素属性，促使浏览器及时释放已解码位图内存。
    imageEl.removeAttribute('src')
    imageEl.removeAttribute('srcset')
  }
}

function markLoaded(instant = false) {
  if (!isActive.value || isLoaded.value) return
  if (instant) skipRevealTransition.value = true
  rememberLoadedPicture(props.src)
  isLoaded.value = true
  emit('loaded')
}

function checkAlreadyCompleted() {
  const image = imageElRef.value
  if (!image || !props.src) return
  // 仅读取 complete / naturalWidth，不触发未进入原生懒加载范围的图片提前请求。
  if (image.complete && image.naturalWidth > 0) {
    markLoaded(true)
  }
}

function handleImageLoad(event: Event) {
  const image = event.currentTarget
  if (!(image instanceof HTMLImageElement) || image !== imageElRef.value) return
  if (image.naturalWidth <= 0) return

  // decoding="async" 下 load 早于位图异步解码完成触发；先等 decode() 就绪再淡入，避免封面闪白或跳帧。
  const generation = ++loadGeneration
  if (typeof image.decode === 'function') {
    void image
      .decode()
      .catch(() => {})
      .finally(() => {
        if (!isActive.value || generation !== loadGeneration || imageElRef.value !== image) return
        markLoaded(false)
      })
    return
  }

  markLoaded(false)
}

function handleImageError(event: Event) {
  const image = event.currentTarget
  if (!(image instanceof HTMLImageElement) || image !== imageElRef.value) return
  loadGeneration++
  isLoaded.value = false
  emit('error')
}

watch(
  () => props.src,
  (newSrc, oldSrc) => {
    loadGeneration++
    if (oldSrc && oldSrc !== newSrc) forgetLoadedPicture(oldSrc)
    skipRevealTransition.value = hasLoadedPicture(newSrc)
    isLoaded.value = false
    if (isActive.value && newSrc) void nextTick(checkAlreadyCompleted)
  },
)

onMounted(() => {
  checkAlreadyCompleted()
})

onActivated(() => {
  loadGeneration++
  isActive.value = true
  skipRevealTransition.value = hasLoadedPicture(props.src)
  isLoaded.value = false
  if (props.src) void nextTick(checkAlreadyCompleted)
})

onDeactivated(() => {
  loadGeneration++
  isActive.value = false
  detachImageElement()
  isLoaded.value = false
})

onBeforeUnmount(() => {
  loadGeneration++
  isActive.value = false
  detachImageElement()
})
</script>

<template>
  <picture
    ref="pictureRef"
    w-full
    max-w-full
    align-middle
    rounded="$bew-radius"
    style="
      aspect-ratio: 16 / 9;
      display: block;
      position: relative;
      overflow: hidden;
      contain: layout style;
    "
    :style="{ backgroundColor: showSkeleton ? 'var(--bew-skeleton)' : undefined }"
  >
    <template v-if="isActive && src">
      <source :srcset="`${src}.avif`" type="image/avif" />
      <source :srcset="`${src}.webp`" type="image/webp" />
      <img
        :ref="bindImageEl"
        :src="src"
        :alt="alt"
        :loading="loading"
        decoding="async"
        block
        w-full
        h-full
        rounded-inherit
        style="aspect-ratio: 16 / 9; object-fit: cover; object-position: center"
        :style="{ opacity: isLoaded ? 1 : 0 }"
        class="image-transition"
        :class="{ 'image-transition--instant': skipRevealTransition }"
        @load="handleImageLoad"
        @error="handleImageError"
      />
    </template>
  </picture>
</template>

<style scoped>
.image-transition {
  position: relative;
  z-index: 1;
  transition: opacity 0.28s ease-out;
}

.image-transition--instant {
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  .image-transition {
    transition: none;
  }
}
</style>
