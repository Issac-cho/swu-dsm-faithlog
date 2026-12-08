import { PRAYER_INTERVAL_HOURS, validNotificationMessage } from './notifications'

export const NOTIFICATION_KINDS = ['community_announcement', 'personal', 'operator_announcement'] as const
export type NotificationKind = typeof NOTIFICATION_KINDS[number]
export type NotificationInput = {
  id: string; kind: NotificationKind; community: string | null; title: string; body: string;
  audience: 'community' | 'self' | 'all' | 'admins'; when: string | null; repeat: number | null; end: string | null;
  mode: 'draft' | 'schedule' | 'now'
}
export type NotificationItem = {
  id: string; kind: NotificationKind; community_id: string | null; title: string; body: string; audience: NotificationInput['audience'];
  scheduled_at: string | null; next_run_at: string | null; repeat_hours: number | null; end_date: string | null;
  state: string; created_at: string; published_at: string | null;
  counts: { total: number; accounts: number; accepted: number; skipped: number; pending: number; failed: number }
  events?: { action: string; actor: string; at: string }[]
}
export const ITEM_STATES: Record<string, string> = {
  draft: '초안', scheduled: '예약됨', sending: '발송 중', sent: '처리 완료', paused: '중지됨', held: '권한 변경으로 보류',
  cancelled: '취소됨', expired: '기간 만료·미발송', deleted: '삭제됨',
}
export function isNotificationKind(value: unknown): value is NotificationKind {
  return NOTIFICATION_KINDS.some(kind => kind === value)
}
export function validUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}
export function validNotificationInput(value: unknown): value is NotificationInput {
  if (!value || typeof value !== 'object') return false
  const n = value as NotificationInput
  if (!validUuid(n.id) || !isNotificationKind(n.kind) || !validNotificationMessage(n) || !['draft', 'schedule', 'now'].includes(n.mode)) return false
  if (n.kind === 'community_announcement' ? !validUuid(n.community) || n.audience !== 'community' : n.community !== null) return false
  if (n.kind === 'operator_announcement' && !['all', 'admins'].includes(n.audience)) return false
  if (n.kind === 'personal' && (n.audience !== 'self' || n.mode === 'now')) return false
  if (n.kind !== 'personal' && (n.repeat !== null || n.end !== null)) return false
  if (n.repeat !== null && !PRAYER_INTERVAL_HOURS.some(h => h === n.repeat)) return false
  if (n.end !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(n.end) || Number.isNaN(Date.parse(n.end)) || new Date(n.end).toISOString().slice(0, 10) !== n.end)) return false
  if (n.when !== null && (typeof n.when !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(n.when) || Number.isNaN(Date.parse(n.when)))) return false
  return n.mode !== 'schedule' || n.when !== null
}
export function notificationAudience(kind: NotificationKind, selected: NotificationInput['audience']) {
  return kind === 'personal' ? 'self' : kind === 'community_announcement' ? 'community' : selected
}
export function koreanDateTime(value: string | null) {
  return value ? new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '미설정'
}
export function koreanInputTime(value: string | null) {
  return value ? new Date(Date.parse(value) + 9 * 3600000).toISOString().slice(0, 16) : ''
}
export function personalNextRun(item: Pick<NotificationItem, 'state' | 'scheduled_at' | 'repeat_hours' | 'next_run_at' | 'end_date'>, now = Date.now()) {
  if (item.state !== 'scheduled' || !item.scheduled_at) return null
  const start = Date.parse(item.scheduled_at)
  const next = item.repeat_hours && start <= now ? start + (Math.floor((now - start) / (item.repeat_hours * 3600000)) + 1) * item.repeat_hours * 3600000 : start
  const cutoff = item.end_date ? Date.parse(`${item.end_date}T23:59:59.999+09:00`) : Infinity
  return next <= cutoff ? new Date(next).toISOString() : null
}
