import { usePreferredDark } from '@vueuse/core'
import type { ComputedRef } from 'vue'
import { effectScope } from 'vue'

import { DARK_MODE_BASE_COLOR_CHANGE, IFRAME_DARK_MODE_CHANGE } from '~/constants/globalEvents'
import { settings } from '~/logic'
import { visualSettings } from '~/logic/appearance'
import { isHomePage, isInIframe, setCookie } from '~/utils/main'
import {
  isFestivalPageUrl,
  isVideoPageGlassStyleEnabled,
  resolveVideoPageThemeOverride,
} from '~/utils/videoPageDesign'

const currentUrl = ref(typeof location === 'undefined' ? '' : location.href)
const currentMinuteOfDay = ref(getCurrentMinuteOfDay())
const iframeTheme = ref<{ isDark: boolean; baseColor?: string }>()
let isIframeThemeListenerStarted = false
let isRouteWatcherStarted = false
let isScheduleClockStarted = false
let lastThemeChangeState: boolean | undefined
let lastDarkModeBaseColor: string | undefined
let hasAppliedHostDark = false
let isBiliDarkSuppressed = false
let biliDarkObserver: MutationObserver | undefined
function removeSuppressedBiliDark() {
  if (isBiliDarkSuppressed && document.documentElement.classList.contains('bili_dark'))
    document.documentElement.classList.remove('bili_dark')
}

/**
 * 动态页等原站应用会在 created 阶段按 theme_style cookie 重新加上 bili_dark，
 * 其 `#app::after` 纹理层会盖住整页直到插件挂载（#991），因此需持续剥离。
 */
function setBiliDarkSuppressed(suppressed: boolean) {
  isBiliDarkSuppressed = suppressed
  if (!suppressed) return

  removeSuppressedBiliDark()
  if (biliDarkObserver) return

  biliDarkObserver = new MutationObserver(removeSuppressedBiliDark)
  biliDarkObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class'],
  })
}

// content script 需在 document_start 同步调用，避免等设置加载期间漏掉父窗口在 load 后发送的主题。
export function startIframeThemeListener() {
  if (isIframeThemeListenerStarted || typeof window === 'undefined' || window.parent === window)
    return

  isIframeThemeListenerStarted = true
  window.addEventListener('message', ({ source, origin, data }) => {
    if (
      source !== window.parent ||
      !/^https?:\/\/(?:[\w-]+\.)?bilibili\.com$/.test(origin) ||
      data?.type !== IFRAME_DARK_MODE_CHANGE ||
      typeof data.isDark !== 'boolean'
    ) {
      return
    }

    // 保留父窗口的有效主题，消息页 hash 路由切换时也不能退回自身的全站主题。
    // 仅在当前 iframe 文档内继承，不写入用户设置。
    iframeTheme.value = {
      isDark: data.isDark,
      baseColor:
        typeof data.darkModeBaseColor === 'string' && CSS.supports('color', data.darkModeBaseColor)
          ? data.darkModeBaseColor
          : iframeTheme.value?.baseColor,
    }
  })
}

function getCurrentMinuteOfDay(): number {
  const now = new Date()
  return now.getHours() * 60 + now.getMinutes()
}

function parseTime(value: string, fallback: number): number {
  const match = /^(\d{2}):(\d{2})$/.exec(value)
  if (!match) return fallback

  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours > 23 || minutes > 59) return fallback

  return hours * 60 + minutes
}

function isWithinLightSchedule(current: number, startTime: string, endTime: string): boolean {
  const start = parseTime(startTime, 6 * 60)
  const end = parseTime(endTime, 18 * 60)

  if (start === end) return true
  if (start < end) return current >= start && current < end
  return current >= start || current < end
}

function startScheduleClock() {
  if (isScheduleClockStarted || typeof window === 'undefined') return

  isScheduleClockStarted = true
  window.setInterval(() => {
    currentMinuteOfDay.value = getCurrentMinuteOfDay()
  }, 30_000)
}

function isBilibiliWebUrl(url: string): boolean {
  return /^https?:\/\/(?:[\w-]+\.)?bilibili\.com(?:\/|$)/.test(url)
}

function startRouteWatcher() {
  if (isRouteWatcherStarted || typeof window === 'undefined') return

  isRouteWatcherStarted = true

  const updateCurrentUrl = () => {
    if (currentUrl.value !== location.href) currentUrl.value = location.href
  }
  const scheduleUrlUpdate = () => {
    queueMicrotask(updateCurrentUrl)
  }

  window.addEventListener('pushstate', scheduleUrlUpdate)
  window.addEventListener('replacestate', scheduleUrlUpdate)
  window.addEventListener('popstate', updateCurrentUrl)
  window.addEventListener('hashchange', updateCurrentUrl)
  window.setInterval(updateCurrentUrl, 800)
}

/**
 * 设置深色模式基准颜色
 */
function setDarkModeBaseColor(color: string) {
  // 设置主文档的CSS变量（用于哔哩哔哩原站样式）
  document.documentElement.style.setProperty('--bew-dark-base-color', color)

  // 设置Shadow DOM内的CSS变量（用于BewlyCat组件样式）
  const bewlyContainer = document.getElementById('bewly')
  if (bewlyContainer?.shadowRoot) {
    const shadowHost = bewlyContainer
    shadowHost.style.setProperty('--bew-dark-base-color', color)
  }
}

const BILI_THEME_CSS_MAP_RE = /(\/bili-theme\/)(?:light|dark)(_all)?\.css([?#].*)?$/

function syncBilibiliThemeStylesheet(theme: 'dark' | 'light') {
  const link = document.getElementById('__css-map__')
  if (!(link instanceof HTMLLinkElement)) return

  const currentHref = link.getAttribute('href')
  if (!currentHref || !BILI_THEME_CSS_MAP_RE.test(currentHref)) return

  const nextHref = currentHref.replace(BILI_THEME_CSS_MAP_RE, `$1${theme}$2.css$3`)
  if (nextHref !== currentHref) link.setAttribute('href', nextHref)
}

function syncBilibiliTheme(isDark: boolean, syncStylesheet: boolean) {
  const theme = isDark ? 'dark' : 'light'
  setCookie('theme_style', theme, 365 * 10)
  if (syncStylesheet) syncBilibiliThemeStylesheet(theme)

  // useDark() is shared by several components. Only notify Bilibili when the
  // effective theme actually changes; repeated events rebuild native feeds.
  if (lastThemeChangeState === isDark) return

  lastThemeChangeState = isDark
  window.dispatchEvent(new CustomEvent('global.themeChange', { detail: theme }))
  document.dispatchEvent(
    new CustomEvent('biliThemeChange', {
      detail: { theme },
      bubbles: true,
      cancelable: true,
    }),
  )
}

interface DarkState {
  isDark: ComputedRef<boolean>
  toggleDark: (e: MouseEvent) => void
  syncHost: (host?: HTMLElement | null) => void
}

let darkSingleton: DarkState | undefined

function createDarkState(): DarkState {
  startIframeThemeListener()
  startRouteWatcher()
  startScheduleClock()

  const isPreferredDark = usePreferredDark()
  const currentSystemColorScheme = computed(() => (isPreferredDark.value ? 'dark' : 'light'))
  const currentAppColorScheme = computed((): 'dark' | 'light' => {
    if (iframeTheme.value) return iframeTheme.value.isDark ? 'dark' : 'light'
    if (settings.value.theme === 'light' || settings.value.theme === 'dark')
      return settings.value.theme
    if (settings.value.theme === 'scheduled') {
      const shouldUseLightTheme = isWithinLightSchedule(
        currentMinuteOfDay.value,
        settings.value.themeScheduleStart,
        settings.value.themeScheduleEnd,
      )
      return shouldUseLightTheme ? 'light' : 'dark'
    }
    return currentSystemColorScheme.value
  })
  const videoPageThemeOverride = computed(() => resolveVideoPageThemeOverride(currentUrl.value))
  const isPluginHomepage = computed(
    () =>
      !isInIframe() && !settings.value.useOriginalBilibiliHomepage && isHomePage(currentUrl.value),
  )
  // 是否由插件接管原站页面主题（html/body .dark、theme_style cookie 与 bili_dark 剥离）。
  // 关闭「适应其他页面样式」后，普通非首页（含开启「视频页跟随浅/深色主题」且无玻璃风格的视频页）
  // 不再侵入原站页面样式，但插件自身 UI（Dock、顶栏、页内设置弹窗等）仍保持独立的亮/暗色切换能力（#1563）。
  const isThemeManagedPage = computed(
    () =>
      !isBilibiliWebUrl(currentUrl.value) ||
      settings.value.adaptToOtherPageStyles ||
      isPluginHomepage.value ||
      videoPageThemeOverride.value !== null ||
      isVideoPageGlassStyleEnabled(currentUrl.value),
  )
  const isDark = computed(() => {
    if (videoPageThemeOverride.value) return videoPageThemeOverride.value === 'dark'
    if (iframeTheme.value) return iframeTheme.value.isDark
    return currentAppColorScheme.value === 'dark'
  })
  const darkModeBaseColor = computed(
    () => iframeTheme.value?.baseColor ?? visualSettings.darkModeBaseColor,
  )

  // Apply appearance only when an effective theme input changes.
  watch(
    [
      isDark,
      currentAppColorScheme,
      isThemeManagedPage,
      () => settings.value.adaptToOtherPageStyles,
      currentUrl,
    ],
    () => {
      setAppAppearance()
    },
    { immediate: true },
  )

  // 监听深色模式基准颜色变化
  watch(
    darkModeBaseColor,
    (newColor) => {
      setDarkModeBaseColor(newColor)
      if (lastDarkModeBaseColor === newColor) return

      lastDarkModeBaseColor = newColor
      // 触发全局基准颜色变化事件
      window.dispatchEvent(new CustomEvent(DARK_MODE_BASE_COLOR_CHANGE, { detail: newColor }))
    },
    { immediate: true },
  )

  /**
   * Watch for changes in the 'settings.value.theme' variable and add the 'dark' class to the 'mainApp' element
   * to prevent some Unocss dark-specific styles from failing to take effect
   */
  function setAppAppearance() {
    // 活动页或未接管原站样式的页面仅对插件自身容器应用深色，不修改原站 html/body 与 bili_dark。
    const isSelectiveDark =
      !isThemeManagedPage.value ||
      (isFestivalPageUrl(currentUrl.value) && settings.value.adaptToOtherPageStyles)

    if (isDark.value) {
      // Always apply dark mode to plugin container
      document.querySelector('#bewly')?.classList.add('dark')

      if (!isSelectiveDark) {
        document.documentElement.classList.add('dark')
        document.body?.classList.add('dark')
        hasAppliedHostDark = true
      } else if (hasAppliedHostDark) {
        // 运行时从接管模式切回不适配原站时，清理之前由插件挂到宿主文档的 .dark 类。
        document.documentElement.classList.remove('dark')
        document.body?.classList.remove('dark')
        hasAppliedHostDark = false
      }

      // 确保深色模式基准颜色被正确应用
      setDarkModeBaseColor(darkModeBaseColor.value)
    } else {
      document.querySelector('#bewly')?.classList?.remove('dark')

      if (!isSelectiveDark) {
        document.documentElement.classList.remove('dark')
        document.body?.classList.remove('dark')
        document.documentElement.classList.remove('bili_dark')
        hasAppliedHostDark = false
      } else if (hasAppliedHostDark) {
        document.documentElement.classList.remove('dark')
        document.body?.classList.remove('dark')
        hasAppliedHostDark = false
      }
    }

    if (isBilibiliWebUrl(currentUrl.value) && isThemeManagedPage.value) {
      syncBilibiliTheme(isDark.value, !isSelectiveDark)
    }

    // 统一剥离 B 站原生的 bili_dark：深色页使用插件自身 .dark（避免 #991 纹理遮罩），
    // 独立浅色页也需防止原站按旧的 theme_style=dark cookie 重新挂上 bili_dark。
    setBiliDarkSuppressed(!isSelectiveDark && isThemeManagedPage.value)
  }

  function toggleDark(e: MouseEvent) {
    const updateThemeSettings = () => {
      if (videoPageThemeOverride.value) {
        settings.value.videoPageTheme = isDark.value ? 'light' : 'dark'
        return
      }

      if (currentAppColorScheme.value !== currentSystemColorScheme.value)
        settings.value.theme = 'auto'
      else settings.value.theme = isPreferredDark.value ? 'light' : 'dark'
    }

    const isAppearanceTransition =
      typeof document !== 'undefined' &&
      // @ts-expect-error: Transition API
      document.startViewTransition &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!isAppearanceTransition) {
      updateThemeSettings()
    } else {
      const x = e.clientX
      const y = e.clientY
      const endRadius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
      // https://github.com/vueuse/vueuse/pull/3129
      const style = document.createElement('style')
      const styleString = `
            *, *::before, *::after
            {-webkit-transition:none!important;-moz-transition:none!important;-o-transition:none!important;-ms-transition:none!important;transition:none!important}`
      style.appendChild(document.createTextNode(styleString))
      document.head.appendChild(style)

      const viewTransitionStyle = document.createElement('style')
      viewTransitionStyle.textContent = `
            ::view-transition-old(root),
            ::view-transition-new(root) {
              animation: none !important;
              mix-blend-mode: normal;
            }
            `
      document.head.appendChild(viewTransitionStyle)

      // Since the above normal dom style cannot be applied in shadow dom style
      // We need to add this style again to the shadow dom
      const shadowDomStyle = document.createElement('style')
      const shadowDomStyleString = `
            *, *::before, *::after
            {-webkit-transition:none!important;-moz-transition:none!important;-o-transition:none!important;-ms-transition:none!important;transition:none!important; will-change: background}`
      shadowDomStyle.appendChild(document.createTextNode(shadowDomStyleString))

      const bewlyShadowRoot = document.getElementById('bewly')?.shadowRoot
      const bewlyWrapper = bewlyShadowRoot?.getElementById('bewly-wrapper')
      if (!bewlyWrapper) throw new Error('mainAppRef is not found')

      bewlyWrapper.appendChild(shadowDomStyle)

      const transition = document.startViewTransition(async () => {
        updateThemeSettings()
        await nextTick()
      })

      transition.ready.then(() => {
        const isDarkNow = isDark.value

        const zIndexStyle = document.createElement('style')
        zIndexStyle.textContent = `
            ::view-transition-old(root) { z-index: ${isDarkNow ? 1 : 9999}; }
            ::view-transition-new(root) { z-index: ${isDarkNow ? 9999 : 1}; }
            `
        document.head.appendChild(zIndexStyle)

        const clipPath = [`circle(0px at ${x}px ${y}px)`, `circle(${endRadius}px at ${x}px ${y}px)`]
        const animation = document.documentElement.animate(
          {
            clipPath: isDarkNow ? clipPath : [...clipPath].reverse(),
          },
          {
            duration: 300,
            easing: 'ease-in-out',
            pseudoElement: isDarkNow
              ? '::view-transition-new(root)'
              : '::view-transition-old(root)',
          },
        )

        animation.finished.then(() => {
          zIndexStyle.remove()
        })
      })

      transition.finished.then(() => {
        style.remove()
        viewTransitionStyle.remove()
        shadowDomStyle.remove()
      })
    }
  }

  function syncHost(host?: HTMLElement | null) {
    const bewlyHost = host ?? document.getElementById('bewly')
    if (!bewlyHost) return
    bewlyHost.classList.toggle('dark', isDark.value)
    if (darkModeBaseColor.value)
      bewlyHost.style.setProperty('--bew-dark-base-color', darkModeBaseColor.value)
  }

  return {
    isDark,
    toggleDark,
    syncHost,
  }
}

/**
 * 若主题单例在 `#bewly` 创建前就已初始化（如 `index.ts` 开启适配其他页样式），
 * 在挂载宿主时补同步一次当前 `.dark` 与深色基准色，不重复注册监听或写 cookie。
 */
export function syncDarkHostAppearance(host?: HTMLElement | null) {
  darkSingleton?.syncHost(host)
}

/**
 * 共享单例深色状态：避免列表卡片等大量组件调用 useDark() 时重复注册页面级主题监听与 cookie 同步。
 * 在首次调用时惰性创建于独立 detached effectScope 中，不随首个调用组件卸载而销毁。
 */
export function useDark(): Pick<DarkState, 'isDark' | 'toggleDark'> {
  if (!darkSingleton) {
    const scope = effectScope(true)
    darkSingleton = scope.run(createDarkState)!
  }
  return darkSingleton
}
