import 'server-only'
import { createClient } from '@/utils/supabase/server'
import { defaultDashboardLayout, isDashboardLayout } from './dashboard-layout'
import { checkServerRead, failServerRead } from './server-errors'

export async function getDashboardLayout(supabase: Awaited<ReturnType<typeof createClient>>, communityId: string) {
  const { data, error } = await supabase.from('community_dashboard_layouts')
    .select('cards').eq('community_id', communityId).maybeSingle()
  checkServerRead('dashboard.layout.read', error)
  if (!data) return defaultDashboardLayout()
  if (!isDashboardLayout(data.cards)) failServerRead('dashboard.layout.validate', { code: 'INVALID_CONFIGURATION' })
  return data.cards
}
