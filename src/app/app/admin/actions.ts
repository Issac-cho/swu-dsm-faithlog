'use server'

import { actionFailure, expectedActionError, isSignedOutError } from '@/lib/action-errors'

import { moduleActionError } from '@/lib/community-modules-server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'

// Create a new cell
export async function createCell(formData: FormData) {
  try {
    const name = formData.get('name') as string
    const communityId = formData.get('communityId') as string

    if (!name || !communityId) return expectedActionError('이름과 공동체 ID가 필요합니다.')

    const supabase = await createClient()
    const moduleError = await moduleActionError(supabase, 'cell', communityId, true)
    if (moduleError) return moduleError


    // Verify admin access
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('createCell.preflight.auth', authError)
    if (!user) return expectedActionError('Unauthorized')

    const { data: operatorData, error: operatorDataError } = await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle();
    if (operatorDataError) return actionFailure('createCell.preflight.system_operators', operatorDataError)
    const isOperator = !!operatorData;
    const { data: membership, error: membershipError } = await supabase.from('community_memberships').select('role').eq('user_id', user.id).eq('community_id', communityId).maybeSingle();
    if (membershipError) return actionFailure('createCell.preflight.community_memberships', membershipError)
    if (!isOperator && !['admin', 'sub_admin'].includes(membership?.role)) return expectedActionError('관리자 권한이 없습니다.');

    const { error } = await supabase
      .from('cells')
      .insert({ community_id: communityId, name })

    if (error) return actionFailure('createCell', error)

    revalidatePath('/', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('createCell', error)
  }
}

// Assign user to a cell
export async function assignUserToCell(membershipId: string, cellId: string | null) {
  try {
    const supabase = await createClient()
    const { data: resource, error: resourceError } = await supabase.from('community_memberships').select('community_id').eq('id', membershipId).maybeSingle()
    if (resourceError) return actionFailure('assignUserToCell.preflight.community_memberships', resourceError)
    if (!resource) return expectedActionError('대상을 찾을 수 없습니다.')
    const moduleError = await moduleActionError(supabase, 'cell', resource.community_id, true)
    if (moduleError) return moduleError


    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('assignUserToCell.preflight.auth', authError)
    if (!user) return expectedActionError('Unauthorized')

    // Get the target membership to know which community it belongs to
    const { data: targetMembership, error: targetMembershipError } = await supabase
      .from('community_memberships')
      .select('community_id')
      .eq('id', membershipId)
      .maybeSingle()
    if (targetMembershipError) return actionFailure('assignUserToCell.preflight.community_memberships', targetMembershipError)

    if (!targetMembership) return expectedActionError('멤버를 찾을 수 없습니다.')

    // Check if current user is admin of that community
    const { data: operatorData, error: operatorDataError } = await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle();
    if (operatorDataError) return actionFailure('assignUserToCell.preflight.system_operators', operatorDataError)
    const isOperator = !!operatorData;
    const { data: myMembership, error: myMembershipError } = await supabase.from('community_memberships').select('role').eq('user_id', user.id).eq('community_id', targetMembership.community_id).maybeSingle();
    if (myMembershipError) return actionFailure('assignUserToCell.preflight.community_memberships', myMembershipError)
    if (!isOperator && !['admin', 'sub_admin'].includes(myMembership?.role)) return expectedActionError('관리자 권한이 없습니다.');

    const { data: affected, error } = await supabase
      .from('community_memberships')
      .update({ cell_id: cellId })
      .eq('id', membershipId).select('id').maybeSingle()

    if (error) return actionFailure('assignUserToCell', error)
    if (!affected) return expectedActionError('대상이 변경되었거나 처리 권한이 없습니다. 새로고침 후 확인해주세요.')

    revalidatePath('/', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('assignUserToCell', error)
  }
}

export async function assignShepherd(shepherdId: string, sheepId: string, communityId: string) {
  try {
    const supabase = await createClient()
    const { data: memberships, error: membershipsError } = await supabase.from('community_memberships').select('community_id, user_id').in('user_id', [shepherdId, sheepId]).eq('community_id', communityId)
    if (membershipsError) return actionFailure('assignShepherd.preflight.community_memberships', membershipsError)
    const shared = memberships?.filter(m => m.user_id === shepherdId).find(m => memberships.some(other => other.user_id === sheepId && other.community_id === m.community_id))
    if (!shared || shepherdId === sheepId) return expectedActionError('같은 공동체의 서로 다른 회원을 선택해주세요.')
    const moduleError = await moduleActionError(supabase, 'shepherd', shared.community_id, true)
    if (moduleError) return moduleError

    const { error } = await supabase.from('shepherd_relationships').insert({
      community_id: shared.community_id,
      shepherd_id: shepherdId,
      sheep_id: sheepId
    })
    if (error) return actionFailure('assignShepherd', error)
    revalidatePath('/', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('assignShepherd', error)
  }
}

export async function removeShepherd(relId: string) {
  try {
    const supabase = await createClient()
    const { data: resource, error: resourceError } = await supabase.from('shepherd_relationships').select('community_id').eq('id', relId).maybeSingle()
    if (resourceError) return actionFailure('removeShepherd.preflight.shepherd_relationships', resourceError)
    if (!resource) return expectedActionError('대상을 찾을 수 없습니다.')
    const moduleError = await moduleActionError(supabase, 'shepherd', resource.community_id, true)
    if (moduleError) return moduleError

    const { data: affected, error } = await supabase.from('shepherd_relationships').delete().eq('id', relId).select('id').maybeSingle()
    if (error) return actionFailure('removeShepherd', error)
    if (!affected) return expectedActionError('대상이 변경되었거나 처리 권한이 없습니다. 새로고침 후 확인해주세요.')
    revalidatePath('/', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('removeShepherd', error)
  }
}

export async function updateTalentPolicy(policyId: string, amount: number) {
  try {
    const supabase = await createClient()
    const { data: resource, error: resourceError } = await supabase.from('talent_policies').select('community_id').eq('id', policyId).maybeSingle()
    if (resourceError) return actionFailure('updateTalentPolicy.preflight.talent_policies', resourceError)
    if (!resource) return expectedActionError('대상을 찾을 수 없습니다.')
    const moduleError = await moduleActionError(supabase, 'talent', resource.community_id, true)
    if (moduleError) return moduleError

    const { data: affected, error } = await supabase.from('talent_policies').update({ talent_amount: amount }).eq('id', policyId).select('id').maybeSingle()
    if (error) return actionFailure('updateTalentPolicy', error)
    if (!affected) return expectedActionError('대상이 변경되었거나 처리 권한이 없습니다. 새로고침 후 확인해주세요.')
    revalidatePath('/', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('updateTalentPolicy', error)
  }
}

export async function updateCommunityPassword(formData: FormData) {
  try {
    const password = formData.get('password') as string
    const communityId = formData.get('communityId') as string

    if (!communityId) return expectedActionError('커뮤니티 ID가 없습니다.')

    const supabase = await createClient()

    // Verify admin access
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('updateCommunityPassword.preflight.auth', authError)
    if (!user) return expectedActionError('Unauthorized')

    const { data: operatorData, error: operatorDataError } = await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle();
    if (operatorDataError) return actionFailure('updateCommunityPassword.preflight.system_operators', operatorDataError)
    const isOperator = !!operatorData;
    const { data: membership, error: membershipError } = await supabase.from('community_memberships').select('role').eq('user_id', user.id).eq('community_id', communityId).maybeSingle();
    if (membershipError) return actionFailure('updateCommunityPassword.preflight.community_memberships', membershipError)
    if (!isOperator && !['admin', 'sub_admin'].includes(membership?.role)) return expectedActionError('관리자 권한이 없습니다.');

    // Update password
    const { data: affected, error } = await supabase
      .from('communities')
      .update({ join_password: password || null })
      .eq('id', communityId).select('id').maybeSingle()

    if (error) return actionFailure('updateCommunityPassword', error)
    if (!affected) return expectedActionError('대상이 변경되었거나 처리 권한이 없습니다. 새로고침 후 확인해주세요.')

    revalidatePath('/', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('updateCommunityPassword', error)
  }
}
export async function removeMember(membershipId: string) {
  try {
    const supabase = await createClient()
    const { data: deleted, error } = await supabase.from('community_memberships').delete().eq('id', membershipId).select('id').maybeSingle()
    if (error) return actionFailure('removeMember', error)
    if (!deleted) return expectedActionError('대상을 찾을 수 없거나 내보내기 권한이 없습니다.')
    revalidatePath('/', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('removeMember', error)
  }
}


export async function changeMemberRole(membershipId: string, newRole: string) {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError && !isSignedOutError(authError)) return actionFailure('changeMemberRole.preflight.auth', authError)
    if (!user) return expectedActionError('Unauthorized');
    const { data: targetMembership, error: targetMembershipError } = await supabase.from('community_memberships').select('community_id, role').eq('id', membershipId).maybeSingle();
    if (targetMembershipError) return actionFailure('changeMemberRole.preflight.community_memberships', targetMembershipError)
    if (!targetMembership) return expectedActionError('멤버를 찾을 수 없습니다.');

    const { data: operatorData, error: operatorDataError } = await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle();
    if (operatorDataError) return actionFailure('changeMemberRole.preflight.system_operators', operatorDataError)
    const isOperator = !!operatorData;

    const { data: myMembership, error: myMembershipError } = await supabase.from('community_memberships').select('role').eq('user_id', user.id).eq('community_id', targetMembership.community_id).maybeSingle();
    if (myMembershipError) return actionFailure('changeMemberRole.preflight.community_memberships', myMembershipError)
    if (myMembership?.role !== 'admin' && !isOperator) return expectedActionError('직책 임명/해제는 최고 관리자 또는 운영자만 가능합니다.');
    if (targetMembership.role === 'admin' && newRole !== 'admin') return expectedActionError('최고 관리자의 직책은 변경할 수 없습니다.');
    const { data: affected, error } = await supabase.from('community_memberships').update({ role: newRole }).eq('id', membershipId).select('id').maybeSingle();
    if (error) return actionFailure('changeMemberRole', error);
    if (!affected) return expectedActionError('대상이 변경되었거나 처리 권한이 없습니다. 새로고침 후 확인해주세요.')
    revalidatePath('/app/admin');
    revalidatePath('/app/operator', 'layout');
    return { error: undefined, success: true };
  } catch (error) {
    return actionFailure('changeMemberRole', error)
  }
}

// Rename a cell
export async function renameCell(cellId: string, newName: string) {
  try {
    const trimmed = newName.trim()
    if (!trimmed) return expectedActionError('셀 이름을 입력해주세요.')

    const supabase = await createClient()
    const { data: resource, error: resourceError } = await supabase.from('cells').select('community_id').eq('id', cellId).maybeSingle()
    if (resourceError) return actionFailure('renameCell.preflight.cells', resourceError)
    if (!resource) return expectedActionError('대상을 찾을 수 없습니다.')
    const moduleError = await moduleActionError(supabase, 'cell', resource.community_id, true)
    if (moduleError) return moduleError

    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('renameCell.preflight.auth', authError)
    if (!user) return expectedActionError('Unauthorized')

    const { data: cell, error: cellError } = await supabase.from('cells').select('community_id').eq('id', cellId).maybeSingle()
    if (cellError) return actionFailure('renameCell.preflight.cells', cellError)
    if (!cell) return expectedActionError('셀을 찾을 수 없습니다.')

    const { data: operatorData, error: operatorDataError } = await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle()
    if (operatorDataError) return actionFailure('renameCell.preflight.system_operators', operatorDataError)
    const isOperator = !!operatorData
    const { data: membership, error: membershipError } = await supabase.from('community_memberships').select('role').eq('user_id', user.id).eq('community_id', cell.community_id).maybeSingle()
    if (membershipError) return actionFailure('renameCell.preflight.community_memberships', membershipError)
    if (!isOperator && !['admin', 'sub_admin'].includes(membership?.role)) return expectedActionError('관리자 권한이 없습니다.')

    const { data: affected, error } = await supabase.from('cells').update({ name: trimmed }).eq('id', cellId).select('id').maybeSingle()
    if (error) return actionFailure('renameCell', error)
    if (!affected) return expectedActionError('대상이 변경되었거나 처리 권한이 없습니다. 새로고침 후 확인해주세요.')

    revalidatePath('/app/admin')
    revalidatePath('/', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('renameCell', error)
  }
}

// Delete a cell; the foreign key clears member assignments.
export async function deleteCell(cellId: string) {
  try {
    const supabase = await createClient()
    const { data: resource, error: resourceError } = await supabase.from('cells').select('community_id').eq('id', cellId).maybeSingle()
    if (resourceError) return actionFailure('deleteCell.preflight.cells', resourceError)
    if (!resource) return expectedActionError('대상을 찾을 수 없습니다.')
    const moduleError = await moduleActionError(supabase, 'cell', resource.community_id, true)
    if (moduleError) return moduleError

    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('deleteCell.preflight.auth', authError)
    if (!user) return expectedActionError('Unauthorized')

    const { data: cell, error: cellError } = await supabase.from('cells').select('community_id').eq('id', cellId).maybeSingle()
    if (cellError) return actionFailure('deleteCell.preflight.cells', cellError)
    if (!cell) return expectedActionError('셀을 찾을 수 없습니다.')

    const { data: operatorData, error: operatorDataError } = await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle()
    if (operatorDataError) return actionFailure('deleteCell.preflight.system_operators', operatorDataError)
    const isOperator = !!operatorData
    const { data: membership, error: membershipError } = await supabase.from('community_memberships').select('role').eq('user_id', user.id).eq('community_id', cell.community_id).maybeSingle()
    if (membershipError) return actionFailure('deleteCell.preflight.community_memberships', membershipError)
    if (!isOperator && !['admin', 'sub_admin'].includes(membership?.role)) return expectedActionError('관리자 권한이 없습니다.')

    const { data: deleted, error } = await supabase.from('cells').delete().eq('id', cellId).select('id').maybeSingle()
    if (error) return actionFailure('deleteCell', error)
    if (!deleted) return expectedActionError('셀이 삭제되지 않았습니다. 삭제 권한을 확인해주세요.')

    revalidatePath('/app/admin')
    revalidatePath('/', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('deleteCell', error)
  }
}

// Reset all talent transactions for a community (checklist records are preserved)
export async function resetCommunityTalents(communityId: string) {
  try {
    const supabase = await createClient()
    const moduleError = await moduleActionError(supabase, 'talent', communityId, true)
    if (moduleError) return moduleError

    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('resetCommunityTalents.preflight.auth', authError)
    if (!user) return expectedActionError('Unauthorized')

    const { error } = await supabase.rpc('reset_community_talents', { p_community_id: communityId })

    if (error) return actionFailure('resetCommunityTalents', error)

    revalidatePath('/app/admin')
    revalidatePath('/app/dashboard')
    revalidatePath('/app/directory')
    revalidatePath('/', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('resetCommunityTalents', error)
  }
}

// Create a bonus policy
export async function createBonusPolicy(
  communityId: string,
  checklistName: string,
  talentAmount: number,
  bonusStartDate: string,
  bonusEndDate: string,
  claimDeadline: string,
  bonusTitle: string
) {
  try {
    const supabase = await createClient()
    const moduleError = await moduleActionError(supabase, 'talent', communityId, true)
    if (moduleError) return moduleError

    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('createBonusPolicy.preflight.auth', authError)
    if (!user) return expectedActionError('Unauthorized')

    const { data: operatorData, error: operatorDataError } = await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle()
    if (operatorDataError) return actionFailure('createBonusPolicy.preflight.system_operators', operatorDataError)
    const isOperator = !!operatorData
    const { data: membership, error: membershipError } = await supabase
      .from('community_memberships')
      .select('role')
      .eq('user_id', user.id)
      .eq('community_id', communityId)
      .maybeSingle()
    if (membershipError) return actionFailure('createBonusPolicy.preflight.community_memberships', membershipError)

    if (!isOperator && !['admin', 'sub_admin'].includes(membership?.role)) {
      return expectedActionError('관리자 권한이 없습니다.')
    }

    const { error } = await supabase
      .from('talent_policies')
      .insert({
        community_id: communityId,
        checklist_name: checklistName,
        talent_amount: talentAmount,
        is_bonus: true,
        bonus_start_date: bonusStartDate,
        bonus_end_date: bonusEndDate,
        claim_deadline: claimDeadline,
        bonus_title: bonusTitle
      })

    if (error) return actionFailure('createBonusPolicy', error)

    revalidatePath('/app', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('createBonusPolicy', error)
  }
}

// Delete a bonus policy
export async function deleteBonusPolicy(policyId: string, communityId: string) {
  try {
    const supabase = await createClient()
    const moduleError = await moduleActionError(supabase, 'talent', communityId, true)
    if (moduleError) return moduleError

    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('deleteBonusPolicy.preflight.auth', authError)
    if (!user) return expectedActionError('Unauthorized')

    const { data: operatorData, error: operatorDataError } = await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle()
    if (operatorDataError) return actionFailure('deleteBonusPolicy.preflight.system_operators', operatorDataError)
    const isOperator = !!operatorData
    const { data: membership, error: membershipError } = await supabase
      .from('community_memberships')
      .select('role')
      .eq('user_id', user.id)
      .eq('community_id', communityId)
      .maybeSingle()
    if (membershipError) return actionFailure('deleteBonusPolicy.preflight.community_memberships', membershipError)

    if (!isOperator && !['admin', 'sub_admin'].includes(membership?.role)) {
      return expectedActionError('관리자 권한이 없습니다.')
    }

    const { data: affected, error } = await supabase
      .from('talent_policies')
      .delete()
      .eq('id', policyId)
      .eq('community_id', communityId)
      .eq('is_bonus', true).select('id').maybeSingle()

    if (error) return actionFailure('deleteBonusPolicy', error)
    if (!affected) return expectedActionError('대상이 변경되었거나 처리 권한이 없습니다. 새로고침 후 확인해주세요.')

    revalidatePath('/app', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('deleteBonusPolicy', error)
  }
}
