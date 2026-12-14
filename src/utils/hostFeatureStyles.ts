import { isInBilibiliLiveContext } from '~/utils/bilibiliLive'
import { isElectron } from '~/utils/main'

export type HostFeatureStyleKey =
  | 'ambilight'
  | 'videoPageGlass'
  | 'roundedPlayer'
  | 'hideDanmakuBar'

const FEATURE_STYLE_ATTR = 'data-bewly-feature-style'
const HOST_STYLE_SELECTOR = ':scope > style[data-bewly-host-styles]'
const PAGE_STYLE_SELECTOR = ':scope > style[data-bewly-page-style]'
const THEME_BILIBILI_CSS_SELECTOR = ':scope > style[data-bewly-theme-bilibili]'
const CUSTOM_CSS_SELECTOR = ':scope > style[data-bewly-customizeCSS]'

const FEATURE_STYLE_ORDER: readonly HostFeatureStyleKey[] = [
  'ambilight',
  'videoPageGlass',
  'roundedPlayer',
  'hideDanmakuBar',
]

const FEATURE_STYLE_LOADERS: Record<HostFeatureStyleKey, () => Promise<{ default: string }>> = {
  ambilight: () => import('~/styles/ambilight.scss?inline'),
  videoPageGlass: () => import('~/styles/videoPageGlass.scss?inline'),
  roundedPlayer: () => import('~/styles/roundedPlayer.scss?inline'),
  hideDanmakuBar: () => import('~/styles/hideDanmakuBar.scss?inline'),
}

const cssCache = new Map<HostFeatureStyleKey, string>()
const pendingLoads = new Map<HostFeatureStyleKey, Promise<string>>()
const desiredStateByDoc = new WeakMap<Document, Map<HostFeatureStyleKey, boolean>>()

function getDocDesiredState(doc: Document): Map<HostFeatureStyleKey, boolean> {
  let state = desiredStateByDoc.get(doc)
  if (!state) {
    state = new Map()
    desiredStateByDoc.set(doc, state)
  }
  return state
}

function loadFeatureCss(key: HostFeatureStyleKey): Promise<string> {
  const cached = cssCache.get(key)
  if (cached !== undefined) return Promise.resolve(cached)

  const existing = pendingLoads.get(key)
  if (existing) return existing

  const promise = FEATURE_STYLE_LOADERS[key]()
    .then((mod) => {
      cssCache.set(key, mod.default)
      return mod.default
    })
    .finally(() => {
      pendingLoads.delete(key)
    })
  pendingLoads.set(key, promise)
  return promise
}

function placeFeatureStyleElement(
  root: HTMLElement,
  styleEl: HTMLStyleElement,
  key: HostFeatureStyleKey,
) {
  const orderIndex = FEATURE_STYLE_ORDER.indexOf(key)
  let anchor: Element | null = null
  for (let i = orderIndex - 1; i >= 0; i--) {
    const prev = root.querySelector(
      `:scope > style[${FEATURE_STYLE_ATTR}="${FEATURE_STYLE_ORDER[i]}"]`,
    )
    if (prev) {
      anchor = prev
      break
    }
  }
  anchor ??=
    root.querySelector(PAGE_STYLE_SELECTOR) ??
    root.querySelector(HOST_STYLE_SELECTOR) ??
    root.querySelector(':scope > body') ??
    root.querySelector(':scope > head')

  if (anchor) {
    if (anchor.nextElementSibling !== styleEl) anchor.after(styleEl)
    return
  }

  const tailCss =
    root.querySelector(THEME_BILIBILI_CSS_SELECTOR) ?? root.querySelector(CUSTOM_CSS_SELECTOR)
  if (tailCss) {
    if (styleEl.nextElementSibling !== tailCss) tailCss.before(styleEl)
  } else if (!styleEl.isConnected) {
    root.append(styleEl)
  }
}

function attachFeatureStyleElement(doc: Document, key: HostFeatureStyleKey, cssText: string) {
  const root = doc.documentElement
  if (!root || !cssText) return

  const selector = `:scope > style[${FEATURE_STYLE_ATTR}="${key}"]`
  const existing = Array.from(root.querySelectorAll<HTMLStyleElement>(selector))
  let styleEl = existing[0]
  for (let i = 1; i < existing.length; i++) existing[i].remove()

  if (!styleEl) {
    styleEl = doc.createElement('style')
    styleEl.setAttribute(FEATURE_STYLE_ATTR, key)
  }
  if (styleEl.textContent !== cssText) styleEl.textContent = cssText
  placeFeatureStyleElement(root, styleEl, key)
}

function removeFeatureStyleElement(doc: Document, key: HostFeatureStyleKey) {
  const root = doc.documentElement
  if (!root) return
  for (const el of Array.from(
    root.querySelectorAll(`:scope > style[${FEATURE_STYLE_ATTR}="${key}"]`),
  )) {
    el.remove()
  }
}

/**
 * 按需加载并注入仅在特定播放页功能启用时生效的宿主样式表，避免首页、搜索页、动态页等
 * 非播放页在首屏同步解析大量含 :has() / 属性通配符的视频页专用 CSS。
 */
export function syncHostFeatureStyle(
  key: HostFeatureStyleKey,
  enabled: boolean,
  doc: Document = document,
): void {
  if (isElectron() || isInBilibiliLiveContext()) return

  const state = getDocDesiredState(doc)
  state.set(key, enabled)

  if (!enabled) {
    removeFeatureStyleElement(doc, key)
    return
  }

  const cached = cssCache.get(key)
  if (cached !== undefined) {
    attachFeatureStyleElement(doc, key, cached)
    return
  }

  void loadFeatureCss(key)
    .then((cssText) => {
      if (getDocDesiredState(doc).get(key)) attachFeatureStyleElement(doc, key, cssText)
    })
    .catch((error) => {
      console.error(`[BewlyCat] 加载宿主功能样式失败 (${key}):`, error)
    })
}
