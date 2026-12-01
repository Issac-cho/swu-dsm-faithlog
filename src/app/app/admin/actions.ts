'use server'

import { moduleActionError } from '@/lib/community-modules-server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'

// Create a new cell
export async function createCell(formData: FormData) {
  const name = formData.get('name') as string
  const communityId = formData.get('communityId') as string

  if (!name || !communityId) return { error: '이름과 공동체 ID가 필요합니다.' }

  const supabase = await createClient()
  const moduleError = await moduleActionError(supabase, 'cell', communityId, true)
  if (moduleError) return { error: moduleError }


  // Verify admin access
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const { data: operatorData } = await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle();
  const isOperator = !!operatorData;
  const { data: membership } = await supabase.from('community_memberships').select('role').eq('user_id', user.id).eq('community_id', communityId).maybeSingle();
  if (!isOperator && !['admin', 'sub_admin'].includes(membership?.role)) return { error: '관리자 권한이 없습니다.' };

  const { error } = await supabase
    .from('cells')
    .insert({ community_id: communityId, name })

  if (error) return { error: error.message }

  revalidatePath('/', 'layout')
  return { success: true }
}

// Assign user to a cell
export async function assignUserToCell(membershipId: string, cellId: string | null) {
  const supabase = await createClient()
  const { data: resource } = await supabase.from('community_memberships').select('community_id').eq('id', membershipId).maybeSingle()
  if (!resource) return { error: '대상을 찾을 수 없습니다.' }
  const moduleError = await moduleActionError(supabase, 'cell', resource.community_id, true)
  if (moduleError) return { error: moduleError }

  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  // Get the target membership to know which community it belongs to
  const { data: targetMembership } = await supabase
    .from('community_memberships')
    .select('community_id')
    .eq('id', membershipId)
    .single()

  if (!targetMembership) return { error: '멤버를 찾을 수 없습니다.' }

  // Check if current user is admin of that community
  const { data: operatorData } = await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle();
  const isOperator = !!operatorData;
  const { data: myMembership } = await supabase.from('community_memberships').select('role').eq('user_id', user.id).eq('community_id', targetMembership.community_id).maybeSingle();
  if (!isOperator && !['admin', 'sub_admin'].includes(myMembership?.role)) return { error: '관리자 권한이 없습니다.' };

  const { error } = await supabase
    .from('community_memberships')
    .update({ cell_id: cellId })
    .eq('id', membershipId)

  if (error) return { error: error.message }

  revalidatePath('/', 'layout')
  return { success: true }
}

export async function assignShepherd(shepherdId: string, sheepId: string, communityId: string) {
  const supabase = await createClient()
  const { data: memberships } = await supabase.from('community_memberships').select('community_id, user_id').in('user_id', [shepherdId, sheepId]).eq('community_id', communityId)
  const shared = memberships?.filter(m => m.user_id === shepherdId).find(m => memberships.some(other => other.user_id === sheepId && other.community_id === m.community_id))
  if (!shared || shepherdId === sheepId) return { error: '같은 공동체의 서로 다른 회원을 선택해주세요.' }
  const moduleError = await moduleActionError(supabase, 'shepherd', shared.community_id, true)
  if (moduleError) return { error: moduleError }

  const { error } = await supabase.from('shepherd_relationships').insert({
    community_id: shared.community_id,
    shepherd_id: shepherdId,
    sheep_id: sheepId
  })
  if (error) return { error: error.message }
  revalidatePath('/', 'layout')
  return { success: true }
}

export async function removeShepherd(relId: string) {
  const supabase = await createClient()
  const { data: resource } = await supabase.from('shepherd_relationships').select('community_id').eq('id', relId).maybeSingle()
  if (!resource) return { error: '대상을 찾을 수 없습니다.' }
  const moduleError = await moduleActionError(supabase, 'shepherd', resource.community_id, true)
  if (moduleError) return { error: moduleError }

  const { error } = await supabase.from('shepherd_relationships').delete().eq('id', relId)
  if (error) return { error: error.message }
  revalidatePath('/', 'layout')
  return { success: true }
}

export async function updateTalentPolicy(policyId: string, amount: number) {
  const supabase = await createClient()
  const { data: resource } = await supabase.from('talent_policies').select('community_id').eq('id', policyId).maybeSingle()
  if (!resource) return { error: '대상을 찾을 수 없습니다.' }
  const moduleError = await moduleActionError(supabase, 'talent', resource.community_id, true)
  if (moduleError) return { error: moduleError }

  const { error } = await supabase.from('talent_policies').update({ talent_amount: amount }).eq('id', policyId)
  if (error) return { error: error.message }
  revalidatePath('/', 'layout')
  return { success: true }
}

export async function updateCommunityPassword(formData: FormData) {
  const password = formData.get('password') as string
  const communityId = formData.get('communityId') as string

  if (!communityId) return { error: '커뮤니티 ID가 없습니다.' }

  const supabase = await createClient()

  // Verify admin access
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const { data: operatorData } = await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle();
  const isOperator = !!operatorData;
  const { data: membership } = await supabase.from('community_memberships').select('role').eq('user_id', user.id).eq('community_id', communityId).maybeSingle();
  if (!isOperator && !['admin', 'sub_admin'].includes(membership?.role)) return { error: '관리자 권한이 없습니다.' };

  // Update password
  const { error } = await supabase
    .from('communities')
    .update({ join_password: password || null })
    .eq('id', communityId)

  if (error) return { error: error.message }

  revalidatePath('/', 'layout')
  return { success: true }
}
export async function removeMember(membershipId: string) {
  const supabase = await createClient()
  const { error } = await supabase.from('community_memberships').delete().eq('id', membershipId)
  if (error) throw new Error(error.message)
  revalidatePath('/', 'layout')
}


export async function changeMemberRole(membershipId: string, newRole: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'Unauthorized' };
  const { data: targetMembership } = await supabase.from('community_memberships').select('community_id, role').eq('id', membershipId).single();
  if (!targetMembership) return { error: '멤버를 찾을 수 없습니다.' };
  
  const { data: operatorData } = await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle();
  const isOperator = !!operatorData;
  
  const { data: myMembership } = await supabase.from('community_memberships').select('role').eq('user_id', user.id).eq('community_id', targetMembership.community_id).maybeSingle();
  if (myMembership?.role !== 'admin' && !isOperator) return { error: '직책 임명/해제는 최고 관리자 또는 운영자만 가능합니다.' };
  if (targetMembership.role === 'admin' && newRole !== 'admin') return { error: '최고 관리자의 직책은 변경할 수 없습니다.' };
  const { error } = await supabase.from('community_memberships').update({ role: newRole }).eq('id', membershipId);
  if (error) return { error: error.message };
  revalidatePath('/app/admin');
  revalidatePath('/app/operator', 'layout');
  return { success: true };
}

// Rename a cell
export async function renameCell(cellId: string, newName: string) {
  const trimmed = newName.trim()
  if (!trimmed) return { error: '셀 이름을 입력해주세요.' }

  const supabase = await createClient()
  const { data: resource } = await supabase.from('cells').select('community_id').eq('id', cellId).maybeSingle()
  if (!resource) return { error: '대상을 찾을 수 없습니다.' }
  const moduleError = await moduleActionError(supabase, 'cell', resource.community_id, true)
  if (moduleError) return { error: moduleError }

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const { data: cell } = await supabase.from('cells').select('community_id').eq('id', cellId).maybeSingle()
  if (!cell) return { error: '셀을 찾을 수 없습니다.' }

  const { data: operatorData } = await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle()
  const isOperator = !!operatorData
  const { data: membership } = await supabase.from('community_memberships').select('role').eq('user_id', user.id).eq('community_id', cell.community_id).maybeSingle()
  if (!isOperator && !['admin', 'sub_admin'].includes(membership?.role)) return { error: '관리자 권한이 없습니다.' }

  const { error } = await supabase.from('cells').update({ name: trimmed }).eq('id', cellId)
  if (error) return { error: error.message }

  revalidatePath('/app/admin')
  revalidatePath('/', 'layout')
  return { success: true }
}

// Delete a cell; the foreign key clears member assignments.
export async function deleteCell(cellId: string) {
  const supabase = await createClient()
  const { data: resource } = await supabase.from('cells').select('community_id').eq('id', cellId).maybeSingle()
  if (!resource) return { error: '대상을 찾을 수 없습니다.' }
  const moduleError = await moduleActionError(supabase, 'cell', resource.community_id, true)
  if (moduleError) return { error: moduleError }

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const { data: cell } = await supabase.from('cells').select('community_id').eq('id', cellId).maybeSingle()
  if (!cell) return { error: '셀을 찾을 수 없습니다.' }

  const { data: operatorData } = await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle()
  const isOperator = !!operatorData
  const { data: membership } = await supabase.from('community_memberships').select('role').eq('user_id', user.id).eq('community_id', cell.community_id).maybeSingle()
  if (!isOperator && !['admin', 'sub_admin'].includes(membership?.role)) return { error: '관리자 권한이 없습니다.' }

  const { data: deleted, error } = await supabase.from('cells').delete().eq('id', cellId).select('id').maybeSingle()
  if (error) return { error: error.message }
  if (!deleted) return { error: '셀이 삭제되지 않았습니다. 삭제 권한을 확인해주세요.' }

  revalidatePath('/app/admin')
  revalidatePath('/', 'layout')
  return { success: true }
}

// Reset all talent transactions for a community (checklist records are preserved)
export async function resetCommunityTalents(communityId: string) {
  const supabase = await createClient()
  const moduleError = await moduleActionError(supabase, 'talent', communityId, true)
  if (moduleError) return { error: moduleError }

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const { error } = await supabase.rpc('reset_community_talents', { p_community_id: communityId })

  if (error) return { error: error.message }

  revalidatePath('/app/admin')
  revalidatePath('/app/dashboard')
  revalidatePath('/app/directory')
  revalidatePath('/', 'layout')
  return { success: true }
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
  const supabase = await createClient()
  const moduleError = await moduleActionError(supabase, 'talent', communityId, true)
  if (moduleError) return { error: moduleError }

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const { data: operatorData } = await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle()
  const isOperator = !!operatorData
  const { data: membership } = await supabase
    .from('community_memberships')
    .select('role')
    .eq('user_id', user.id)
    .eq('community_id', communityId)
    .maybeSingle()

  if (!isOperator && !['admin', 'sub_admin'].includes(membership?.role)) {
    return { error: '관리자 권한이 없습니다.' }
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

  if (error) return { error: error.message }

  revalidatePath('/app', 'layout')
  return { success: true }
}

// Delete a bonus policy
export async function deleteBonusPolicy(policyId: string, communityId: string) {
  const supabase = await createClient()
  const moduleError = await moduleActionError(supabase, 'talent', communityId, true)
  if (moduleError) return { error: moduleError }

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const { data: operatorData } = await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle()
  const isOperator = !!operatorData
  const { data: membership } = await supabase
    .from('community_memberships')
    .select('role')
    .eq('user_id', user.id)
    .eq('community_id', communityId)
    .maybeSingle()

  if (!isOperator && !['admin', 'sub_admin'].includes(membership?.role)) {
    return { error: '관리자 권한이 없습니다.' }
  }

  const { error } = await supabase
    .from('talent_policies')
    .delete()
    .eq('id', policyId)
    .eq('community_id', communityId)
    .eq('is_bonus', true)

  if (error) return { error: error.message }

  revalidatePath('/app', 'layout')
  return { success: true }
}