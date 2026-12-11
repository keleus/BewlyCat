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

  async function persist() {
    if (!dirty || !storage || !windowIds) return
    try {
      await storage.set({ [STORAGE_KEY]: { windowIds: [...windowIds], records } })
      dirty = false
    } catch {
      // Retry on the next operation. A cold worker also verifies window continuity before restoring.
    }
  }

  async function initialize(senderWindow?: number) {
    if (windowIds) return
    let liveIds: number[]
    try {
      const live = await windows?.getAll({})
      liveIds =
        live?.flatMap((win) => (win.incognito && win.id !== undefined ? [win.id] : [])) ?? []
    } catch {
      if (senderWindow === undefined) return
      liveIds = [senderWindow]
    }
    if (!windows && senderWindow !== undefined) liveIds = [senderWindow]
    const live = new Set(liveIds)
    const saved = storage ? (await storage.get(STORAGE_KEY))[STORAGE_KEY] : undefined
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
    windowIds = live
    dirty =
      Boolean(saved) &&
      (!previous || previous.length !== live.size || previous.some((id) => !live.has(id)))
  }

  async function access(account: string, windowId: number | undefined, change?: SeenChange) {
    if (windowId === undefined || windowId < 0) return null
    await initialize(windowId)
    if (!windowIds?.has(windowId)) return null
    if (change && applySeenChange(records, account, change, Date.now())) {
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
      if (!windowIds.size) records = {}
      dirty = true
    }
    await persist()
  }

  return { access, opened, closed }
}
