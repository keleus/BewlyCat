<script setup lang="ts">
import { useEventListener } from '@vueuse/core'

import { useBewlyApp } from '~/composables/useAppProvider'
import { useDark } from '~/composables/useDark'
import {
  IFRAME_DARK_MODE_CHANGE,
  IFRAME_SCROLLBAR_GUTTER_CHANGE,
  IFRAME_TOP_BAR_CHANGE,
} from '~/constants/globalEvents'
import { settings } from '~/logic'
import { visualSettings } from '~/logic/appearance'
import { shouldShowOriginalBilibiliTopBar } from '~/utils/bilibiliTopBar'
import { releaseIframeMedia } from '~/utils/iframe'

const props = defineProps<{
  url: string
}>()
const emit = defineEmits<{
  scroll: [scrollTop: number]
  scrollbarGutter: [width: number]
}>()
const { reachTop, scrollTop } = useBewlyApp()
const { isDark } = useDark()
const headerShow = ref(false)
const iframeRef = ref<HTMLIFrameElement | null>(null)
let isDisposed = false
let showLoadingTimeout: ReturnType<typeof setTimeout> | undefined
let initialThemeTimeout: ReturnType<typeof setTimeout> | undefined

const showLoading = ref<boolean>(false)
const iframeScrollCleanupFns = ref<Array<() => void>>([])
const iframeScrollSyncFailed = ref(false)

// 原版页面的滚动条位于 iframe 右缘，由 iframe 内的内容脚本报告其占位宽度。
useEventListener(window, 'message', (event: MessageEvent) => {
  if (
    event.source !== iframeRef.value?.contentWindow ||
    event.data?.type !== IFRAME_SCROLLBAR_GUTTER_CHANGE
  )
    return
  const width = Number(event.data.width)
  if (Number.isFinite(width)) emit('scrollbarGutter', Math.min(Math.max(width, 0), 32))
})

function cleanupIframeScrollSync() {
  for (const stop of iframeScrollCleanupFns.value) stop()
  iframeScrollCleanupFns.value = []
}

function updateReachTopFromIframe() {
  if (iframeScrollSyncFailed.value) return

  const iframeWindow = iframeRef.value?.contentWindow
  if (!iframeWindow) return

  try {
    const doc = iframeWindow.document
    const scrollElement = doc?.scrollingElement ?? doc?.documentElement ?? doc?.body
    const iframeScrollTop = scrollElement?.scrollTop ?? iframeWindow.scrollY ?? 0
    scrollTop.value = iframeScrollTop
    reachTop.value = iframeScrollTop <= 0
    // 原版页面的滚动发生在 iframe 内，需要交给外层顶栏处理自动隐藏。
    emit('scroll', iframeScrollTop)
  } catch (error) {
    if (!iframeScrollSyncFailed.value) {
      iframeScrollSyncFailed.value = true
      if (import.meta.env.DEV) console.warn('Failed to sync reachTop from iframe scroll:', error)
    }
    reachTop.value = false
    cleanupIframeScrollSync()
  }
}

function setupIframeScrollSync() {
  const iframeWindow = iframeRef.value?.contentWindow
  if (!iframeWindow) return

  iframeScrollSyncFailed.value = false
  cleanupIframeScrollSync()

  if (!canAccessIframeDocument(iframeWindow)) {
    iframeScrollSyncFailed.value = true
    reachTop.value = false
    return
  }

  updateReachTopFromIframe()

  const handleScroll = () => updateReachTopFromIframe()
  iframeWindow.addEventListener('scroll', handleScroll, { passive: true })
  iframeScrollCleanupFns.value.push(() => iframeWindow.removeEventListener('scroll', handleScroll))

  const doc = iframeWindow.document
  const scrollTarget = doc?.scrollingElement ?? doc?.documentElement ?? doc?.body
  if (scrollTarget) {
    scrollTarget.addEventListener('scroll', handleScroll, { passive: true })
    iframeScrollCleanupFns.value.push(() =>
      scrollTarget.removeEventListener('scroll', handleScroll),
    )
  }
}

function canAccessIframeDocument(iframeWindow: Window): boolean {
  try {
    void iframeWindow.document?.documentElement
    return true
  } catch {
    return false
  }
}

function syncIframeTopBarVisibility() {
  const iframeWindow = iframeRef.value?.contentWindow
  if (!iframeWindow) return

  const useOriginalBilibiliTopBar = settings.value.useOriginalBilibiliTopBar
  const enableTopBar = settings.value.enableTopBar
  const enableTopBarModule = settings.value.enableTopBarModule
  const showOriginal = shouldShowOriginalBilibiliTopBar(
    enableTopBarModule,
    enableTopBar,
    useOriginalBilibiliTopBar,
  )

  // 同源时直接同步类名，避免 iframe 消息监听器尚未就绪时短暂显示原版顶栏
  try {
    iframeWindow.document.documentElement.classList.toggle(
      'remove-top-bar',
      enableTopBarModule && !showOriginal,
    )
    iframeWindow.document.documentElement.classList.toggle(
      'remove-custom-navbar',
      enableTopBarModule && enableTopBar,
    )
  } catch {
    // 跨域页面继续使用 postMessage 同步
  }

  try {
    iframeWindow.postMessage(
      {
        type: IFRAME_TOP_BAR_CHANGE,
        useOriginalBilibiliTopBar,
        enableTopBar,
        enableTopBarModule,
      },
      '*',
    )
  } catch (error) {
    console.warn('Failed to send top bar change message to iframe:', error)
  }
}

watch(
  () => isDark.value,
  (newValue) => {
    if (iframeRef.value?.contentWindow) {
      try {
        iframeRef.value.contentWindow.postMessage(
          {
            type: IFRAME_DARK_MODE_CHANGE,
            isDark: newValue,
          },
          '*',
        )
      } catch (error) {
        console.warn('Failed to send dark mode change message to iframe:', error)
      }
    }
  },
)

watch(
  [
    () => settings.value.useOriginalBilibiliTopBar,
    () => settings.value.enableTopBar,
    () => settings.value.enableTopBarModule,
  ],
  () => {
    syncIframeTopBarVisibility()
  },
  { immediate: true },
)

// 监听深色模式基准颜色变化
watch(
  () => visualSettings.darkModeBaseColor,
  (newColor) => {
    if (iframeRef.value?.contentWindow && isDark.value) {
      try {
        iframeRef.value.contentWindow.postMessage(
          {
            type: IFRAME_DARK_MODE_CHANGE,
            isDark: isDark.value,
            darkModeBaseColor: newColor,
          },
          '*',
        )
      } catch (error) {
        console.warn('Failed to send dark mode base color change message to iframe:', error)
      }
    }
  },
)

function clearIframeTimers() {
  clearTimeout(showLoadingTimeout)
  clearTimeout(initialThemeTimeout)
  showLoadingTimeout = undefined
  initialThemeTimeout = undefined
}

function startNavigation() {
  clearIframeTimers()
  cleanupIframeScrollSync()
  showLoading.value = false
  // Only show loading after 1.5 seconds to avoid flashing on fast navigation.
  showLoadingTimeout = setTimeout(() => {
    showLoadingTimeout = undefined
    showLoading.value = true
  }, 1500)
}

// 处理iframe加载完成事件
function handleIframeLoad() {
  if (isDisposed) return

  // 清除loading状态
  clearIframeTimers()
  showLoading.value = false

  setupIframeScrollSync()
  syncIframeTopBarVisibility()

  // 当iframe加载完成后，发送当前的黑暗模式状态（仅在跨域时需要）
  if (iframeRef.value?.contentWindow) {
    initialThemeTimeout = setTimeout(() => {
      initialThemeTimeout = undefined
      try {
        iframeRef.value?.contentWindow?.postMessage(
          {
            type: IFRAME_DARK_MODE_CHANGE,
            isDark: isDark.value,
            darkModeBaseColor: visualSettings.darkModeBaseColor,
          },
          '*',
        )
        syncIframeTopBarVisibility()
      } catch (error) {
        console.warn('Failed to send initial dark mode state to iframe:', error)
      }
    }, 100) // 减少延迟，因为iframe已经触发了load事件
  }
}

watch(() => props.url, startNavigation)

onMounted(() => {
  startNavigation()

  nextTick(() => {
    if (!isDisposed) iframeRef.value?.focus()
  })
})

onBeforeUnmount(() => {
  isDisposed = true
  clearIframeTimers()
  cleanupIframeScrollSync()
  scrollTop.value = 0
  reachTop.value = true
  // Do not await nextTick: Vue clears template refs during unmount.
  releaseIframeMedia(iframeRef.value)
})

function handleBackToTop() {
  if (iframeRef.value) {
    iframeRef.value.contentWindow?.scrollTo({ top: 0, behavior: 'smooth' })
  }
}

function handleRefresh() {
  if (iframeRef.value) {
    startNavigation()
    iframeRef.value.contentWindow?.location.reload()
  }
}

defineExpose({
  handleBackToTop,
  handleRefresh,
})
</script>

<template>
  <div pos="relative top-0 left-0" of-hidden w-full h-full>
    <Transition name="fade">
      <Loading v-if="showLoading" w-full h-full pos="absolute top-0 left-0" />
    </Transition>
    <!-- Iframe -->
    <iframe
      ref="iframeRef"
      :src="props.url"
      sandbox="allow-same-origin allow-scripts allow-popups allow-forms allow-top-navigation"
      :style="{
        bottom: headerShow ? `var(--bew-top-bar-height)` : '0',
      }"
      frameborder="0"
      pointer-events-auto
      pos="absolute left-0"
      w-inherit
      h-inherit
      @load="handleIframeLoad"
    />
  </div>
</template>
