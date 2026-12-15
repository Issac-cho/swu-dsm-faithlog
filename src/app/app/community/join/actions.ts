'use server'

import { actionFailure, expectedActionError, isSignedOutError } from '@/lib/action-errors'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'

export async function searchCommunities(query: string) {
  try {
    if (!query || query.trim() === '') return { error: undefined, data: [] }
    const supabase = await createClient()
    if (process.env.COMMUNITY_CLOSURE_ENABLED === 'true') {
      const result = await supabase.rpc('search_communities_with_closure', { p_query: query })
      if (result.error) return actionFailure('searchCommunities', result.error)
      return { error: undefined, data: result.data as { id: string; name: string; closing: boolean; due_at: string | null }[] }
    }
    const { data, error } = await supabase
      .from('communities')
      .select('id, name')
      .ilike('name', `%${query}%`)
      .limit(20)
    if (error) return actionFailure('searchCommunities', error)
    return { error: undefined, data: data || [] }
  } catch (error) {
    return actionFailure('searchCommunities', error)
  }
}

export async function joinCommunityAction(communityId: string, passwordInput?: string) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('joinCommunityAction.preflight.auth', authError)

    if (!user) return expectedActionError('Unauthorized')

    // Check password
    const { data: community, error: communityError } = await supabase
      .from('communities')
      .select('join_password')
      .eq('id', communityId)
      .maybeSingle()
    if (communityError) return actionFailure('joinCommunityAction.preflight.communities', communityError)

    if (!community) return expectedActionError('커뮤니티를 찾을 수 없습니다.')

    if (community.join_password && community.join_password !== passwordInput) {
      return expectedActionError('비밀번호가 일치하지 않습니다.')
    }

    const { error } = await supabase.from('community_memberships').insert({
      community_id: communityId,
      user_id: user.id,
      role: 'member'
    })

    if (error) return actionFailure('joinCommunityAction', error)

    revalidatePath('/app')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('joinCommunityAction', error)
  }
}

export async function createCommunityAction(name: string, requestId: string) {
  try {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) return expectedActionError('공동체 이름과 요청을 확인해주세요.')

    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('createCommunityAction.preflight.auth', authError)

    if (!user) return expectedActionError('Unauthorized')

    const { error } = await supabase.rpc('create_community_with_admin', { p_id: requestId, p_name: name.trim() })
    if (error) return actionFailure('createCommunityAction', error)

    revalidatePath('/app')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('createCommunityAction', error)
  }
}
