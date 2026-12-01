import 'server-only'

import { cache } from 'react'
import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { hasModule, type ModuleId } from './community-modules'

type Client = Awaited<ReturnType<typeof createClient>>

export async function getCommunityModules(supabase: Client, communityId: string): Promise<ModuleId[]> {
  const { data, error } = await supabase.from('community_modules')
    .select('enabled_modules').eq('community_id', communityId).maybeSingle()
  if (error) throw new Error('공동체 기능 설정을 읽지 못했습니다. DB 모듈 마이그레이션과 연결 상태를 확인해주세요.')
  return data?.enabled_modules || []
}

// Only shared within one server render; module changes are read again on the next request.
export const getCommunityContext = cache(async () => {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: membership, error } = await supabase.from('community_memberships')
    .select('id, community_id, role, cell_id').eq('user_id', user.id)
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw new Error('공동체 소속을 확인하지 못했습니다.')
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
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return '로그인이 필요합니다.'
  let query = supabase.from('community_memberships').select('community_id, role').eq('user_id', user.id)
  if (communityId) query = query.eq('community_id', communityId)
  const { data: membership, error } = await query.order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) return '공동체 소속을 확인하지 못했습니다.'
  const { data: operator } = communityId
    ? await supabase.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle()
    : { data: null }
  const targetCommunity = communityId || membership?.community_id
  if (!targetCommunity || (!membership && !operator)) return '공동체 접근 권한이 없습니다.'
  if (admin && !operator && !['admin', 'sub_admin'].includes(membership?.role || '')) return '관리자 권한이 없습니다.'
  try {
    const modules = await getCommunityModules(supabase, targetCommunity)
    if (!hasModule(modules, module)) return '공동체에서 이 기능의 사용을 중지했습니다.'
  } catch {
    return '공동체 기능 설정을 확인하지 못했습니다. 잠시 후 다시 시도해주세요.'
  }
  return null
}
