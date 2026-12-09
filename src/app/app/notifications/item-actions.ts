'use server'

import { actionFailure, expectedActionError } from '@/lib/action-errors'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { isNotificationKind, validNotificationInput, validUuid, type NotificationKind } from '@/lib/notification-items'

function refresh() {
  revalidatePath('/app/notifications/manage')
  revalidatePath('/app/settings')
}
export async function saveNotificationItem(value: unknown) {
  try {
    if (!validNotificationInput(value)) return expectedActionError('제목·본문·발송 대상과 예약 시각을 확인해주세요.')
    if (value.kind === 'personal') return expectedActionError('개인 알림은 내 정보의 체크리스트 알림 설정에서 변경해주세요.')
    const db = await createClient()
    const { data, error } = await db.rpc('save_notification_item', { p_id: value.id, p_kind: value.kind, p_community: value.community,
      p_title: value.title.trim(), p_body: value.body.trim(), p_audience: value.audience, p_when: value.when,
      p_repeat: value.repeat, p_end: value.end, p_mode: value.mode })
    if (error) return actionFailure('saveNotificationItem', error)
    refresh()
    return { error: undefined, success: true, id: data as string }
  } catch (error) {
    return actionFailure('saveNotificationItem', error)
  }
}
export async function controlNotificationItem(id: string, action: string) {
  try {
    if (!validUuid(id) || !['cancel', 'pause', 'resume', 'delete'].includes(action)) return expectedActionError('요청을 확인해주세요.')
    const db = await createClient()
    const { error } = await db.rpc('control_notification_item', { p_id: id, p_action: action })
    if (error) return actionFailure('controlNotificationItem', error)
    refresh()
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('controlNotificationItem', error)
  }
}
export async function previewNotificationAudience(kind: NotificationKind, community: string | null, audience: string) {
  try {
    if (!isNotificationKind(kind) || (kind === 'community_announcement' ? !validUuid(community) || audience !== 'community' : community !== null) ||
      (kind === 'personal' && audience !== 'self') || (kind === 'operator_announcement' && !['all', 'admins'].includes(audience))) return expectedActionError('발송 대상을 확인해주세요.')
    const db = await createClient()
    const { data, error } = await db.rpc('notification_audience_preview', { p_kind: kind, p_community: community, p_audience: audience })
    if (error) return actionFailure('previewNotificationAudience', error)
    return { error: undefined, data: data as { accounts: number; subscribed: number; devices: number } }
  } catch (error) {
    return actionFailure('previewNotificationAudience', error)
  }
}
export async function setExtraNotificationPreference(kind: string, community: string | null, enabled: boolean) {
  try {
    if (!isNotificationKind(kind) || typeof enabled !== 'boolean' || (kind === 'community_announcement' ? !validUuid(community) : community !== null)) return expectedActionError('수신 설정을 확인해주세요.')
    const db = await createClient()
    const { error } = await db.rpc('set_notification_preference', { p_kind: kind, p_community: community, p_enabled: enabled })
    if (error) return actionFailure('setExtraNotificationPreference', error)
    refresh()
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('setExtraNotificationPreference', error)
  }
}
