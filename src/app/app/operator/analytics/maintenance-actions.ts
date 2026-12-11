'use server'

import { createClient } from '@/utils/supabase/server'
import { maintenanceConfig } from '@/lib/maintenance'
import { koreanDateTime, periodId, periodReason } from '@/lib/maintenance-periods'
import { revalidatePath } from 'next/cache'

const failed = { error: '점검 구간을 저장하지 못했습니다. SQL 적용 여부와 연결 상태를 확인해주세요.' }

async function operator() {
  if (maintenanceConfig().mode !== 'off') return null
  const db = await createClient()
  const { data: { user }, error } = await db.auth.getUser()
  if (error || !user) return null
  const { data, error: accessError } = await db.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle()
  return data && !accessError ? db : null
}

export async function registerMaintenancePeriod(id: string, start: string, end: string, reason: string): Promise<{ error?: string; success?: boolean }> {
  const from = koreanDateTime(start), to = koreanDateTime(end)
  if (!periodId(id) || !from || !to || from >= to || Date.parse(to) > Date.now() || !periodReason(reason)) {
    return { error: '과거의 올바른 시작·종료 시각과 300자 이내 사유를 입력해주세요.' }
  }
  try {
    const db = await operator()
    if (!db) return { error: '정상 운영 중 시스템 운영자만 변경할 수 있습니다.' }
    const { error } = await db.rpc('register_maintenance_period', { p_id: id, p_start: from, p_end: to, p_reason: reason.trim() })
    if (error) return failed
    revalidatePath('/app/operator/analytics')
    return { success: true }
  } catch { return failed }
}

export async function cancelMaintenancePeriod(id: string, reason: string): Promise<{ error?: string; success?: boolean }> {
  if (!periodId(id) || !periodReason(reason)) return { error: '올바른 구간과 300자 이내 취소 사유를 입력해주세요.' }
  try {
    const db = await operator()
    if (!db) return { error: '정상 운영 중 시스템 운영자만 변경할 수 있습니다.' }
    const { error } = await db.rpc('cancel_maintenance_period', { p_id: id, p_reason: reason.trim() })
    if (error) return failed
    revalidatePath('/app/operator/analytics')
    return { success: true }
  } catch { return failed }
}
