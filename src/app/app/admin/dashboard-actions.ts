'use server'

import { actionFailure, expectedActionError, isSignedOutError } from '@/lib/action-errors'

import { createClient } from '@/utils/supabase/server'
import { isDashboardLayout } from '@/lib/dashboard-layout'
import { revalidatePath } from 'next/cache'

export async function updateDashboardLayout(communityId: string, cards: unknown) {
  try {
    if (!isDashboardLayout(cards)) return expectedActionError('올바른 대시보드 구성을 선택해주세요.')
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('updateDashboardLayout.preflight.auth', authError)
    if (!user) return expectedActionError('로그인이 필요합니다.')
    // The RPC checks admin privileges for this specific community, including direct calls.
    const { error } = await supabase.rpc('set_community_dashboard_layout', { p_community_id: communityId, p_cards: cards })
    if (error) return actionFailure('updateDashboardLayout', error)
    revalidatePath('/app', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('updateDashboardLayout', error)
  }
}
