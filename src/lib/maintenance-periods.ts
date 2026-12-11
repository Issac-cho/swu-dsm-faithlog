export function koreanDateTime(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null
  const date = new Date(value + ':00+09:00')
  if (!Number.isFinite(date.getTime())) return null
  // Round-trip to reject normalized dates such as February 30.
  const local = new Date(date.getTime() + 9 * 3600000).toISOString().slice(0, 16)
  return local === value ? date.toISOString() : null
}

export const periodId = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

export const periodReason = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= 300

export type MaintenancePeriod = {
  id: string; started_at: string; ended_at: string | null; source: 'automatic' | 'manual'
  reason: string; cancelled_at: string | null; cancellation_reason: string | null
}
