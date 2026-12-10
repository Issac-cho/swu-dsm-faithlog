export type PostUnreadStatus = { userId: string; count: number; unreadIds: string[] }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isPostUnreadStatus(value: unknown): value is PostUnreadStatus {
  if (!value || typeof value !== 'object') return false
  const v = value as PostUnreadStatus
  return typeof v.userId === 'string' && uuid.test(v.userId) && Number.isSafeInteger(v.count) && v.count >= 0
    && Array.isArray(v.unreadIds) && v.unreadIds.length === v.count
    && v.unreadIds.every(id => typeof id === 'string' && uuid.test(id)) && new Set(v.unreadIds).size === v.count
}

export function unreadBadgeLabel(count: number) { return count > 99 ? '99+' : String(count) }
