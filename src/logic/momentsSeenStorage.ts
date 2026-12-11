import type Browser from 'webextension-polyfill'

export type MomentsStorageArea = Pick<Browser.Storage.StorageArea, 'get' | 'set' | 'remove'>
export interface SeenChange {
  dynId: string | null
  ifNotNewerThan?: string
}
interface SeenEntry {
  seenDynId: string
  updatedAt: number
}
interface PendingChange extends SeenChange {
  account: string
  at: number
}
export type SeenRecords = Record<string, SeenEntry>

const RECORDS = 'bewlycat:momentsLastSeenProgress:v1'
const PENDING = RECORDS + ':pending:'
const REVISION = RECORDS + ':revision'
const CHECKPOINT = RECORDS + ':checkpoint'
const MAX_ACCOUNTS = 8

function newStorageId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) =>
    n.toString(16).padStart(8, '0'),
  ).join('')
}

function isPendingChange(value: unknown): value is PendingChange {
  if (!value || typeof value !== 'object') return false
  const change = value as Partial<PendingChange>
  return (
    typeof change.account === 'string' &&
    Number.isFinite(change.at) &&
    (isSeenId(change.dynId) ||
      (change.dynId === null &&
        (change.ifNotNewerThan === undefined || isSeenId(change.ifNotNewerThan))))
  )
}

function checkpoint(value: unknown) {
  if (
    !value ||
    typeof value !== 'object' ||
    !('revision' in value) ||
    typeof value.revision !== 'string'
  )
    return
  return {
    revision: value.revision,
    keys: 'keys' in value && Array.isArray(value.keys) ? value.keys : [],
  }
}

export function isSeenId(value: unknown): value is string {
  return typeof value === 'string' && /^\d+$/.test(value)
}

export function readSeenRecords(value: unknown): SeenRecords {
  const records: SeenRecords = Object.create(null)
  if (!value || typeof value !== 'object') return records
  for (const [key, entry] of Object.entries(value)) {
    if (entry && isSeenId(entry.seenDynId) && Number.isFinite(entry.updatedAt))
      records[key] = { seenDynId: entry.seenDynId, updatedAt: entry.updatedAt }
  }
  return records
}

export function applySeenChange(
  records: SeenRecords,
  account: string,
  change: SeenChange,
  at: number,
): boolean {
  const existing = records[account]?.seenDynId
  if (change.dynId !== null) {
    if (!isSeenId(change.dynId) || (existing && BigInt(existing) >= BigInt(change.dynId)))
      return false
    records[account] = { seenDynId: change.dynId, updatedAt: at }
  } else {
    if (
      !existing ||
      (change.ifNotNewerThan !== undefined &&
        (!isSeenId(change.ifNotNewerThan) || BigInt(existing) > BigInt(change.ifNotNewerThan)))
    )
      return false
    delete records[account]
  }
  return true
}

export function trimSeenRecords(records: SeenRecords): SeenRecords {
  return Object.fromEntries(
    Object.entries(records)
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, MAX_ACCOUNTS),
  )
}

/** Only the background replaces the account map. Disconnected tabs append uniquely keyed changes. */
export function createMomentsSeenStorage(
  storage: MomentsStorageArea | undefined,
  background: boolean,
) {
  let cached: SeenRecords = {}
  let lastChangeAt = 0
  const unsaved = new Map<string, PendingChange>()

  async function flushPending(): Promise<boolean> {
    if (!unsaved.size) return true
    if (!storage) return false
    const entries = [...unsaved]
    try {
      await storage.set({ ...Object.fromEntries(entries), [REVISION]: newStorageId() })
      for (const [id] of entries) unsaved.delete(id)
      return true
    } catch {
      return false
    }
  }

  async function read() {
    if (!storage) return
    const keys = [RECORDS, REVISION, CHECKPOINT]
    let data = await storage.get(keys)
    const revision = data[REVISION]
    if (typeof revision !== 'string' || revision === checkpoint(data[CHECKPOINT])?.revision)
      return { records: readSeenRecords(data[RECORDS]), pendingKeys: [], revision: undefined }

    // Enumeration only occurs after a fallback write. Prefer listing keys to loading unrelated data.
    const area = storage as MomentsStorageArea & { getKeys?: () => Promise<string[]> }
    const pendingKeys = area.getKeys
      ? (await area.getKeys()).filter((key) => key.startsWith(PENDING))
      : undefined
    data = await storage.get(pendingKeys ? [...keys, ...pendingKeys] : null)
    const records = readSeenRecords(data[RECORDS])
    const applied = new Set(checkpoint(data[CHECKPOINT])?.keys)
    const entries = Object.entries(data).filter(
      (entry): entry is [string, PendingChange] =>
        entry[0].startsWith(PENDING) && isPendingChange(entry[1]),
    )
    entries.sort(([a, x], [b, y]) => x.at - y.at || a.localeCompare(b))
    for (const [id, change] of entries) {
      if (applied.has(id)) continue
      lastChangeAt = Math.max(lastChangeAt, change.at)
      applySeenChange(records, change.account, change, change.at)
    }
    return { records, pendingKeys: entries.map(([id]) => id), revision }
  }

  async function access(account: string, change?: SeenChange): Promise<string | null> {
    await flushPending()
    const snapshot = await read().catch(() => undefined)
    const records = snapshot?.records ?? cached
    for (const op of unsaved.values()) applySeenChange(records, op.account, op, op.at)
    const at = Math.max(Date.now(), lastChangeAt + 1)
    const changed = change && applySeenChange(records, account, change, at)
    if (change) lastChangeAt = at
    cached = trimSeenRecords(records)

    if (background && snapshot && storage && (changed || snapshot.revision || unsaved.size)) {
      try {
        const keys = snapshot.pendingKeys
        // Commit the applied IDs with the snapshot. A worker restart between set and remove
        // must never replay an old clear over a later advance.
        await storage.set({
          [RECORDS]: cached,
          ...(snapshot.revision ? { [CHECKPOINT]: { revision: snapshot.revision, keys } } : {}),
        })
        if (keys.length) await storage.remove(keys).catch(() => {})
        unsaved.clear()
        return cached[account]?.seenDynId ?? null
      } catch {
        // Leave existing records intact and retry the mutation through its own storage key.
      }
    }
    if (change && (changed || !snapshot)) {
      unsaved.set(PENDING + newStorageId(), { ...change, account, at })
      await flushPending()
    }
    return cached[account]?.seenDynId ?? null
  }
  return { access, flushPending }
}
