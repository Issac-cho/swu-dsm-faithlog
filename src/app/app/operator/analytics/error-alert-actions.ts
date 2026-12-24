'use server'

import { createClient } from '@/utils/supabase/server'
import { deviceKey, notificationAdmin, pushConfigured, pushFailure, sendPush } from '@/lib/notifications-server'
import { errorAlertsEnabled } from '@/lib/error-alerts-server'
import { revalidatePath } from 'next/cache'

const failed = { error: '오류 알림 요청을 처리하지 못했습니다. 설정과 연결 상태를 확인해주세요.' }

async function operator() {
  const db = await createClient()
  const { data: { user }, error } = await db.auth.getUser()
  if (error || !user) return null
  const { data, error: accessError } = await db.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle()
  return data && !accessError ? { db, user } : null
}

export async function setErrorAlerts(enabled: boolean): Promise<{ error?: string; success?: boolean }> {
  try {
    if (typeof enabled !== 'boolean') return failed
    const context = await operator()
    if (!context) return { error: '시스템 운영자만 설정할 수 있습니다.' }
    const { error } = await context.db.rpc('set_error_alert_preference', { p_enabled: enabled })
    if (error) return failed
    revalidatePath('/app/operator/analytics')
    return { success: true }
  } catch { return failed }
}

export async function testErrorAlert(): Promise<{ error?: string; success?: boolean }> {
  try {
    const context = await operator()
    if (!context) return { error: '시스템 운영자만 테스트할 수 있습니다.' }
    if (!errorAlertsEnabled() || !pushConfigured()) return { error: '서버의 오류 알림 발송 설정이 필요합니다.' }
    const key = await deviceKey()
    if (!key) return { error: '내 정보에서 현재 기기의 알림을 먼저 등록해주세요.' }
    const db = notificationAdmin()
    const { data, error } = await db.from('push_devices').update({ test_after: new Date(Date.now() + 60000).toISOString() })
      .eq('device_key', key).eq('user_id', context.user.id).eq('active', true).lte('test_after', new Date().toISOString()).select('id,endpoint,keys,updated_at').maybeSingle()
    if (error) return failed
    if (!data) return { error: '현재 기기 등록을 확인하거나 1분 후 다시 시도해주세요.' }
    try {
      await sendPush(data, { title: 'FaithLog 오류 알림 테스트', body: '본인 기기의 오류 알림 수신 확인용입니다. 실제 장애가 아닙니다.', url: '/app/operator/analytics#error-records', tag: 'error-alert-test' }, 60)
      return { success: true }
    } catch (error) {
      if (pushFailure(error).result === 'gone') await db.from('push_devices').update({ active: false }).eq('id', data.id).eq('user_id', context.user.id).eq('updated_at', data.updated_at)
      return { error: '테스트 알림을 접수하지 못했습니다. 기기 등록과 연결 상태를 확인해주세요.' }
    }
  } catch { return failed }
}
