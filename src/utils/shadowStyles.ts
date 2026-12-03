export interface ShadowStyleEntry {
  componentCss: string
  iconCss: string
}

export interface ShadowStyleRegistry {
  baseCss: string
  unoUtilityCss: string
  chunks: Map<string, ShadowStyleEntry>
  sharedIcons: Map<string, string>
  onChunk: ((chunkId: string, entry: ShadowStyleEntry) => void) | null
}

const shadowStyleGlobal = globalThis as typeof globalThis & {
  __BEWLYCAT_SHADOW_STYLES__?: ShadowStyleRegistry
}

function joinCssParts(parts: string[]): string {
  return parts.filter(Boolean).join('\n')
}

/**
 * 将已注册与后续按需加载的 Shadow DOM 样式挂载到 `#bewly.shadowRoot`。
 *
 * 挂载顺序严格保持与原单体样式表一致的级联关系：
 * 1. 基础样式（全局 token/样式、共享基础组件、UnoCSS preflight、基础与首屏图标）
 * 2. 懒加载分块图标（始终插入在 UnoCSS 原子类之前，确保 `w-*`/`h-*` 等工具类覆盖图标默认尺寸）
 * 3. UnoCSS 非图标原子类
 * 4. 首屏与懒加载分块组件样式（位于锚点之前，确保用户自定义 CSS `style[data-bewly-customizeCSS]` 始终生效）
 */
export function mountShadowStyles(shadowRoot: ShadowRoot): () => void {
  const registry = shadowStyleGlobal.__BEWLYCAT_SHADOW_STYLES__

  const mountedChunkIds = new Set<string>()
  const initialBaseParts: string[] = []
  const initialComponentParts: string[] = []

  if (registry?.baseCss) initialBaseParts.push(registry.baseCss)

  if (registry) {
    for (const [chunkId, entry] of registry.chunks) {
      mountedChunkIds.add(chunkId)
      if (entry.iconCss) initialBaseParts.push(entry.iconCss)
      if (entry.componentCss) initialComponentParts.push(entry.componentCss)
    }
  }

  const baseStyleEl = document.createElement('style')
  baseStyleEl.setAttribute('data-bewly-bundled-styles', '')
  baseStyleEl.textContent = joinCssParts(initialBaseParts)
  shadowRoot.appendChild(baseStyleEl)

  const unoStyleEl = document.createElement('style')
  unoStyleEl.setAttribute('data-bewly-uno-styles', '')
  unoStyleEl.textContent = registry?.unoUtilityCss ?? ''
  shadowRoot.appendChild(unoStyleEl)

  if (initialComponentParts.length > 0) {
    const initialComponentStyleEl = document.createElement('style')
    initialComponentStyleEl.setAttribute('data-bewly-shadow-initial', '')
    initialComponentStyleEl.textContent = joinCssParts(initialComponentParts)
    shadowRoot.appendChild(initialComponentStyleEl)
  }

  const componentEndAnchor = document.createComment('bewly-shadow-styles-end')
  shadowRoot.appendChild(componentEndAnchor)

  if (!registry) return () => {}

  let disposed = false
  const handleChunk = (chunkId: string, entry: ShadowStyleEntry) => {
    if (disposed || mountedChunkIds.has(chunkId)) return
    mountedChunkIds.add(chunkId)

    if (entry.iconCss) {
      const iconStyleEl = document.createElement('style')
      iconStyleEl.setAttribute('data-bewly-shadow-icons', chunkId)
      iconStyleEl.textContent = entry.iconCss
      shadowRoot.insertBefore(iconStyleEl, unoStyleEl)
    }

    if (entry.componentCss) {
      const componentStyleEl = document.createElement('style')
      componentStyleEl.setAttribute('data-bewly-shadow-chunk', chunkId)
      componentStyleEl.textContent = entry.componentCss
      shadowRoot.insertBefore(componentStyleEl, componentEndAnchor)
    }
  }

  registry.onChunk = handleChunk

  return () => {
    disposed = true
    if (registry.onChunk === handleChunk) registry.onChunk = null
  }
}
