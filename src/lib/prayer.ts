export type PrayerCampaign = {
  id: string; community_id: string; start_date: string; end_date: string; target_minutes: number
}

export function validDate(value: string): boolean {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
}

export function prayerMinutes(hours: string, minutes: string): number | null {
  if (typeof hours !== 'string' || typeof minutes !== 'string') return null
  if (!/^\d+$/.test(hours || '0') || !/^\d+$/.test(minutes || '0')) return null
  const h = Number(hours || 0), m = Number(minutes || 0)
  const total = h * 60 + m
  return m < 60 && Number.isSafeInteger(total) && total <= 1440 ? total : null
}

export function prayerTime(minutes: number): string {
  return `${Math.floor(minutes / 60).toLocaleString('ko-KR')}시간 ${minutes % 60}분`
}
