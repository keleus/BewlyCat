export const SSR_HYDRATION_ATTRIBUTE = 'data-server-rendered'
const SSR_APP_ROOT_SELECTOR = `#app[${SSR_HYDRATION_ATTRIBUTE}]`

/**
 * 查找当前尚未完成 Vue 2 SSR 水合的根节点。
 * B 站视频页在 `video.*.js` 执行 `$mount('#app')` 前保留 `#app[data-server-rendered]`，
 * 提前搬运或向其内部插入节点会触发 `HierarchyRequestError` 并中断整个 `#app` 挂载（#1594, #1613）。
 */
export function findPendingSsrRoot(target?: Element | null): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>(SSR_APP_ROOT_SELECTOR) ??
    target?.closest<HTMLElement>(`[${SSR_HYDRATION_ATTRIBUTE}]`) ??
    null
  )
}

/**
 * 判断页面或目标节点是否仍处于 Vue 2 SSR 水合阶段。
 */
export function isSsrHydrationPending(target?: Element | null): boolean {
  if (document.readyState === 'loading') return true
  return Boolean(findPendingSsrRoot(target))
}
