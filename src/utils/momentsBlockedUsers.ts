export interface MomentsBlockedUser {
  mid: string
  name: string
  face: string
}

export function normalizeMomentsBlockedUsers(value: unknown): MomentsBlockedUser[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const normalized: MomentsBlockedUser[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const record = item as Partial<MomentsBlockedUser>
    const mid = String(record.mid ?? '').trim()
    if (!mid || !/^\d+$/.test(mid) || seen.has(mid)) continue
    seen.add(mid)
    normalized.push({
      mid,
      name: String(record.name ?? '').trim() || `UID ${mid}`,
      face: String(record.face ?? '').trim(),
    })
  }
  return normalized
}

export function isMomentsBlockedUser(
  mid: string | number | undefined | null,
  list: readonly MomentsBlockedUser[],
): boolean {
  if (mid === undefined || mid === null) return false
  const normalizedMid = String(mid).trim()
  if (!normalizedMid) return false
  return list.some((user) => user.mid === normalizedMid)
}
