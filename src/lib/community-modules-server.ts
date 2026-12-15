import { closureAdmission } from './community-closure-server'
import 'server-only'

import { cache } from 'react'
import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { hasModule, type ModuleId } from './community-modules'
import { readAuthUser } from './auth-server'
import { checkServerRead } from './server-errors'
import { actionFailure, expectedActionError, isSignedOutError } from './action-errors'

type Client = Awaited<ReturnType<typeof createClient>>

export async function getCommunityModules(supabase: Client, communityId: string): Promise<ModuleId[]> {
  const { data, error } = await supabase.from('community_modules')
    .select('enabled_modules').eq('community_id', communityId).maybeSingle()
  checkServerRead('community.modules.read', error)
  return data?.enabled_modules || []
}

// Only shared within one server render; module changes are read again on the next request.
export const getCommunityContext = cache(async () => {
  const supabase = await createClient()
  const user = await readAuthUser(supabase)
  if (!user) redirect('/login')
  const admission = await closureAdmission(supabase)
  if (admission && !admission.membershipId && admission.blocked) redirect('/app/community/closure')
  let membershipQuery = supabase.from('community_memberships')
    .select('id, community_id, role, cell_id').eq('user_id', user.id)
    .order('created_at', { ascending: false }).limit(1)
  if (admission?.membershipId) membershipQuery = membershipQuery.eq('id', admission.membershipId)
  const { data: membership, error } = await membershipQuery.maybeSingle()
  checkServerRead('community.membership.read', error)
  if (!membership) redirect('/app/community/join')
  const modules = await getCommunityModules(supabase, membership.community_id)
  return { supabase, user, membership, modules }
})

export async function requireCommunityModule(module: ModuleId) {
  const context = await getCommunityContext()
  if (!hasModule(context.modules, module)) notFound()
  return context
}

// Actions verify the resource's community, never a module flag supplied by a client.
export async function moduleActionError(supabase: Client, module: ModuleId, communityId?: string, admin = false) {
  try {
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('moduleActionError.auth', authError)
    if (!user) return expectedActionError('로그인이 필요합니다.')
    let query = supabase.from('community_memberships').select('community_id, role').eq('user_id', user.id)
    if (communityId) query = query.eq('community_id', communityId)
    const { data: membership, error } = await query.order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (error) return actionFailure('moduleActionError.membership', error)
    const { data: operator, error: operatorError } = communityId
      ? await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle()
      : { data: null, error: null }
    if (operatorError) return actionFailure('moduleActionError.operator', operatorError)
    const targetCommunity = communityId || membership?.community_id
    if (!targetCommunity || (!membership && !operator)) return expectedActionError('공동체 접근 권한이 없습니다.')
    if (admin && !operator && !['admin', 'sub_admin'].includes(membership?.role || '')) return expectedActionError('관리자 권한이 없습니다.')
    const modules = await getCommunityModules(supabase, targetCommunity)
    if (!hasModule(modules, module)) return expectedActionError('공동체에서 이 기능의 사용을 중지했습니다.')
  } catch (error) {
    return actionFailure('moduleActionError', error)
  }
  return null
}
