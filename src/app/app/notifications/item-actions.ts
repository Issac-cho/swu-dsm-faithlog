'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { isNotificationKind, validNotificationInput, validUuid, type NotificationKind } from '@/lib/notification-items'

function refresh() {
  revalidatePath('/app/notifications/manage')
  revalidatePath('/app/settings')
}
export async function saveNotificationItem(value: unknown) {
  if (!validNotificationInput(value)) return { error: '제목·본문·발송 대상과 예약 시각을 확인해주세요.' }
  const db = await createClient()
  const { data, error } = await db.rpc('save_notification_item', { p_id: value.id, p_kind: value.kind, p_community: value.community,
    p_title: value.title.trim(), p_body: value.body.trim(), p_audience: value.audience, p_when: value.when,
    p_repeat: value.repeat, p_end: value.end, p_mode: value.mode })
  if (error) return { error: '저장하지 못했습니다. 권한·알림 모듈·미래 시각·활성 개인 예약 한도(10개)를 확인해주세요.' }
  refresh()
  return { success: true, id: data as string }
}
export async function controlNotificationItem(id: string, action: string) {
  if (!validUuid(id) || !['cancel', 'pause', 'resume', 'delete'].includes(action)) return { error: '요청을 확인해주세요.' }
  const db = await createClient()
  const { error } = await db.rpc('control_notification_item', { p_id: id, p_action: action })
  if (error) return { error: '변경하지 못했습니다. 권한과 현재 알림 상태를 확인해주세요.' }
  refresh()
  return { success: true }
}
export async function previewNotificationAudience(kind: NotificationKind, community: string | null, audience: string) {
  if (!isNotificationKind(kind) || (kind === 'community_announcement' ? !validUuid(community) || audience !== 'community' : community !== null) ||
    (kind === 'personal' && audience !== 'self') || (kind === 'operator_announcement' && !['all', 'admins'].includes(audience))) return { error: '발송 대상을 확인해주세요.' }
  const db = await createClient()
  const { data, error } = await db.rpc('notification_audience_preview', { p_kind: kind, p_community: community, p_audience: audience })
  if (error) return { error: '대상 규모를 확인하지 못했습니다. 권한과 연결 상태를 확인해주세요.' }
  return { data: data as { accounts: number; subscribed: number; devices: number } }
}
export async function setExtraNotificationPreference(kind: string, community: string | null, enabled: boolean) {
  if (!isNotificationKind(kind) || typeof enabled !== 'boolean' || (kind === 'community_announcement' ? !validUuid(community) : community !== null)) return { error: '수신 설정을 확인해주세요.' }
  const db = await createClient()
  const { error } = await db.rpc('set_notification_preference', { p_kind: kind, p_community: community, p_enabled: enabled })
  if (error) return { error: '수신 설정을 저장하지 못했습니다. 소속과 공동체 알림 모듈을 확인해주세요.' }
  refresh()
  return { success: true }
}
