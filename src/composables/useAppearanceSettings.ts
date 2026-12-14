import { onScopeDispose, watch } from 'vue'

import { useResolvedTheme } from '~/composables/useResolvedTheme'
import { LanguageType } from '~/enums/appEnums'
import { settings } from '~/logic'
import { activeThemeOverrides, resolveActiveTheme } from '~/logic/appearance'
import type { ResolvedTheme } from '~/theme/core'
import { applyResolvedThemeToElement, syncThemeBilibiliStyleSheet } from '~/theme/runtime'
import { syncActionAnimationFilter } from '~/utils/actionAnimationTheme'
import { isInBilibiliLiveContext } from '~/utils/bilibiliLive'
import { setActiveLocale } from '~/utils/i18n'
import { injectCSS, isElectron, isHomePage, isInIframe } from '~/utils/main'
import {
  applyBewlyDesignClasses,
  isFestivalPageUrl,
  isVideoPageGlassStyleEnabled,
  resolveVideoPageThemeOverride,
} from '~/utils/videoPageDesign'

let lastAppliedTheme: ResolvedTheme | null = null

function isExtensionOwnPage(): boolean {
  return typeof location !== 'undefined' && !/^https?:\/\//.test(location.href)
}

function shouldApplyFullPaletteToDocumentRoot(): boolean {
  if (isExtensionOwnPage()) return true
  if (typeof location === 'undefined') return false
  const url = location.href
  return (
    settings.value.adaptToOtherPageStyles ||
    (!isInIframe() && !settings.value.useOriginalBilibiliHomepage && isHomePage(url)) ||
    resolveVideoPageThemeOverride(url) !== null ||
    isVideoPageGlassStyleEnabled(url)
  )
}

function shouldApplyThemeBilibiliStyles(): boolean {
  if (isExtensionOwnPage()) return false
  if (typeof location === 'undefined') return false
  if (isElectron() || isInBilibiliLiveContext()) return false
  if (isFestivalPageUrl(location.href)) return false
  if (!settings.value.adaptToOtherPageStyles) return false
  return activeThemeOverrides.value.useThemeBilibiliStyles
}

function applyThemeToTargets(resolved: ResolvedTheme) {
  lastAppliedTheme = resolved
  const bewlyElement = document.querySelector('#bewly') as HTMLElement | null
  const applyFullRoot = shouldApplyFullPaletteToDocumentRoot()
  const applyBilibiliStyles = shouldApplyThemeBilibiliStyles()

  applyResolvedThemeToElement(document.documentElement, resolved, {
    applyFullPalette: applyFullRoot,
    applyBilibiliStyles,
  })
  syncThemeBilibiliStyleSheet(document, applyBilibiliStyles ? resolved.bilibili.styleSheetCss : '')
  if (bewlyElement) {
    applyResolvedThemeToElement(bewlyElement, resolved, { applyFullPalette: true })
  }
  if (!isExtensionOwnPage()) {
    applyBewlyDesignClasses()
  }
  syncActionAnimationFilter(resolved.accentColor)
}

/**
 * 若内容脚本在 `#bewly` 挂载瞬间需要立即同步已解析主题变量，直接复用唯一应用路径。
 */
export function syncThemeHostAppearance(host?: HTMLElement | null, isDark = false) {
  const target = host ?? (document.querySelector('#bewly') as HTMLElement | null)
  if (!target) return
  const resolved = lastAppliedTheme ?? resolveActiveTheme(isDark, false)
  applyResolvedThemeToElement(target, resolved, { applyFullPalette: true })
}

/** 同步插件界面本身的语言与外观；页面内 App 和独立设置页共用，不改写 B 站页面行为。 */
export function useAppearanceSettings() {
  let languageSyncToken = 0
  const { resolvedTheme } = useResolvedTheme()

  watch(
    () => settings.value.language,
    async () => {
      const token = ++languageSyncToken
      // if there is first-time load extension, set the default language by browser display language
      if (!settings.value.language) {
        if (browser.i18n.getUILanguage() === 'zh-CN') {
          settings.value.language = LanguageType.Mandarin_CN
        } else if (browser.i18n.getUILanguage() === 'zh-TW') {
          // Since getUILanguage() cannot get the zh-HK language code
          // use getAcceptLanguages() to get the language code
          const languages: string[] = await browser.i18n.getAcceptLanguages()
          if (languages.includes('zh-HK')) {
            settings.value.language = LanguageType.Cantonese
          } else {
            settings.value.language = LanguageType.Mandarin_TW
          }
        } else {
          settings.value.language = LanguageType.English
        }
      }

      const activeLocale = await setActiveLocale(settings.value.language)
      if (token !== languageSyncToken) return

      if (activeLocale === LanguageType.Mandarin_CN) {
        document.documentElement.lang = 'zh-CN'
      } else if (activeLocale === LanguageType.Mandarin_TW) {
        document.documentElement.lang = 'zh-TW'
      } else if (activeLocale === LanguageType.Cantonese) {
        document.documentElement.lang = 'zh-HK'
      } else {
        document.documentElement.lang = 'en'
      }
    },
    { immediate: true },
  )

  watch(
    [() => settings.value.customizeFont, () => settings.value.fontFamily],
    () => {
      const bewlyHost = document.getElementById('bewly')

      if (typeof settings.value.customizeFont === 'boolean')
        settings.value.customizeFont = 'recommend'

      // Set the default font family
      if (!settings.value.fontFamily && settings.value.customizeFont !== 'custom') {
        /* Do not wrap following line */
        settings.value.fontFamily = `CJKEmDash, Numbers, Onest, ShangguSansSCVF, -apple-system, BlinkMacSystemFont, InterVariable, Inter, "Segoe UI", Cantarell, "Noto Sans", "Roboto Flex", Roboto, sans-serif, ui-sans-serif, system-ui, "Apple Color Emoji", "Twemoji Mozilla", "Noto Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", emoji`
      }

      // Remove the custom fonts first
      document.documentElement.style.removeProperty('--bew-custom-fonts')

      // Under default settings, revert to Bilibili's original font-family
      if (settings.value.customizeFont === 'default') {
        document.documentElement.classList.remove('modify-fonts')
        bewlyHost?.classList.remove('modify-fonts')
      } else if (settings.value.customizeFont === 'recommend') {
        document.documentElement.classList.add('modify-fonts')
        bewlyHost?.classList.add('modify-fonts')
      } else {
        document.documentElement.classList.add('modify-fonts')
        bewlyHost?.classList.add('modify-fonts')
        document.documentElement.style.setProperty('--bew-custom-fonts', settings.value.fontFamily)
      }
    },
    { immediate: true },
  )

  // text-autospace 为继承属性，设在根元素即可覆盖原生页面与 Shadow DOM 内的插件 UI；
  // 不支持该属性的浏览器会忽略此规则
  let cjkLatinAutospaceStyleEl: HTMLStyleElement | null = null
  watch(
    () => settings.value.enableCjkLatinAutospace,
    (enabled) => {
      if (enabled) {
        cjkLatinAutospaceStyleEl ??= injectCSS(`
          html {
            text-autospace: normal !important;
          }
        `)
      } else {
        cjkLatinAutospaceStyleEl?.remove()
        cjkLatinAutospaceStyleEl = null
      }
    },
    { immediate: true },
  )

  // 统一主题应用路径：合并主题包、明暗、主题内可调控件、个人强调色覆盖、B 站原站样式与性能降级限制。
  watch(
    [
      resolvedTheme,
      () => activeThemeOverrides.value.useThemeBilibiliStyles,
      () => settings.value.adaptToOtherPageStyles,
      () => settings.value.useOriginalBilibiliHomepage,
      () => settings.value.videoPageGlassStyle,
    ],
    ([resolved]) => {
      applyThemeToTargets(resolved)
    },
    { immediate: true },
  )

  if (!isExtensionOwnPage() && typeof window !== 'undefined') {
    let lastHref = location.href
    let queued = false
    const scheduleRouteThemeSync = () => {
      if (queued) return
      queued = true
      queueMicrotask(() => {
        queued = false
        if (location.href === lastHref) return
        lastHref = location.href
        applyThemeToTargets(resolvedTheme.value)
      })
    }
    window.addEventListener('pushstate', scheduleRouteThemeSync)
    window.addEventListener('replacestate', scheduleRouteThemeSync)
    window.addEventListener('popstate', scheduleRouteThemeSync)
    window.addEventListener('hashchange', scheduleRouteThemeSync)
    onScopeDispose(() => {
      window.removeEventListener('pushstate', scheduleRouteThemeSync)
      window.removeEventListener('replacestate', scheduleRouteThemeSync)
      window.removeEventListener('popstate', scheduleRouteThemeSync)
      window.removeEventListener('hashchange', scheduleRouteThemeSync)
    })
  }
}
