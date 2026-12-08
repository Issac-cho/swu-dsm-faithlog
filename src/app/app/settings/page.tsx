import { checkServerRead } from '@/lib/server-errors'
import { getCommunityModules } from '@/lib/community-modules-server'
import { hasModule } from '@/lib/community-modules'
import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import ProfileForm from './ProfileForm'
import NotificationPreferences from './NotificationPreferences'
import ExtraNotificationPreferences from './ExtraNotificationPreferences'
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
  const { data: membership } = await supabase
    .from('community_memberships')
    .select('community_id, role, community:communities(name), cell:cells(name)')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false }).limit(1).maybeSingle()

  const modules = membership ? await getCommunityModules(supabase, membership.community_id) : []
  const { data: notificationPreference, error: notificationError } = membership
    ? await supabase.from('notification_preferences').select('enabled').eq('community_id', membership.community_id)
      .eq('user_id', user.id).eq('kind', 'community_prayer').maybeSingle()
    : { data: null, error: null }
  checkServerRead('page.app.settings.notificationError', notificationError)
  const { data: globalPreferences, error: globalError } = await supabase.from('notification_global_preferences').select('personal_enabled,operator_enabled').eq('user_id', user.id).maybeSingle()
  const { data: allMemberships, error: membershipsError } = await supabase.from('community_memberships').select('community_id,community:communities(name)').eq('user_id', user.id)
  const ids = (allMemberships || []).map(m => m.community_id)
  const { data: communityPreferences, error: preferencesError } = await supabase.from('notification_preferences').select('community_id,enabled').eq('user_id', user.id).eq('kind', 'community_announcement')
  const { data: communityModules, error: modulesError } = ids.length ? await supabase.from('community_modules').select('community_id,enabled_modules').in('community_id', ids) : { data: [], error: null }
  checkServerRead('page.app.settings.globalError', globalError || membershipsError || preferencesError || modulesError)
  const announcementCommunities = (allMemberships || []).map(m => ({ id: m.community_id,
    name: ((Array.isArray(m.community) ? m.community[0] : m.community) as { name: string } | null)?.name || '공동체',
    active: (communityModules || []).some(c => c.community_id === m.community_id && c.enabled_modules.includes('notifications')),
    enabled: (communityPreferences || []).some(p => p.community_id === m.community_id && p.enabled),
  }))

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-2xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <UserCircle className="w-6 h-6 text-primary" />
          내 정보
        </h1>
        <p className="text-muted-foreground mt-1">프로필을 꾸미고 소속 정보를 확인하세요.</p>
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

      <NotificationPreferences community={membership?.community_id || null} active={hasModule(modules, 'notifications')} initial={notificationPreference?.enabled || false} />
      <ExtraNotificationPreferences communities={announcementCommunities} initialPersonal={globalPreferences?.personal_enabled || false} initialOperator={globalPreferences?.operator_enabled || false} />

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
                <p className="font-bold text-lg">{(membership.community as any)?.name}</p>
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
                  <p className="font-bold">{(membership.cell as any)?.name || '미배정'}</p>
                </div>
              </div>}
            </div>
          </CardContent>
        </Card>
      )}

      {membership && membership.role !== 'admin' && (
        <Card className="border-destructive/20 bg-destructive/5 mt-12">
          <CardHeader>
            <CardTitle className="text-destructive">위험 구역 (Danger Zone)</CardTitle>
            <CardDescription>공동체에서 탈퇴하면 관련된 모든 정보(목양, 달란트 등)가 초기화될 수 있습니다.</CardDescription>
          </CardHeader>
          <CardContent>
            <LeaveCommunityButton communityName={(membership.community as any)?.name || '공동체'} />
          </CardContent>
        </Card>
      )}
    </div>
  )
}
