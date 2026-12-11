import type Browser from 'webextension-polyfill'

import type { SeenChange, SeenRecords } from '~/logic/momentsSeenStorage'
import { applySeenChange, readSeenRecords, trimSeenRecords } from '~/logic/momentsSeenStorage'

const STORAGE_KEY = 'bewlycat:incognitoMomentsSeen:v1'

export function createPrivateMomentsSeen(
  storage?: Pick<Browser.Storage.StorageArea, 'get' | 'set'>,
  windows?: Pick<Browser.Windows.Static, 'getAll'>,
) {
  let windowIds: Set<number> | undefined
  let records: SeenRecords = {}
  let dirty = false
  let restored = false
  const pending: Array<{ account: string; change: SeenChange; at: number }> = []

  async function persist() {
    if (!dirty || !restored || !storage || !windowIds) return
    try {
      await storage.set({ [STORAGE_KEY]: { windowIds: [...windowIds], records } })
      dirty = false
    } catch {
      // Retry on the next operation. A cold worker also verifies window continuity before restoring.
    }
  }

  async function livePrivateWindows() {
    const live = await windows?.getAll({})
    return new Set(live?.flatMap((win) => (win.incognito && win.id !== undefined ? [win.id] : [])))
  }

  async function initialize(senderWindow?: number) {
    if (!windowIds) {
      try {
        windowIds = windows
          ? await livePrivateWindows()
          : new Set(senderWindow === undefined ? [] : [senderWindow])
      } catch {
        if (senderWindow === undefined) return
        windowIds = new Set([senderWindow])
      }
    }
    if (restored) return
    let saved: unknown
    try {
      saved = storage ? (await storage.get(STORAGE_KEY))[STORAGE_KEY] : undefined
    } catch {
      return
    }
    restored = true
    const live = windowIds
    // Legacy records have no window identity. Only restore when an old private window is still alive.
    const previous =
      saved && typeof saved === 'object' && 'windowIds' in saved && Array.isArray(saved.windowIds)
        ? saved.windowIds.filter((id): id is number => Number.isInteger(id))
        : undefined
    if (
      previous?.some((id) => live.has(id)) &&
      saved &&
      typeof saved === 'object' &&
      'records' in saved
    )
      records = readSeenRecords(saved.records)
    for (const op of pending) applySeenChange(records, op.account, op.change, op.at)
    if (pending.length) {
      records = trimSeenRecords(records)
      dirty = true
    }
    pending.length = 0
    dirty ||=
      Boolean(saved) &&
      (!previous || previous.length !== live.size || previous.some((id) => !live.has(id)))
  }

  async function access(account: string, windowId: number | undefined, change?: SeenChange) {
    if (windowId === undefined || windowId < 0) return null
    await initialize(windowId)
    if (!windowIds) return null
    if (!windowIds.has(windowId)) {
      // Window creation and content-script messages can arrive in either order.
      const live = windows ? await livePrivateWindows().catch(() => undefined) : undefined
      if (!live?.has(windowId)) return null
      if (![...windowIds].some((id) => live.has(id))) {
        records = {}
        pending.length = 0
      }
      windowIds = live
      dirty = true
    }
    const at = Date.now()
    if (change && !restored) pending.push({ account, change, at })
    if (change && applySeenChange(records, account, change, at)) {
      records = trimSeenRecords(records)
      dirty = true
    }
    await persist()
    return records[account]?.seenDynId ?? null
  }

  async function opened(id: number) {
    await initialize(id)
    if (windowIds && !windowIds.has(id)) {
      windowIds.add(id)
      dirty = true
    }
    await persist()
  }

  async function closed(id: number) {
    await initialize()
    if (windowIds?.delete(id)) {
      if (!windowIds.size) {
        records = {}
        pending.length = 0
      }
      dirty = true
    }
    await persist()
  }

  return { access, opened, closed }
}
