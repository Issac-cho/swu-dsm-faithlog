'use server'

import { createClient } from '@/utils/supabase/server'
import { validPrayerNotification } from '@/lib/notifications'
import { revalidatePath } from 'next/cache'

export async function savePrayerNotification(value: unknown) {
  if (!validPrayerNotification(value)) return { error: '시작 시각·알림 주기와 문구(제목 40자·본문 160자)를 확인해주세요. 같은 문구는 중복 등록할 수 없습니다.' }
  const db = await createClient()
  const { error } = await db.rpc('save_recurring_prayer_notification', { p_community: value.community_id,
    p_campaign: value.campaign_id, p_start_time: value.start_time, p_interval_hours: value.interval_hours,
    p_messages: value.messages.map(m => ({ title: m.title.trim(), body: m.body.trim() })), p_enabled: value.enabled })
  if (error) return { error: '저장하지 못했습니다. 관리자 권한, 모듈과 차수를 확인해주세요.' }
  revalidatePath('/app/admin')
  revalidatePath(`/app/operator/communities/${value.community_id}/manage`)
  return { success: true }
}

export async function saveNotificationPreference(community: string, enabled: boolean) {
  if (typeof community !== 'string' || typeof enabled !== 'boolean') return { error: '입력을 확인해주세요.' }
  const db = await createClient()
  const { error } = await db.rpc('save_notification_preference', { p_community: community, p_enabled: enabled })
  if (error) return { error: '수신 설정을 저장하지 못했습니다. 공동체 소속과 알림 모듈을 확인해주세요.' }
  revalidatePath('/app/settings')
  return { success: true }
}
