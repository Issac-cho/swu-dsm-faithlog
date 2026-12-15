'use server'

import { closureAdmission } from '@/lib/community-closure-server'

import { actionFailure, expectedActionError, isSignedOutError } from '@/lib/action-errors'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'

export async function leaveCommunity() {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('leaveCommunity.preflight.auth', authError)
    if (!user) return expectedActionError('Unauthorized')

    // Fetch user's membership
    const admission = await closureAdmission(supabase)
    let membershipQuery = supabase
      .from('community_memberships')
      .select('id, role, community_id')
      .eq('user_id', user.id).order('created_at', { ascending: false }).limit(1)
    if (admission?.membershipId) membershipQuery = membershipQuery.eq('id', admission.membershipId)
    const { data: membership, error: membershipError } = await membershipQuery.maybeSingle()
    if (membershipError) return actionFailure('leaveCommunity.preflight.community_memberships', membershipError)

    if (!membership) return expectedActionError('Not in a community')
    if (membership.role === 'admin') return expectedActionError('관리자는 공동체를 탈퇴할 수 없습니다.')

    // A database trigger archives member data atomically, including disabled modules.
    // Delete membership
    const { data: affected, error } = await supabase
      .from('community_memberships')
      .delete()
      .eq('id', membership.id).select('id').maybeSingle()

    if (error) return actionFailure('leaveCommunity', error)
    if (!affected) return expectedActionError('대상이 변경되었거나 처리 권한이 없습니다. 새로고침 후 확인해주세요.')

    revalidatePath('/', 'layout')
    return { error: undefined, success: true, redirectUrl: '/app/community/join' }
  } catch (error) {
    return actionFailure('leaveCommunity', error)
  }
}

export async function updateProfile(formData: FormData) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('updateProfile.preflight.auth', authError)
    if (!user) return expectedActionError('Unauthorized')

    const name = formData.get('name') as string
    const avatarIcon = formData.get('avatarIcon') as string

    if (!name || name.trim().length === 0) {
      return expectedActionError('이름을 입력해주세요.')
    }

    const { data: affected, error } = await supabase
      .from('profiles')
      .update({ name: name.trim(), avatar_icon: avatarIcon })
      .eq('id', user.id).select('id').maybeSingle()

    if (error) return actionFailure('updateProfile', error)
    if (!affected) return expectedActionError('대상이 변경되었거나 처리 권한이 없습니다. 새로고침 후 확인해주세요.')

    revalidatePath('/', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('updateProfile', error)
  }
}
