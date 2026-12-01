import 'server-only'
import { createClient } from '@/utils/supabase/server'
import { defaultDashboardLayout, isDashboardLayout } from './dashboard-layout'

export async function getDashboardLayout(supabase: Awaited<ReturnType<typeof createClient>>, communityId: string) {
  const { data, error } = await supabase.from('community_dashboard_layouts')
    .select('cards').eq('community_id', communityId).maybeSingle()
  if (error) throw new Error('대시보드 구성을 읽지 못했습니다. 대시보드 DB 마이그레이션과 연결 상태를 확인해주세요.')
  if (!data) return defaultDashboardLayout()
  if (!isDashboardLayout(data.cards)) throw new Error('대시보드 구성이 올바르지 않습니다.')
  return data.cards
}
