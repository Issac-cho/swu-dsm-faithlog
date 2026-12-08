'use server'

import { actionFailure, expectedActionError, isSignedOutError } from '@/lib/action-errors'

import { moduleActionError } from '@/lib/community-modules-server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'

export async function claimPerfectWeekBonus(weekStartStr: string) {
  try {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStartStr)) {
      return expectedActionError('유효한 주간 날짜가 아닙니다.')
    }
    const supabase = await createClient()
    const moduleError = await moduleActionError(supabase, 'talent')
    if (moduleError) return moduleError

    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('claimPerfectWeekBonus.preflight.auth', authError)
    if (!user) return expectedActionError('로그인이 필요합니다.')

    // The database validates eligibility and credits the policy amount atomically.
    const { error } = await supabase.rpc('claim_perfect_week_bonus', { p_week_start: weekStartStr })
    if (error) return actionFailure('claimPerfectWeekBonus', error)
    for (const path of ['/app/dashboard', '/app/history', '/app/directory', '/app/cell']) revalidatePath(path)
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('claimPerfectWeekBonus', error)
  }
}
