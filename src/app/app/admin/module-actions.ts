'use server'

import { actionFailure, expectedActionError, isSignedOutError } from '@/lib/action-errors'

import { createClient } from '@/utils/supabase/server'
import { isModuleId } from '@/lib/community-modules'
import { revalidatePath } from 'next/cache'

export async function updateCommunityModules(communityId: string, enabled: unknown) {
  try {
    if (!Array.isArray(enabled) || !enabled.every(isModuleId) || new Set(enabled).size !== enabled.length) {
      return expectedActionError('올바른 기능 목록을 선택해주세요.')
    }
    if ((enabled.includes('talent') || enabled.includes('prayer')) && !enabled.includes('checklist')) return expectedActionError('달란트와 일천번제는 체크리스트와 함께 사용해야 합니다.')
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('updateCommunityModules.preflight.auth', authError)
    if (!user) return expectedActionError('로그인이 필요합니다.')
    // The RPC checks community admin/operator privileges and applies settings atomically.
    const { error } = await supabase.rpc('set_community_modules', { p_community_id: communityId, p_modules: enabled })
    if (error) return actionFailure('updateCommunityModules', error)
    revalidatePath('/', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('updateCommunityModules', error)
  }
}
