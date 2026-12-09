'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { actionFailure, expectedActionError } from '@/lib/action-errors'
import { validChecklistAlarm } from '@/lib/engagement-alarms'
import { validUuid } from '@/lib/notification-items'

export async function saveChecklistAlarm(community: string, value: unknown) {
  try {
    if (!validUuid(community) || !validChecklistAlarm(value)) return expectedActionError('시작 시각·주기·알림 항목을 확인해주세요.')
    const db = await createClient()
    const { error } = await db.rpc('save_checklist_alarm', { p_community: community, p_start: value.start_time, p_interval: value.interval_hours, p_items: value.enabled_items })
    if (error) return actionFailure('saveChecklistAlarm', error)
    revalidatePath('/app/settings')
    return { error: undefined, success: true }
  } catch (error) { return actionFailure('saveChecklistAlarm', error) }
}
export async function setRankAlarmPreference(community: string, kind: string, enabled: boolean) {
  try {
    if (!validUuid(community) || !['cell_overtaken', 'cell_leader'].includes(kind) || typeof enabled !== 'boolean') return expectedActionError('수신 설정을 확인해주세요.')
    const db = await createClient()
    const { error } = await db.rpc('set_rank_alarm_preference', { p_community: community, p_kind: kind, p_enabled: enabled })
    if (error) return actionFailure('setRankAlarmPreference', error)
    revalidatePath('/app/settings')
    return { error: undefined, success: true }
  } catch (error) { return actionFailure('setRankAlarmPreference', error) }
}
export async function saveRankAlarmSettings(community: string, overtaken: boolean, leader: boolean) {
  try {
    if (!validUuid(community) || typeof overtaken !== 'boolean' || typeof leader !== 'boolean') return expectedActionError('설정을 확인해주세요.')
    const db = await createClient()
    const { error } = await db.rpc('save_rank_alarm_settings', { p_community: community, p_overtaken: overtaken, p_leader: leader })
    if (error) return actionFailure('saveRankAlarmSettings', error)
    revalidatePath('/app/notifications/rank-settings')
    return { error: undefined, success: true }
  } catch (error) { return actionFailure('saveRankAlarmSettings', error) }
}
