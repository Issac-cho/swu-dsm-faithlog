export const DEFAULT_PRAYER_MESSAGES = [
  { title: '함께 기도해요 🙏', body: '📢 무릎 출근 시간입니다! 함께 기도해요.' },
  { title: '오늘의 기도 시간', body: '오늘도 누군가는 우리의 기도를 기다리고 있습니다.' },
  { title: '기도하러 출동! 🔥', body: '스크롤 잠깐 멈춰! 기도할 시간이다!' },
  { title: '마음을 모아요 💌', body: '하나님께 안부 인사 드릴 시간이에요.' },
]

export type NotificationMessage = { title: string; body: string }
export const PRAYER_INTERVAL_HOURS = [24, 12, 6, 3, 2, 1] as const
export type PrayerNotification = {
  community_id: string; campaign_id: string; start_time: string; interval_hours: number; messages: NotificationMessage[]; enabled: boolean
}
export type StoredPrayerNotification = Omit<PrayerNotification, 'start_time' | 'interval_hours'> & {
  times: string[]; start_time: string | null; interval_hours: number | null
}

export function prayerNotificationTimes(start: string, interval: number): string[] {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !PRAYER_INTERVAL_HOURS.some(h => h === interval)) return []
  const [hours, minutes] = start.split(':').map(Number)
  return Array.from({ length: 24 / interval }, (_, i) => {
    const hour = (hours + i * interval) % 24
    return `${String(hour).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
  })
}

export function validNotificationMessage(value: unknown): value is NotificationMessage {
  if (!value || typeof value !== 'object') return false
  const m = value as NotificationMessage
  const length = (s: string) => [...new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(s)].length
  return typeof m.title === 'string' && typeof m.body === 'string' &&
    m.title.trim().length > 0 && m.body.trim().length > 0 && length(m.title) <= 40 && length(m.body) <= 160 &&
    m.title.length <= 400 && m.body.length <= 1600
}

export function moveNotificationMessage<T>(messages: readonly T[], from: number, to: number): T[] {
  const next = [...messages]
  if (from < 0 || to < 0 || from >= next.length || to >= next.length) return next
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

export function validPrayerNotification(value: unknown): value is PrayerNotification {
  if (!value || typeof value !== 'object') return false
  const v = value as PrayerNotification
  return typeof v.community_id === 'string' && typeof v.campaign_id === 'string' &&
    typeof v.enabled === 'boolean' && typeof v.start_time === 'string' && prayerNotificationTimes(v.start_time, v.interval_hours).length > 0 &&
    Array.isArray(v.messages) && v.messages.length >= 1 && v.messages.length <= 30 && v.messages.every(validNotificationMessage) &&
    new Set(v.messages.map(m => JSON.stringify([m.title.trim(), m.body.trim()]))).size === v.messages.length
}

// Only browser push providers are accepted; a supplied endpoint must never become an arbitrary server request.
export function validPushSubscription(value: unknown): value is { endpoint: string; keys: { auth: string; p256dh: string } } {
  if (!value || typeof value !== 'object') return false
  const v = value as { endpoint?: string; keys?: { auth?: string; p256dh?: string } }
  if (typeof v.endpoint !== 'string' || v.endpoint.length > 2048) return false
  try {
    const u = new URL(v.endpoint)
    if (u.protocol !== 'https:' || u.port || u.username || u.password || u.hash) return false
    if (!(u.hostname === 'fcm.googleapis.com' || u.hostname === 'updates.push.services.mozilla.com' ||
      u.hostname === 'web.push.apple.com' || u.hostname.endsWith('.push.apple.com') ||
      u.hostname === 'wns.windows.com' || u.hostname.endsWith('.notify.windows.com'))) return false
  } catch { return false }
  return typeof v.keys?.auth === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v.keys.auth) &&
    typeof v.keys.p256dh === 'string' && /^[A-Za-z0-9_-]{87}$/.test(v.keys.p256dh)
}

export function notificationPath(campaign: string) {
  return `/app/notifications/open?campaign=${encodeURIComponent(campaign)}`
}
