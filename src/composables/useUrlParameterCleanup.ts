import { watch } from 'vue'

import { settings } from '~/logic'
import { stripBilibiliLocalePathname } from '~/utils/bilibiliLocale'
import { runWhenIdle } from '~/utils/lazyLoad'

const BASE_PARAMS_TO_REMOVE = new Set([
  'spm_id_from',
  'hcfrom',
  'from_source',
  'msource',
  'bsource',
  'seid',
  'source',
  'session_id',
  'visit_id',
  'sourceFrom',
  'from_spmid',
  'share_source',
  'share_medium',
  'share_plat',
  'share_session_id',
  'share_tag',
  'unique_k',
  'csource',
  'vd_source',
  'tab',
  'is_story_h5',
  'share_from',
  'plat_id',
  '-Arouter',
  'launch_id',
  'live_from',
  'hotRank',
  'broadcast_type',
  'trackid',
])
const VIDEO_ONLY_PARAMS_TO_REMOVE = new Set(['buvid', 'mid', 'spmid', 'timestamp', 'up_id'])

function cleanUrl(url: URL, keepHomeTab: boolean) {
  for (const param of BASE_PARAMS_TO_REMOVE) {
    if (param === 'tab' && keepHomeTab) continue
    if (url.searchParams.has(param)) url.searchParams.delete(param)
  }
  if (
    (url.hostname === 'bilibili.com' || url.hostname.endsWith('.bilibili.com')) &&
    stripBilibiliLocalePathname(url.pathname).startsWith('/video/')
  ) {
    for (const param of VIDEO_ONLY_PARAMS_TO_REMOVE) {
      if (url.searchParams.has(param)) url.searchParams.delete(param)
    }
  }
  return url.href
}

export function useUrlParameterCleanup(hasHomeTab: (url: URL) => boolean) {
  watch(
    () => settings.value.cleanUrlArgument,
    (enabled, _, onCleanup) => {
      if (!enabled) return
      const controller = new AbortController()
      const { signal } = controller
      let timer: ReturnType<typeof setTimeout> | undefined
      let idle: ReturnType<typeof runWhenIdle> | undefined
      let lastUrl = location.href
      let queued = false
      const active = () => !signal.aborted && settings.value.cleanUrlArgument

      function cancelPending() {
        clearTimeout(timer)
        idle?.dispose()
        idle = undefined
      }

      function schedule(delay: number) {
        if (!active()) return
        cancelPending()
        timer = setTimeout(() => {
          if (!active() || document.readyState !== 'complete') return
          const source = location.href
          const url = new URL(source)
          const target = cleanUrl(url, hasHomeTab(url))
          if (target === source) return
          idle = runWhenIdle(() => {
            idle = undefined
            if (!active() || location.href !== source) return
            try {
              history.replaceState(history.state, '', target)
              lastUrl = location.href
            } catch (error) {
              console.warn('URL 清理失败:', error)
            }
          })
        }, delay)
      }

      // 页面在原生 pushState / replaceState 执行前派发通知，微任务中再读最终地址。
      function afterNavigation() {
        if (queued || !active()) return
        queued = true
        queueMicrotask(() => {
          queued = false
          if (!active() || lastUrl === location.href) return
          lastUrl = location.href
          schedule(2000)
        })
      }

      if (document.readyState === 'complete') schedule(1000)
      else window.addEventListener('load', () => schedule(1000), { once: true, signal })
      for (const event of ['pushstate', 'replacestate', 'popstate', 'hashchange', 'pageshow'])
        window.addEventListener(event, afterNavigation, { signal })
      document.addEventListener(
        'visibilitychange',
        () => {
          if (!document.hidden) afterNavigation()
        },
        { signal },
      )

      onCleanup(() => {
        controller.abort()
        cancelPending()
      })
    },
    { immediate: true, flush: 'sync' },
  )
}
