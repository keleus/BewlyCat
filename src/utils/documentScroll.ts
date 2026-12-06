/**
 * 统一的文档级滚动合帧调度器。
 *
 * 将所有订阅方合并到同一个 passive scroll 监听和单个 requestAnimationFrame 回调中，
 * 每帧最先统一读取一次 window.scrollY，并先执行只读/轻量回调（priority <= 0），
 * 最后执行可能写入 DOM 的回调（priority > 0，如虚拟列表窗口挂载），
 * 避免多个独立 rAF 发生「写 DOM -> 读 window.scrollY」交错触发强制重排。
 */

export type DocumentScrollPhase = 'read' | 'write'
export type DocumentScrollListener = (scrollY: number) => void

const readListeners = new Set<DocumentScrollListener>()
const writeListeners = new Set<DocumentScrollListener>()

let isListening = false
let frameId: number | null = null

function flushDocumentScrollFrame() {
  frameId = null
  const scrollY = window.scrollY || 0

  for (const listener of readListeners) listener(scrollY)
  for (const listener of writeListeners) listener(scrollY)
}

function handleWindowScroll() {
  if (frameId !== null) return
  frameId = requestAnimationFrame(flushDocumentScrollFrame)
}

function syncWindowListener() {
  if (typeof window === 'undefined') return
  const hasListeners = readListeners.size > 0 || writeListeners.size > 0
  if (hasListeners && !isListening) {
    window.addEventListener('scroll', handleWindowScroll, { passive: true })
    isListening = true
  } else if (!hasListeners && isListening) {
    window.removeEventListener('scroll', handleWindowScroll)
    if (frameId !== null) {
      cancelAnimationFrame(frameId)
      frameId = null
    }
    isListening = false
  }
}

export function subscribeDocumentScroll(
  listener: DocumentScrollListener,
  phase: DocumentScrollPhase = 'read',
): () => void {
  const bucket = phase === 'write' ? writeListeners : readListeners
  bucket.add(listener)
  syncWindowListener()

  let active = true
  return () => {
    if (!active) return
    active = false
    bucket.delete(listener)
    syncWindowListener()
  }
}
