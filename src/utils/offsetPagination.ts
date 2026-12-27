/**
 * 页码接口按服务端记录数定位。删除使后续条目向前移动，下一次从包含缺口的页
 * 继续读取；占位卡、撤销以及跨页重复不参与服务端偏移量计算。
 */
export function createOffsetPagination(pageSize: number) {
  let nextPage = 1
  let consumed = 0
  let pendingChanges = 0
  let loadRequested = false
  const duplicatePages = new Set<string>()
  const seen = new Set<string>()

  // 服务端可能已完成删除，确认响应却晚于下一页。写入期间不能接受按旧偏移读取的页。
  // 多个并发操作共享一个续载请求，失败也要释放等待中的翻页。
  function pause(loading: boolean) {
    pendingChanges++
    loadRequested ||= loading
  }

  function deferLoad() {
    if (!pendingChanges) return false
    loadRequested = true
    return true
  }

  function resume() {
    pendingChanges--
    if (pendingChanges || !loadRequested) return false
    loadRequested = false
    return true
  }

  function remove(count: number) {
    consumed = Math.max(0, consumed - count)
    nextPage = Math.floor(consumed / pageSize) + 1
    duplicatePages.clear()
  }

  function accept<T>(items: T[], getKey: (item: T) => string, hasMore?: boolean) {
    const added: T[] = []
    for (const item of items) {
      if (item == null) continue
      const key = getKey(item)
      if (seen.has(key)) continue
      seen.add(key)
      added.push(item)
    }
    consumed = (nextPage - 1) * pageSize + items.length
    nextPage++
    // 连续撤销可能产生多页合法重叠。仅在读到相同的无进展页时终止。
    if (added.length) duplicatePages.clear()
    else {
      const signature = items
        .filter((item) => item != null)
        .map(getKey)
        .join(',')
      if (duplicatePages.has(signature)) return { added, hasMore: false }
      duplicatePages.add(signature)
    }
    return {
      added,
      hasMore: items.length > 0 && (hasMore ?? items.length >= pageSize),
    }
  }

  return {
    get nextPage() {
      return nextPage
    },
    accept,
    remove,
    pause,
    deferLoad,
    resume,
  }
}
