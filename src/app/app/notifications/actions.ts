'use server'

import { actionFailure, expectedActionError } from '@/lib/action-errors'

import { createClient } from '@/utils/supabase/server'
import { validPrayerNotification } from '@/lib/notifications'
import { revalidatePath } from 'next/cache'

export async function savePrayerNotification(value: unknown) {
  try {
    if (!validPrayerNotification(value)) return expectedActionError('시작 시각·알림 주기와 문구(제목 40자·본문 160자)를 확인해주세요. 같은 문구는 중복 등록할 수 없습니다.')
    const db = await createClient()
    const { error } = await db.rpc('save_recurring_prayer_notification', { p_community: value.community_id,
      p_campaign: value.campaign_id, p_start_time: value.start_time, p_interval_hours: value.interval_hours,
      p_messages: value.messages.map(m => ({ title: m.title.trim(), body: m.body.trim() })), p_enabled: value.enabled })
    if (error) return actionFailure('savePrayerNotification', error)
    revalidatePath('/app/admin')
    revalidatePath(`/app/operator/communities/${value.community_id}/manage`)
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('savePrayerNotification', error)
  }
}

export async function saveNotificationPreference(community: string, enabled: boolean) {
  try {
    if (typeof community !== 'string' || typeof enabled !== 'boolean') return expectedActionError('입력을 확인해주세요.')
    const db = await createClient()
    const { error } = await db.rpc('save_notification_preference', { p_community: community, p_enabled: enabled })
    if (error) return actionFailure('saveNotificationPreference', error)
    revalidatePath('/app/settings')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('saveNotificationPreference', error)
  }
}
