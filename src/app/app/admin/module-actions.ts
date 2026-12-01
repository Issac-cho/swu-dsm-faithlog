'use server'

import { createClient } from '@/utils/supabase/server'
import { isModuleId } from '@/lib/community-modules'
import { revalidatePath } from 'next/cache'

export async function updateCommunityModules(communityId: string, enabled: unknown) {
  if (!Array.isArray(enabled) || !enabled.every(isModuleId) || new Set(enabled).size !== enabled.length) {
    return { error: '올바른 기능 목록을 선택해주세요.' }
  }
  if ((enabled.includes('talent') || enabled.includes('prayer')) && !enabled.includes('checklist')) return { error: '달란트와 일천번제는 체크리스트와 함께 사용해야 합니다.' }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: '로그인이 필요합니다.' }
  // The RPC checks community admin/operator privileges and applies settings atomically.
  const { error } = await supabase.rpc('set_community_modules', { p_community_id: communityId, p_modules: enabled })
  if (error) {
    console.error('[set_community_modules]', error)
    return { error: '기능 설정을 저장하지 못했습니다. 관리자 권한과 연결 상태를 확인해주세요.' }
  }
  revalidatePath('/', 'layout')
  return { success: true }
}
