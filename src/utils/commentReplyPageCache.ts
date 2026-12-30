import { runWhenIdle } from './lazyLoad'

const MAX_CACHED_REPLY_PAGES = 5

export interface CommentReplyPageSource {
  oid: string
  type: string
  root: string
  currentPage: number
  totalPage: number
  hasUser?: boolean
}

export interface CommentReplyCachedPageFoldMeta {
  hasFoldMeta: boolean
  fold: any | null
}

export interface CommentReplyCachedPageEntry {
  replies: any[]
  hasFoldMeta: boolean
  fold: any | null
}

/** 完整单页缓存与可中断的顺序预取；不操作原生 renderer 的页码或列表。 */
export class CommentReplyPageCache {
  private readonly pages = new Map<number, CommentReplyCachedPageEntry>()
  private controller?: AbortController
  private operation?: Promise<void>

  constructor(readonly pageSize: number) {}

  getEntry(page: number): CommentReplyCachedPageEntry | undefined {
    const entry = this.pages.get(page)
    if (entry !== undefined) {
      this.pages.delete(page)
      this.pages.set(page, entry)
    }
    return entry
  }

  remember(page: number, replies: any[], foldMeta?: CommentReplyCachedPageFoldMeta) {
    const existing = this.pages.get(page)
    const entry: CommentReplyCachedPageEntry = foldMeta
      ? {
          replies,
          hasFoldMeta: foldMeta.hasFoldMeta,
          fold: foldMeta.hasFoldMeta ? (foldMeta.fold ?? null) : null,
        }
      : {
          replies,
          hasFoldMeta: existing?.hasFoldMeta ?? false,
          fold: existing?.hasFoldMeta ? existing.fold : null,
        }
    this.pages.delete(page)
    this.pages.set(page, entry)
    while (this.pages.size > MAX_CACHED_REPLY_PAGES)
      this.pages.delete(this.pages.keys().next().value!)
  }

  updateReplies(update: (replies: any[]) => any[]) {
    for (const [page, entry] of this.pages) {
      const updated = update(entry.replies)
      if (updated !== entry.replies) this.pages.set(page, { ...entry, replies: updated })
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
          const existing = this.pages.get(page)
          if (page < 1 || page > source.totalPage || (existing && existing.hasFoldMeta)) continue
          const url = new URL('https://api.bilibili.com/x/v2/reply/reply')
          url.search = new URLSearchParams({
            oid: source.oid,
            type: source.type,
            root: source.root,
            pn: String(page),
            ps: String(this.pageSize),
            enable_fold: '1',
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
            // 用户切页或原生请求可能先返回；不让预取结果覆盖已带折叠元数据的更新单页。
            const latest = this.pages.get(page)
            if (!latest || !latest.hasFoldMeta) {
              const replies = result.data.replies ?? []
              const offset = result.data.fold_card?.fold_pagination?.offset
              const fold =
                offset && source.hasUser
                  ? {
                      paginationStr: JSON.stringify({ offset }),
                      expanded: false,
                      loaded: false,
                      loading: false,
                      list: [],
                    }
                  : null
              this.remember(page, replies, { hasFoldMeta: true, fold })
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
