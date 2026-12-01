'use server'

import { moduleActionError } from '@/lib/community-modules-server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'

export async function claimPerfectWeekBonus(weekStartStr: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStartStr)) {
    return { error: '유효한 주간 날짜가 아닙니다.' }
  }
  const supabase = await createClient()
  const moduleError = await moduleActionError(supabase, 'talent')
  if (moduleError) return { error: moduleError }

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: '로그인이 필요합니다.' }

  // The database validates eligibility and credits the policy amount atomically.
  const { error } = await supabase.rpc('claim_perfect_week_bonus', { p_week_start: weekStartStr })
  if (error) {
    console.error('[claimPerfectWeekBonus] Failed to claim reward', error)
    if (['42501', 'PGRST202', '42883'].includes(error.code)) {
      return { error: '보상 지급 설정을 확인해야 합니다. 운영자에게 문의해주세요.' }
    }
    const messages = [
      '로그인이 필요합니다.',
      '유효한 수령 대상 주간이 아닙니다.',
      '소속 공동체를 찾을 수 없습니다.',
      '초기화 이전 주간의 보상은 수령할 수 없습니다.',
      '달란트 기능 활성화 이전 주간의 보상은 수령할 수 없습니다.',
      '공동체에서 이 기능의 사용을 중지했습니다.',
      '해당 주의 기본 항목을 모두 완료해야 보상을 받을 수 있습니다.',
    ]
    return { error: error.code === 'P0001' && messages.includes(error.message)
      ? error.message
      : '보상을 지급하지 못했습니다. 잠시 후 다시 시도해주세요.' }
  }

  revalidatePath('/app/dashboard')
  revalidatePath('/app/history')
  revalidatePath('/app/directory')
  revalidatePath('/app/cell')
  return { success: true }
}
