<script setup lang="ts">
import type { ComputedRef, CSSProperties } from 'vue'

import { useDark } from '~/composables/useDark'
import { AppPage } from '~/enums/appEnums'
import { settings } from '~/logic'
import {
  extractWallpaperId,
  hasLocalWallpaper,
  localWallpapersIndexLoaded,
} from '~/utils/localWallpaper'
import { hexToHSL } from '~/utils/main'
import { normalizeThemeColor } from '~/utils/themeColor'
import { acquireWallpaperSource } from '~/utils/wallpaper'
import { cleanupExpiredCache } from '~/utils/wallpaperCache'

const props = defineProps<{ activatedPage: AppPage }>()
const emit = defineEmits<{
  wallpaperReady: [ready: boolean]
  wallpaperFailed: [failed: boolean]
}>()

const { isDark } = useDark()

// 组件挂载时清理过期缓存
onMounted(() => {
  void cleanupExpiredCache()
})

const localIndexReady = ref(false)
void localWallpapersIndexLoaded.then(() => {
  localIndexReady.value = true
})

function waitForWallpaperDecode(url: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      resolve()
      return
    }

    const image = new Image()
    let settled = false
    let decoding = false

    const cleanup = () => {
      image.onload = null
      image.onerror = null
      signal.removeEventListener('abort', handleAbort)
      image.removeAttribute('src')
    }
    function handleAbort() {
      if (settled) return

      settled = true
      cleanup()
      resolve()
    }
    const handleLoad = async () => {
      if (settled || decoding) return

      decoding = true
      try {
        await image.decode()
      } catch {
        // load 已成功时仍允许展示；部分浏览器会对已解码图片拒绝重复 decode。
      }
      if (settled) return

      settled = true
      cleanup()
      resolve()
    }
    const handleError = () => {
      if (settled) return

      settled = true
      cleanup()
      reject(new Error('Failed to load wallpaper'))
    }

    image.decoding = 'async'
    image.onload = () => void handleLoad()
    image.onerror = handleError
    signal.addEventListener('abort', handleAbort, { once: true })
    image.src = url

    // data URL / Blob URL 或内存缓存可能在监听器注册后已经完成加载。
    if (image.complete) {
      if (image.naturalWidth > 0) void handleLoad()
      else handleError()
    }
  })
}

function useResolvedWallpaper(sourceUrl: ComputedRef<string>, cacheTime: ComputedRef<number>) {
  const resolved = ref('')
  const settled = ref(false)
  const failedSource = ref('')
  let activeRelease: (() => void) | null = null

  const commitResolved = (nextUrl: string, nextRelease: (() => void) | null, failedUrl = '') => {
    const previousRelease = activeRelease
    activeRelease = nextRelease
    resolved.value = nextUrl
    failedSource.value = failedUrl
    settled.value = true
    if (previousRelease && previousRelease !== nextRelease) {
      previousRelease()
    }
  }

  onBeforeUnmount(() => {
    const previousRelease = activeRelease
    activeRelease = null
    previousRelease?.()
  })

  const localWallpaperAvailability = computed(() => {
    const id = extractWallpaperId(sourceUrl.value)
    if (!id || !localIndexReady.value) return true
    return hasLocalWallpaper(id)
  })

  // 逐项监听壁纸来源和缓存时间，避免无关设置触发大图重复加载、解码。
  watch(
    [sourceUrl, cacheTime, localWallpaperAvailability],
    ([originalUrl, newCacheTime, isAvailable], oldValue, onCleanup) => {
      const controller = new AbortController()
      onCleanup(() => controller.abort())

      // 仅在同一壁纸来源的缓存时间改变时清理对应缓存条目，避免跨页切换误清理。
      if (oldValue && newCacheTime !== oldValue[1] && originalUrl === oldValue[0]) {
        void cleanupExpiredCache(newCacheTime, originalUrl || undefined)
      }

      if (!originalUrl) {
        commitResolved('', null)
        return
      }

      if (!isAvailable) {
        commitResolved('', null, originalUrl)
        return
      }

      failedSource.value = ''
      settled.value = false

      void (async () => {
        const handle = await acquireWallpaperSource(originalUrl, newCacheTime)
        if (controller.signal.aborted) {
          handle.release()
          return
        }

        if (!handle.url) {
          handle.release()
          commitResolved('', null, originalUrl)
          return
        }

        try {
          await waitForWallpaperDecode(handle.url, controller.signal)
          if (controller.signal.aborted) {
            handle.release()
            return
          }
          commitResolved(handle.url, handle.release)
        } catch {
          handle.release()
          if (controller.signal.aborted) return

          // 若页面 CSP 等环境限制导致 Blob URL 无法加载，降级回原始 data URL 重试。
          if (handle.isObjectUrl && handle.fallbackUrl) {
            try {
              await waitForWallpaperDecode(handle.fallbackUrl, controller.signal)
              if (!controller.signal.aborted) {
                commitResolved(handle.fallbackUrl, null)
                return
              }
            } catch {
              // Blob URL 与降级 data URL 均加载失败，回退至纯底色。
            }
          }

          if (!controller.signal.aborted) commitResolved('', null, originalUrl)
        }
      })()
    },
    { immediate: true },
  )

  const failed = computed(() => Boolean(sourceUrl.value) && failedSource.value === sourceUrl.value)

  return { resolved, settled, failed }
}

const isSearchWallpaperActive = computed(
  () => props.activatedPage === AppPage.Search && settings.value.individuallySetSearchPageWallpaper,
)

const activeCacheTime = computed(() =>
  isSearchWallpaperActive.value
    ? settings.value.searchPageWallpaperCacheTime
    : settings.value.wallpaperCacheTime,
)

const activeLightWallpaperConfigured = computed(() =>
  (isSearchWallpaperActive.value
    ? settings.value.searchPageWallpaper
    : settings.value.wallpaper
  ).trim(),
)

const isSeparateDarkWallpaperEnabled = computed(() =>
  isSearchWallpaperActive.value
    ? settings.value.searchPageIndividuallySetDarkModeWallpaper
    : settings.value.individuallySetDarkModeWallpaper,
)

const rawDarkWallpaperConfigured = computed(() =>
  isSeparateDarkWallpaperEnabled.value
    ? (isSearchWallpaperActive.value
        ? settings.value.searchPageDarkModeWallpaper
        : settings.value.darkModeWallpaper
      ).trim()
    : '',
)

const hasDistinctDarkWallpaperSetting = computed(
  () =>
    isSeparateDarkWallpaperEnabled.value &&
    rawDarkWallpaperConfigured.value !== activeLightWallpaperConfigured.value,
)

const activeDarkWallpaperConfigured = computed(() =>
  hasDistinctDarkWallpaperSetting.value ? rawDarkWallpaperConfigured.value : '',
)

const isUsingDarkWallpaperSlot = computed(
  () => isDark.value && hasDistinctDarkWallpaperSetting.value,
)

// 首屏仅读取与解码当前生效页及当前主题的壁纸，避免并发解析未展示壁纸拖慢 LCP；
// 当前壁纸稳定且浏览器空闲后再预解码同页另一深浅色壁纸，确保主题切换依然同步无闪烁。
const allowAlternateThemePreload = ref(false)
let alternatePreloadIdleId: number | null = null
let alternatePreloadTimerId: ReturnType<typeof setTimeout> | null = null

function clearAlternatePreloadSchedule() {
  if (alternatePreloadIdleId !== null && typeof globalThis.cancelIdleCallback === 'function') {
    globalThis.cancelIdleCallback(alternatePreloadIdleId)
  }
  alternatePreloadIdleId = null
  if (alternatePreloadTimerId !== null) {
    globalThis.clearTimeout(alternatePreloadTimerId)
  }
  alternatePreloadTimerId = null
}

function scheduleAlternateThemePreload() {
  if (allowAlternateThemePreload.value || !hasDistinctDarkWallpaperSetting.value) return
  clearAlternatePreloadSchedule()

  if (typeof globalThis.requestIdleCallback === 'function') {
    alternatePreloadIdleId = globalThis.requestIdleCallback(
      () => {
        alternatePreloadIdleId = null
        allowAlternateThemePreload.value = true
      },
      { timeout: 2500 },
    )
  } else {
    alternatePreloadTimerId = globalThis.setTimeout(() => {
      alternatePreloadTimerId = null
      allowAlternateThemePreload.value = true
    }, 1500)
  }
}

onBeforeUnmount(clearAlternatePreloadSchedule)

watch(isSearchWallpaperActive, () => {
  allowAlternateThemePreload.value = false
  clearAlternatePreloadSchedule()
})

const lightWallpaperSource = computed(() => {
  if (!isUsingDarkWallpaperSlot.value || allowAlternateThemePreload.value) {
    return activeLightWallpaperConfigured.value
  }
  return ''
})

const darkWallpaperSource = computed(() => {
  if (isUsingDarkWallpaperSlot.value || allowAlternateThemePreload.value) {
    return activeDarkWallpaperConfigured.value
  }
  return ''
})

const {
  resolved: resolvedLightWallpaper,
  settled: lightWallpaperSettled,
  failed: lightWallpaperFailed,
} = useResolvedWallpaper(lightWallpaperSource, activeCacheTime)
const {
  resolved: resolvedDarkWallpaper,
  settled: darkWallpaperSettled,
  failed: darkWallpaperFailed,
} = useResolvedWallpaper(darkWallpaperSource, activeCacheTime)

const activeWallpaperSettled = computed(() =>
  isUsingDarkWallpaperSlot.value ? darkWallpaperSettled.value : lightWallpaperSettled.value,
)
const activeWallpaperFailed = computed(() =>
  isUsingDarkWallpaperSlot.value ? darkWallpaperFailed.value : lightWallpaperFailed.value,
)

watch(
  [activeWallpaperSettled, hasDistinctDarkWallpaperSetting],
  ([isSettled, hasDistinctDark]) => {
    if (!hasDistinctDark) {
      clearAlternatePreloadSchedule()
      return
    }
    if (isSettled) scheduleAlternateThemePreload()
  },
  { immediate: true },
)

// 计算当前页面使用的壁纸URL
const currentWallpaperUrl = computed(() =>
  isUsingDarkWallpaperSlot.value ? resolvedDarkWallpaper.value : resolvedLightWallpaper.value,
)

// 控件只在实际壁纸解码成功后使用融合底色，加载失败时仍保持普通页面的可读性。
watch(currentWallpaperUrl, (url) => emit('wallpaperReady', Boolean(url)), { immediate: true })
watch(activeWallpaperFailed, (failed) => emit('wallpaperFailed', failed), { immediate: true })
onBeforeUnmount(() => {
  emit('wallpaperReady', false)
  emit('wallpaperFailed', false)
})

const isSearchWallpaperMaskEnabled = computed(
  () =>
    (!settings.value.individuallySetSearchPageWallpaper && settings.value.enableWallpaperMasking) ||
    settings.value.searchPageEnableWallpaperMasking,
)

const isCurrentWallpaperMaskEnabled = computed(() =>
  props.activatedPage === AppPage.Search
    ? isSearchWallpaperMaskEnabled.value
    : settings.value.enableWallpaperMasking,
)

const currentWallpaperBlurIntensity = computed(() => {
  if (props.activatedPage === AppPage.Search && settings.value.individuallySetSearchPageWallpaper)
    return settings.value.searchPageWallpaperBlurIntensity

  return settings.value.wallpaperBlurIntensity
})

const effectiveWallpaperBlurIntensity = computed(() => {
  if (!currentWallpaperUrl.value || !isCurrentWallpaperMaskEnabled.value) return 0
  const intensity = currentWallpaperBlurIntensity.value
  return Number.isFinite(intensity) && intensity > 0 ? intensity : 0
})

const wallpaperImageStyle = computed((): CSSProperties => {
  const url = currentWallpaperUrl.value
  const blurIntensity = effectiveWallpaperBlurIntensity.value
  // 将模糊直接施加在静态壁纸层而非全屏 backdrop-filter，避免每帧滚动触发全屏背景回读合成；
  // 按 3σ（3 倍模糊半径，覆盖 >99.8% 高斯核权重）向外扩展并由外层 overflow: hidden 裁切，防止四周边缘漏底色。
  const bleed = blurIntensity > 0 ? Math.ceil(blurIntensity * 3) : 0

  return {
    inset: bleed > 0 ? `-${bleed}px` : '0px',
    backgroundImage: url ? `url(${JSON.stringify(url)})` : 'none',
    filter: blurIntensity > 0 ? `blur(${blurIntensity}px)` : 'none',
    transform: blurIntensity > 0 ? 'translateZ(0)' : undefined,
  }
})

const wallpaperMaskStyle = computed((): CSSProperties => ({
  visibility: currentWallpaperUrl.value ? 'visible' : 'hidden',
}))

const themeColorHsl = computed(() => {
  return hexToHSL(normalizeThemeColor(settings.value.themeColor))
    .replace('hsl(', '')
    .replace(')', '')
})
const themeColorHue = computed((): number => {
  return Number(themeColorHsl.value.split(',')[0]) || 0
})
const themeColorSaturation = computed((): number => {
  return Number(themeColorHsl.value.split(',')[1]?.replace('%', '')) || 0
})
const themeColorLightness = computed((): number => {
  return Number(themeColorHsl.value.split(',')[2]?.replace('%', '')) || 0
})
const themeColorLinearGradientBackground = computed((): string => {
  return `linear-gradient(180deg, 
    transparent 0% 44%,
    hsla(${themeColorHue.value}, ${themeColorSaturation.value + 20}%, ${themeColorLightness.value}%, 0.4) 62%, 
    hsl(${themeColorHue.value}, ${themeColorSaturation.value}%, ${themeColorLightness.value}%) 80%,
    hsl(${themeColorHue.value}, ${themeColorSaturation.value}%, 100%) 100%)`
})

watch(
  () => settings.value.wallpaperMaskOpacity,
  () => {
    setAppWallpaperMaskingOpacity()
  },
)

watch(
  () => settings.value.searchPageWallpaperMaskOpacity,
  () => {
    setAppWallpaperMaskingOpacity()
  },
)

watch(
  () => settings.value.individuallySetSearchPageWallpaper,
  () => {
    setAppWallpaperMaskingOpacity()
  },
)

watch(
  () => props.activatedPage,
  (newValue, oldValue) => {
    // If u have set the `individuallySetSearchPageWallpaper`, reapply the wallpaper when the new page is search page
    // or when switching from a search page to another page, since search page has its own wallpaper.
    const isSearchPage = (page: AppPage) => page === AppPage.Search
    if (
      settings.value.individuallySetSearchPageWallpaper &&
      (isSearchPage(newValue) || isSearchPage(oldValue))
    )
      setAppWallpaperMaskingOpacity()
  },
)

function setAppWallpaperMaskingOpacity() {
  const bewlyElement = document.querySelector<HTMLElement>('#bewly')
  if (!bewlyElement) return

  const isSearchPage = props.activatedPage === AppPage.Search
  if (settings.value.individuallySetSearchPageWallpaper && isSearchPage)
    bewlyElement.style.setProperty(
      '--bew-homepage-bg-mask-opacity',
      `${settings.value.searchPageWallpaperMaskOpacity}%`,
    )
  else
    bewlyElement.style.setProperty(
      '--bew-homepage-bg-mask-opacity',
      `${settings.value.wallpaperMaskOpacity}%`,
    )
}

// setup 阶段即写入遮罩透明度，避免首帧沿用 token 的 0 默认值。
setAppWallpaperMaskingOpacity()
</script>

<template>
  <div class="app-background">
    <!-- linear gradient background -->
    <Transition name="fade">
      <div
        v-if="settings.useLinearGradientThemeColorBackground && isDark"
        :style="{
          opacity: activatedPage === AppPage.Search ? 1 : 0.4,
          background: themeColorLinearGradientBackground,
        }"
        pos="absolute top-0 left-0"
        w-full
        h-full
        z-0
        pointer-events-none
      />
    </Transition>

    <Transition name="fade">
      <div
        v-if="activatedPage === AppPage.Search"
        class="app-background-layer"
        bg="$bew-homepage-bg"
      >
        <!-- background -->
        <div
          class="app-background-wallpaper"
          bg="cover center $bew-homepage-bg"
          :style="wallpaperImageStyle"
        />
        <!-- background mask -->
        <Transition name="fade">
          <div
            v-if="isSearchWallpaperMaskEnabled"
            class="app-background-mask"
            bg="$bew-homepage-bg-mask"
            :style="wallpaperMaskStyle"
          />
        </Transition>
      </div>
      <div v-else class="app-background-layer" bg="$bew-homepage-bg">
        <!-- background -->
        <div
          class="app-background-wallpaper"
          bg="cover center $bew-homepage-bg"
          :style="wallpaperImageStyle"
        />

        <!-- background mask -->
        <Transition name="fade">
          <div
            v-if="settings.enableWallpaperMasking"
            class="app-background-mask"
            bg="$bew-homepage-bg-mask"
            :style="wallpaperMaskStyle"
          />
        </Transition>
      </div>
    </Transition>
  </div>
</template>

<style lang="scss" scoped>
.app-background {
  position: absolute;
  inset: 0;
  overflow: hidden;
  isolation: isolate;
  contain: layout paint;
}

.app-background-layer {
  position: absolute;
  inset: 0;
  overflow: hidden;
  z-index: -1;
}

.app-background-wallpaper {
  position: absolute;
  z-index: 0;
}

.app-background-mask {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
}
</style>
