import Link from 'next/link'
import { closureStatus, closureAdmission } from '@/lib/community-closure-server'
import { closureFrozen } from '@/lib/community-closure'
import OperatorPostBell from '@/components/OperatorPostBell'
import { checkServerRead } from '@/lib/server-errors'
import { getCommunityModules } from '@/lib/community-modules-server'
import { hasModule } from '@/lib/community-modules'
import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import ProfileForm from './ProfileForm'
import NotificationPreferences from './NotificationPreferences'
import ExtraNotificationPreferences from './ExtraNotificationPreferences'
import EngagementAlarmPreferences from './EngagementAlarmPreferences'
import type { ChecklistAlarm } from '@/lib/engagement-alarms'
import LeaveCommunityButton from './LeaveCommunityButton'
import { UserCircle, Shield, Users } from 'lucide-react'

export default async function SettingsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  // Fetch user profile
  const { data: profile } = await supabase
    .from('profiles')
    .select('name, avatar_icon, created_at')
    .eq('id', user.id)
    .single()

  // Fetch membership
  const admission = await closureAdmission(supabase)
  let settingsMembershipQuery = supabase
    .from('community_memberships')
    .select('community_id, role, community:communities(name), cell:cells(name)')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false }).limit(1)
  if (admission?.membershipId) settingsMembershipQuery = settingsMembershipQuery.eq('id', admission.membershipId)
  const { data: membership } = await settingsMembershipQuery.maybeSingle()

  const currentClosure = membership ? await closureStatus(supabase, membership.community_id) : null
  const modules = membership ? await getCommunityModules(supabase, membership.community_id) : []
  const { data: notificationPreference, error: notificationError } = membership
    ? await supabase.from('notification_preferences').select('enabled').eq('community_id', membership.community_id)
      .eq('user_id', user.id).eq('kind', 'community_prayer').maybeSingle()
    : { data: null, error: null }
  checkServerRead('page.app.settings.notificationError', notificationError)
  const { data: globalPreferences, error: globalError } = await supabase.from('notification_global_preferences').select('personal_enabled,operator_enabled').eq('user_id', user.id).maybeSingle()
  const { data: allMemberships, error: membershipsError } = await supabase.from('community_memberships').select('community_id,cell_id,community:communities(name)').eq('user_id', user.id)
  const ids = (allMemberships || []).map(m => m.community_id)
  const closedIds = new Set((await Promise.all(ids.map(async id => ({ id, status: await closureStatus(supabase, id) })))).filter(x => closureFrozen(x.status)).map(x => x.id))
  const { data: communityPreferences, error: preferencesError } = await supabase.from('notification_preferences').select('community_id,enabled').eq('user_id', user.id).eq('kind', 'community_announcement')
  const { data: communityModules, error: modulesError } = ids.length ? await supabase.from('community_modules').select('community_id,enabled_modules').in('community_id', ids) : { data: [], error: null }
  checkServerRead('page.app.settings.globalError', globalError || membershipsError || preferencesError || modulesError)
  const announcementCommunities = (allMemberships || []).map(m => ({ id: m.community_id,
    name: ((Array.isArray(m.community) ? m.community[0] : m.community) as { name: string } | null)?.name || '공동체',
    closed: closedIds.has(m.community_id), active: !closedIds.has(m.community_id) && (communityModules || []).some(c => c.community_id === m.community_id && c.enabled_modules.includes('notifications')),
    enabled: (communityPreferences || []).some(p => p.community_id === m.community_id && p.enabled),
  }))

  const { data: checklistAlarms, error: checklistAlarmError } = await supabase.from('checklist_alarm_settings').select('community_id,start_time,interval_hours,enabled_items').eq('user_id', user.id)
  const { data: rankPreferences, error: rankPreferencesError } = await supabase.from('rank_alarm_preferences').select('community_id,overtaken_enabled,leader_enabled').eq('user_id', user.id)
  const { data: rankSettings, error: rankSettingsError } = ids.length ? await supabase.from('rank_alarm_settings').select('community_id,overtaken_enabled,leader_enabled').in('community_id', ids) : { data: [], error: null }
  const { data: systemItems, error: systemItemsError } = await supabase.from('checklist_items').select('community_id,name').eq('user_id', user.id).eq('type', 'SYSTEM').eq('is_active', true).is('deleted_at', null)
  checkServerRead('settings.engagementAlarms', checklistAlarmError || rankPreferencesError || rankSettingsError || systemItemsError)
  const engagementCommunities = (allMemberships || []).map(m => {
    const moduleIds: string[] = (communityModules || []).find(c => c.community_id === m.community_id)?.enabled_modules || []
    const prefs = (rankPreferences || []).find(p => p.community_id === m.community_id)
    const rank = (rankSettings || []).find(r => r.community_id === m.community_id)
    const alarm = (checklistAlarms || []).find(c => c.community_id === m.community_id)
    return { id: m.community_id,
      name: ((Array.isArray(m.community) ? m.community[0] : m.community) as { name: string } | null)?.name || '공동체',
      checklistActive: !closedIds.has(m.community_id) && moduleIds.includes('checklist'), availableItems: (systemItems || []).filter(i => i.community_id === m.community_id).map(i => i.name),
      hasCell: !!m.cell_id, closed: closedIds.has(m.community_id), rankActive: !closedIds.has(m.community_id) && ['notifications', 'cell', 'talent', 'checklist'].every(id => moduleIds.includes(id)),
      overtakenAvailable: !!rank?.overtaken_enabled, leaderAvailable: !!rank?.leader_enabled,
      overtakenEnabled: !!prefs?.overtaken_enabled, leaderEnabled: !!prefs?.leader_enabled, checklist: (alarm || null) as ChecklistAlarm | null }
  })

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-2xl mx-auto">
      <div className="flex items-start justify-between gap-3">
        <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <UserCircle className="w-6 h-6 text-primary" />
          내 정보
        </h1>
        <p className="text-muted-foreground mt-1">프로필을 꾸미고 소속 정보를 확인하세요.</p>
        </div>
        <OperatorPostBell />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>기본 프로필</CardTitle>
          <CardDescription>나를 표현할 이모지와 이름을 설정해 보세요.</CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileForm 
            initialName={profile?.name || ''} 
            initialAvatar={profile?.avatar_icon} 
          />
        </CardContent>
      </Card>

      <fieldset className="min-w-0" disabled={closureFrozen(currentClosure)}><NotificationPreferences community={membership?.community_id || null} active={hasModule(modules, 'notifications') && !closureFrozen(currentClosure)} initial={notificationPreference?.enabled || false} /></fieldset>
      <EngagementAlarmPreferences communities={engagementCommunities} />
      <ExtraNotificationPreferences communities={announcementCommunities} initialOperator={globalPreferences?.operator_enabled || false} />

      {membership && (
        <Card>
          <CardHeader>
            <CardTitle>소속 정보</CardTitle>
            <CardDescription>현재 활동 중인 공동체 정보입니다.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center gap-3 bg-muted p-4 rounded-xl">
              <Users className="w-8 h-8 text-muted-foreground" />
              <div>
                <p className="text-xs text-muted-foreground font-semibold">공동체</p>
                <p className="font-bold text-lg">{(Array.isArray(membership.community) ? membership.community[0] : membership.community)?.name}</p>
              </div>
            </div>
            
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-center gap-3 border p-3 rounded-xl">
                <Shield className="w-6 h-6 text-primary" />
                <div>
                  <p className="text-xs text-muted-foreground font-semibold">직책</p>
                  <p className="font-bold">
                    {membership.role === 'admin' ? '관리자' : membership.role === 'sub_admin' ? '부관리자' : '일반'}
                  </p>
                </div>
              </div>
              
              {hasModule(modules, 'cell') && <div className="flex items-center gap-3 border p-3 rounded-xl">
                <div className="w-6 h-6 flex items-center justify-center bg-primary/10 text-primary rounded-full font-bold text-xs">C</div>
                <div>
                  <p className="text-xs text-muted-foreground font-semibold">소속 셀</p>
                  <p className="font-bold">{(Array.isArray(membership.cell) ? membership.cell[0] : membership.cell)?.name || '미배정'}</p>
                </div>
              </div>}
            </div>
          </CardContent>
        </Card>
      )}

      {closureFrozen(currentClosure) && <Link href="/app/community/closure" className="block underline">폐쇄 예약·탈퇴 관리</Link>}
      {membership && membership.role !== 'admin' && (
        <Card className="border-destructive/20 bg-destructive/5 mt-12">
          <CardHeader>
            <CardTitle className="text-destructive">위험 구역 (Danger Zone)</CardTitle>
            <CardDescription>공동체에서 탈퇴하면 관련된 모든 정보(목양, 달란트 등)가 초기화될 수 있습니다.</CardDescription>
          </CardHeader>
          <CardContent>
            <LeaveCommunityButton communityName={(Array.isArray(membership.community) ? membership.community[0] : membership.community)?.name || '공동체'} />
          </CardContent>
        </Card>
      )}
    </div>
  )
}
