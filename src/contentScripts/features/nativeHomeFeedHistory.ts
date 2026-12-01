import { watch } from 'vue'

import { settings, settingsReady } from '~/logic'
import { ensureLocaleMessages, i18n } from '~/utils/i18n'
import { isHomePage, isInIframe } from '~/utils/main'

type Cards = HTMLElement[]
interface Snapshot {
  clones: Cards
  signature: string
}

const CLONE_ATTR = 'data-bewly-feed-history-clone'
const HIDDEN_CLASS = 'bewly-native-feed-hidden'
const cardSelector = `.recommended-container_floor-aside .feed-card:not([${CLONE_ATTR}])`
const signature = (cards: Cards) =>
  cards.map((card) => card.querySelector<HTMLAnchorElement>('a[href]')?.href || '').join('\n')

function cloneCards(cards: Cards): Cards {
  return cards.map((card) => {
    const clone = card.cloneNode(true) as HTMLElement
    clone.classList.remove(HIDDEN_CLASS)
    clone.setAttribute(CLONE_ATTR, 'true')
    return clone
  })
}

const takeSnapshot = (cards: Cards): Snapshot => ({
  clones: cloneCards(cards),
  signature: signature(cards),
})

/**
 * 原版首页推荐前进/后退历史控制（#1494）：
 * 不再移除或搬动 B 站 Vue 3 管理的原生 `.feed-card` 节点，避免在无限滚动或原地节点复用时
 * 破坏 Vue VNode 锚点导致换一换报错失效；查看历史页时仅原地隐藏原生首屏卡片并插入克隆节点，
 * 切回最新页或触发换一换前立即移除克隆节点并恢复原生节点可见。
 */
export function setupNativeHomeFeedHistory() {
  if (!isHomePage()) return

  let snapshots: Snapshot[] = []
  let index = -1
  let rollCardCount = 0
  let hiddenNativeCards: Cards = []
  let mountedClones: Cards = []
  let enabled = false
  let loading = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let back: HTMLButtonElement | undefined
  let forward: HTMLButtonElement | undefined
  let style: HTMLStyleElement | undefined
  let container: Element | null = null

  const captureAllNative = () => Array.from(document.querySelectorAll<HTMLElement>(cardSelector))
  const captureRollable = () => {
    const all = captureAllNative()
    return rollCardCount > 0 ? all.slice(0, rollCardCount) : all
  }

  function showLiveNative() {
    for (const clone of mountedClones) clone.remove()
    mountedClones = []
    for (const card of hiddenNativeCards) card.classList.remove(HIDDEN_CLASS)
    hiddenNativeCards = []
  }

  function showHistoricalSnapshot(snapshot: Snapshot): boolean {
    const liveCards = hiddenNativeCards.length
      ? hiddenNativeCards.filter((card) => card.isConnected)
      : captureRollable()
    const anchor = liveCards[0]
    const parent = anchor?.parentElement
    if (!parent || !snapshot.clones.length) return false

    for (const clone of mountedClones) clone.remove()
    mountedClones = []

    const freshClones = cloneCards(snapshot.clones)
    for (const clone of freshClones) parent.insertBefore(clone, anchor)
    for (const card of liveCards) card.classList.add(HIDDEN_CLASS)

    hiddenNativeCards = liveCards
    mountedClones = freshClones
    return true
  }

  function resetHistoryState() {
    clearTimeout(timer)
    timer = undefined
    showLiveNative()
    snapshots = []
    index = -1
    rollCardCount = 0
    loading = false
  }

  function updateButtons() {
    if (!back || !forward) return
    back.disabled = loading || index <= 0
    forward.disabled = loading || index >= snapshots.length - 1
    back.title = back.ariaLabel = String(i18n.global.t('settings.native_home_feed_back'))
    forward.title = forward.ariaLabel = String(i18n.global.t('settings.native_home_feed_forward'))
  }

  function navigate(direction: number) {
    if (loading) return
    const next = index + direction
    if (next < 0 || next >= snapshots.length) return

    if (next === snapshots.length - 1) {
      showLiveNative()
      index = next
    } else if (showHistoricalSnapshot(snapshots[next])) {
      index = next
    }
    updateButtons()
  }

  function createButton(direction: number) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'primary-btn bewly-native-feed-history'
    // Same mdi:undo-variant / mdi:redo-variant artwork used by Dock.vue.
    // Native-page controls sit outside the Shadow DOM's UnoCSS icon styles.
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('focusable', 'false')
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('fill', 'currentColor')
    path.setAttribute(
      'd',
      direction < 0
        ? 'M13.5 7a6.5 6.5 0 0 1 6.5 6.5a6.5 6.5 0 0 1-6.5 6.5H10v-2h3.5c2.5 0 4.5-2 4.5-4.5S16 9 13.5 9H7.83l3.08 3.09L9.5 13.5L4 8l5.5-5.5l1.42 1.41L7.83 7zM6 18h2v2H6z'
        : 'M10.5 7A6.5 6.5 0 0 0 4 13.5a6.5 6.5 0 0 0 6.5 6.5H14v-2h-3.5C8 18 6 16 6 13.5S8 9 10.5 9h5.67l-3.08 3.09l1.41 1.41L20 8l-5.5-5.5l-1.42 1.41L16.17 7zM18 18h-2v2h2z',
    )
    svg.append(path)
    button.append(svg)
    button.addEventListener('click', () => navigate(direction))
    return button
  }

  function mount() {
    if (!enabled) return
    const roll = document.querySelector<HTMLButtonElement>('.roll-btn')
    const parent = roll?.parentElement
    const nextContainer = document.querySelector('.recommended-container_floor-aside')
    if (container && container !== nextContainer) {
      resetHistoryState()
    }
    container = nextContainer
    if (!roll || !parent || !container) return
    if (!back?.isConnected || back.parentElement !== parent) {
      back?.remove()
      forward?.remove()
      back = createButton(-1)
      forward = createButton(1)
      roll.after(back, forward)
    }
    if (!loading && index < 0) {
      const initial = captureAllNative()
      if (initial.length && initial.some((card) => card.querySelector('a[href]'))) {
        rollCardCount = initial.length
        snapshots = [takeSnapshot(initial)]
        index = 0
      }
    }
    updateButtons()
  }

  const observer = new MutationObserver(mount)

  function onRoll(event: MouseEvent) {
    if (!(event.target instanceof Element)) return
    const roll = event.target.closest<HTMLButtonElement>('.roll-btn')
    if (!roll || roll.disabled || roll.getAttribute('aria-disabled') === 'true') return

    // 点击原生换一换前立即切回原生节点，绝不拦截原生点击事件，避免异常轮询卡死换一换。
    clearTimeout(timer)
    timer = undefined
    const wasViewingHistory = mountedClones.length > 0 || index < snapshots.length - 1
    showLiveNative()

    const previousAll = captureAllNative()
    if (!previousAll.length) return
    if (rollCardCount <= 0) rollCardCount = previousAll.length

    const previousRollable = previousAll.slice(0, rollCardCount)
    const previousSignature = signature(previousRollable)
    const previousHrefs = previousAll.map(
      (card) => card.querySelector<HTMLAnchorElement>('a[href]')?.href || '',
    )

    if (index < 0) {
      snapshots = [takeSnapshot(previousRollable)]
      index = 0
    } else if (!wasViewingHistory && snapshots[index]?.signature !== previousSignature) {
      snapshots[index] = takeSnapshot(previousRollable)
    }

    loading = true
    updateButtons()

    let attempts = 0
    let candidateSignature = ''
    let stableCount = 0

    function settle() {
      const currentAll = captureAllNative()
      // 若浏览器窗口缩放导致原站首屏换一换卡片数变化，按实际被刷新的前段卡片更新计数。
      let lastChangedIndex = -1
      const compareLength = Math.min(currentAll.length, previousHrefs.length)
      for (let i = 0; i < compareLength; i++) {
        const href = currentAll[i].querySelector<HTMLAnchorElement>('a[href]')?.href || ''
        if (href && href !== previousHrefs[i]) lastChangedIndex = i
      }
      const effectiveCount =
        lastChangedIndex + 1 > rollCardCount
          ? lastChangedIndex + 1
          : Math.min(rollCardCount, currentAll.length)
      const current = currentAll.slice(0, effectiveCount)
      const currentSignature = signature(current)
      const changed =
        current.length > 0 && !!currentSignature.trim() && currentSignature !== previousSignature

      if (changed) {
        if (currentSignature === candidateSignature) {
          stableCount += 1
        } else {
          candidateSignature = currentSignature
          stableCount = 1
        }

        if (stableCount >= 2) {
          rollCardCount = current.length
          if (wasViewingHistory) snapshots.splice(index + 1)
          if (snapshots[snapshots.length - 1]?.signature !== currentSignature) {
            snapshots.push(takeSnapshot(current))
            if (snapshots.length > 5) snapshots.shift()
          }
          index = snapshots.length - 1
          loading = false
          timer = undefined
          updateButtons()
          return
        }
      } else {
        candidateSignature = ''
        stableCount = 0
      }

      if (++attempts < 50) {
        timer = setTimeout(settle, 100)
      } else {
        // 换一换超时或网络失败：保持原生最新卡片可见，不破坏原站状态。
        index = Math.max(0, snapshots.length - 1)
        loading = false
        timer = undefined
        updateButtons()
      }
    }

    timer = setTimeout(settle, 100)
  }

  function sync() {
    // The homepage's BiliBili switch opens the native feed in an iframe while
    // useOriginalBilibiliHomepage stays false on the outer BewlyCat page.
    // 原版首页的前进后退按钮作为独立的 Bilibili 原站功能，不与 Dock 或 Bewly 页面绑定。
    const nextEnabled =
      settings.value.enableNativeHomeFeedHistory &&
      (isInIframe() || settings.value.useOriginalBilibiliHomepage) &&
      isHomePage()
    if (nextEnabled === enabled) {
      updateButtons()
      return
    }
    enabled = nextEnabled
    if (enabled) {
      style = document.createElement('style')
      style.textContent = `
        .${HIDDEN_CLASS} { display: none !important; }
        .primary-btn.bewly-native-feed-history {
          display: flex; align-items: center; justify-content: center; box-sizing: border-box;
          width: var(--bew-space-10, 40px); height: var(--bew-space-10, 40px);
          margin: var(--bew-space-1, 4px) 0 0;
          min-width: 24px; min-height: 24px;
          padding: var(--bew-space-1, 4px);
          font-size: var(--bew-icon-size-sm, 16px); color: rgb(24, 25, 28);
          line-height: 1; cursor: pointer;
        }
        .primary-btn.bewly-native-feed-history > svg {
          display: block; flex: none; margin: 0; color: inherit;
          width: 1em; height: 1em;
        }
        .primary-btn.bewly-native-feed-history > svg > path { fill: currentColor; }
        .primary-btn.bewly-native-feed-history:disabled {
          color: rgb(24, 25, 28); opacity: 1; cursor: not-allowed;
        }
        .bewly-native-feed-history:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
        .bewly-native-feed-history:not(:disabled):hover { color: var(--brand_blue, #00aeec); }
        .bewly-native-feed-history:not(:disabled):active { opacity: .7; }
      `
      document.documentElement.append(style)
      document.addEventListener('click', onRoll, true)
      observer.observe(document.documentElement, { childList: true, subtree: true })
      mount()
    } else {
      observer.disconnect()
      document.removeEventListener('click', onRoll, true)
      resetHistoryState()
      back?.remove()
      forward?.remove()
      style?.remove()
      back = forward = undefined
      container = null
    }
  }

  void settingsReady.then(async () => {
    await ensureLocaleMessages(settings.value.language)
    watch(
      () => [
        settings.value.enableNativeHomeFeedHistory,
        settings.value.useOriginalBilibiliHomepage,
        i18n.global.locale.value,
      ],
      sync,
      { immediate: true },
    )
    window.addEventListener('popstate', sync)
    window.addEventListener('pageshow', sync)
  })
}
