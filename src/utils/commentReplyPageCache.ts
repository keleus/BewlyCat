import { runWhenIdle } from './lazyLoad'

const MAX_CACHED_REPLY_PAGES = 5

export interface CommentReplyPageSource {
  oid: string
  type: string
  root: string
  currentPage: number
  totalPage: number
}

/** 完整单页缓存与可中断的顺序预取；不操作原生 renderer 的页码或列表。 */
export class CommentReplyPageCache {
  private readonly pages = new Map<number, any[]>()
  private controller?: AbortController
  private operation?: Promise<void>

  constructor(readonly pageSize: number) {}

  get(page: number) {
    const replies = this.pages.get(page)
    if (replies !== undefined) {
      this.pages.delete(page)
      this.pages.set(page, replies)
    }
    return replies
  }

  remember(page: number, replies: any[]) {
    this.pages.delete(page)
    this.pages.set(page, replies)
    while (this.pages.size > MAX_CACHED_REPLY_PAGES)
      this.pages.delete(this.pages.keys().next().value!)
  }

  updateReplies(update: (replies: any[]) => any[]) {
    for (const [page, replies] of this.pages) {
      const updated = update(replies)
      if (updated !== replies) this.pages.set(page, updated)
    }
  }

  stop() {
    this.controller?.abort()
    this.controller = undefined
    this.operation = undefined
  }

  prefetch(
    source: CommentReplyPageSource,
    isActive: () => boolean,
    onPage: (replies: any[]) => void,
  ): Promise<void> {
    if (this.operation) return this.operation

    const controller = new AbortController()
    this.controller = controller
    const active = () => !controller.signal.aborted && isActive()
    const operation = new Promise<void>((resolve) => {
      const idle = runWhenIdle(() => {
        controller.signal.removeEventListener('abort', cancel)
        resolve()
      })
      function cancel() {
        idle.dispose()
        resolve()
      }
      controller.signal.addEventListener('abort', cancel, { once: true })
    })
      .then(async () => {
        for (const page of [source.currentPage + 1, source.currentPage - 1]) {
          if (!active()) return
          if (page < 1 || page > source.totalPage || this.pages.has(page)) continue
          const url = new URL('https://api.bilibili.com/x/v2/reply/reply')
          url.search = new URLSearchParams({
            oid: source.oid,
            type: source.type,
            root: source.root,
            pn: String(page),
            ps: String(this.pageSize),
          }).toString()
          const timeout = setTimeout(() => controller.abort(), 15_000)
          try {
            const response = await fetch(url, { credentials: 'include', signal: controller.signal })
            if (!response.ok) throw new Error(`Reply page request failed: HTTP ${response.status}`)
            const result = await response.json()
            if (
              result.code !== 0 ||
              !result.data ||
              (result.data.replies !== null && !Array.isArray(result.data.replies)) ||
              (result.data.page?.num != null && Number(result.data.page.num) !== page) ||
              (result.data.page?.size != null && Number(result.data.page.size) !== this.pageSize)
            ) {
              throw new Error('Reply page response is invalid')
            }
            if (!active()) return
            // 用户切页或原生请求可能先返回；不让预取结果覆盖更新的单页。
            if (!this.pages.has(page)) {
              const replies = result.data.replies ?? []
              this.remember(page, replies)
              onPage(replies)
            }
          } finally {
            clearTimeout(timeout)
          }
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) throw error
      })
      .finally(() => {
        if (this.operation === operation) {
          this.operation = undefined
          this.controller = undefined
        }
      })
    this.operation = operation
    return operation
  }
}
