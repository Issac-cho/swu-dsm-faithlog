import { PRAYER_INTERVAL_HOURS } from './notifications'

export const CHECKLIST_ALARM_ITEMS = ['통독', '기도', '큐티', '적용'] as const
export type ChecklistAlarmItem = typeof CHECKLIST_ALARM_ITEMS[number]
export type ChecklistAlarm = { start_time: string; interval_hours: number; enabled_items: ChecklistAlarmItem[] }
export function validChecklistAlarm(value: unknown): value is ChecklistAlarm {
  if (!value || typeof value !== 'object') return false
  const v = value as ChecklistAlarm
  return typeof v.start_time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.start_time) &&
    PRAYER_INTERVAL_HOURS.some(h => h === v.interval_hours) && Array.isArray(v.enabled_items) &&
    v.enabled_items.every(item => CHECKLIST_ALARM_ITEMS.some(name => name === item)) && new Set(v.enabled_items).size === v.enabled_items.length
}
export type CellTotal = { cell_id: string; cell_name: string; total_talent: number }
export function rankCellTotals<T extends CellTotal>(cells: readonly T[]) {
  const sorted = [...cells].sort((a, b) => b.total_talent - a.total_talent || a.cell_id.localeCompare(b.cell_id))
  let rank = 0
  return sorted.map((cell, i) => {
    if (i === 0 || cell.total_talent !== sorted[i - 1].total_talent) rank = i + 1
    return { ...cell, rank }
  })
}
