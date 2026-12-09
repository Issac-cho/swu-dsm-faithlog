import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { getCommunityModules } from '@/lib/community-modules-server'
import { hasModule } from '@/lib/community-modules'
import { validUuid } from '@/lib/notification-items'
import { checkServerRead } from '@/lib/server-errors'
import RankAlarmSettings from './RankAlarmSettings'

export default async function RankAlarmSettingsPage({ searchParams }: { searchParams: Promise<{ community?: string }> }) {
  const { community } = await searchParams
  if (!validUuid(community)) redirect('/app/notifications/unavailable')
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) redirect('/login')
  const { data: allowed, error } = await db.rpc('module_community_admin', { p_community_id: community })
  checkServerRead('rankAlarmSettings.permission', error)
  if (!allowed) redirect('/app/notifications/unavailable')
  const modules = await getCommunityModules(db, community)
  const { data: info, error: infoError } = await db.from('communities').select('name').eq('id', community).maybeSingle()
  const { data: settings, error: settingsError } = await db.from('rank_alarm_settings').select('overtaken_enabled,leader_enabled').eq('community_id', community).maybeSingle()
  checkServerRead('rankAlarmSettings.read', infoError || settingsError)
  return <RankAlarmSettings community={community} name={info?.name || '공동체'} available={(['notifications', 'cell', 'talent'] as const).every(m => hasModule(modules, m))} initial={settings} />
}
