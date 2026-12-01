'use server'

import { createClient } from '@/utils/supabase/server'
import { isDashboardLayout } from '@/lib/dashboard-layout'
import { revalidatePath } from 'next/cache'

export async function updateDashboardLayout(communityId: string, cards: unknown) {
  if (!isDashboardLayout(cards)) return { error: '올바른 대시보드 구성을 선택해주세요.' }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: '로그인이 필요합니다.' }
  // The RPC checks admin privileges for this specific community, including direct calls.
  const { error } = await supabase.rpc('set_community_dashboard_layout', { p_community_id: communityId, p_cards: cards })
  if (error) {
    console.error('[set_community_dashboard_layout]', error)
    return { error: '대시보드 구성을 저장하지 못했습니다. 관리자 권한과 연결 상태를 확인해주세요.' }
  }
  revalidatePath('/app', 'layout')
  return { success: true }
}
