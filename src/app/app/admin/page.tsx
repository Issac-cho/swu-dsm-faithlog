import ThemeSettings from '@/app/app/admin/ThemeSettings'
import { getCommunityTheme } from '@/lib/community-theme-server'
import { checkServerRead } from '@/lib/server-errors'
import PrayerSettings from './PrayerSettings'
import NotificationSettings from './NotificationSettings'
import { pushConfigured } from '@/lib/notifications-server'
import DashboardEditor from '@/app/app/admin/DashboardEditor'
import { getDashboardLayout } from '@/lib/dashboard-layout-server'
import { getCommunityModules } from '@/lib/community-modules-server'
import { hasModule } from '@/lib/community-modules'
import ModuleManager from '@/app/app/admin/ModuleManager'
import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import Link from 'next/link'
import CreateCellForm from '@/app/app/admin/CreateCellForm'
import CellAssigner from './CellAssigner'
import CellManager from './CellManager'
import AdminShepherdManager from './AdminShepherdManager'
import TalentPolicyManager from './TalentPolicyManager'
import ResetTalentsButton from './ResetTalentsButton'
import CommunitySettings from './CommunitySettings'
import RemoveMemberButton from './RemoveMemberButton'
import ChangeRoleButton from './ChangeRoleButton'

export default async function AdminPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  // Verify admin access
  const { data: myMembership } = await supabase
    .from('community_memberships')
    .select('community_id, role, community:communities(name)')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .single()

  if (!myMembership || !['admin', 'sub_admin'].includes(myMembership.role)) {
    return (
      <div className="p-4 md:p-6 text-center text-destructive">
        관리자 권한이 없습니다.
      </div>
    )
  }

  const communityId = myMembership.community_id
  // Fetch community details
  const { data: communityInfo } = await supabase
    .from('communities')
    .select('name, join_password')
    .eq('id', communityId)
    .single()

  const communityName = communityInfo?.name || ''
  const joinPassword = communityInfo?.join_password || ''

  const modules = await getCommunityModules(supabase, communityId)
  const { data: notificationSchedule, error: notificationError } = await supabase.from('notification_schedules')
    .select('community_id,campaign_id,times,start_time,interval_hours,messages,enabled').eq('community_id', communityId).maybeSingle()
  const { data: notificationSummary, error: summaryError } = await supabase.rpc('notification_summary', { p_community: communityId })
  checkServerRead('page.app.admin.notificationError', notificationError || summaryError)
  const { data: prayerCampaigns, error: prayerError } = hasModule(modules, 'prayer')
    ? await supabase.from('prayer_campaigns').select('*').eq('community_id', communityId).order('start_date', { ascending: false })
    : { data: [], error: null }
  checkServerRead('page.app.admin.prayerError', prayerError)
  const theme = await getCommunityTheme(supabase, communityId)
  const dashboardLayout = await getDashboardLayout(supabase, communityId)

  // Fetch cells
  const { data: cells } = hasModule(modules, 'cell') ? await supabase
    .from('cells')
    .select('*')
    .eq('community_id', communityId)
    .order('created_at', { ascending: true }) : { data: [] }

  // Fetch all members in this community
  const { data: members } = await supabase
    .from('community_memberships')
    .select('id, user_id, role, cell_id, profile:profiles(name, avatar_icon)')
    .eq('community_id', communityId)
    .order('created_at', { ascending: true })

  // Transform members for shepherd manager
  const flatMembers = members?.map(m => ({
    id: m.id,
    user_id: m.user_id,
    name: (m.profile as any)?.name || '이름 없음',
    avatar_icon: (m.profile as any)?.avatar_icon || '👤',
  })) || []

  // Fetch shepherd relationships for this community
  const memberIds = flatMembers.map(m => m.user_id)
  const { data: relationships } = hasModule(modules, 'shepherd') ? await supabase
    .from('shepherd_relationships')
    .select('*')
    .in('shepherd_id', memberIds)
    .eq('community_id', communityId) : { data: [] }

  // Fetch talent policies
  const { data: policies } = hasModule(modules, 'talent') ? await supabase
    .from('talent_policies')
    .select('*')
    .eq('community_id', communityId)
    .order('checklist_name', { ascending: true }) : { data: [] }

  return (
    <div className="p-4 md:p-6 space-y-8">
      <div>
        <h1 className="text-2xl font-bold">관리자 페이지</h1>
        <p className="text-muted-foreground">{communityName} 공동체 관리</p>
      </div>

      <ThemeSettings key={communityId + String(theme.failed)} communityId={communityId} communityName={communityName} initialTheme={theme.theme} failed={theme.failed} />

      <ModuleManager key={modules.join(',')} communityId={communityId} enabled={modules} />
      <Card><CardHeader><CardTitle>공동체 공지 알림</CardTitle></CardHeader><CardContent>
        <Link className="underline" href={`/app/notifications/manage?kind=community_announcement&community=${communityId}`}>공지 작성·즉시 발송·예약 관리</Link>
      </CardContent></Card>

      {hasModule(modules, 'prayer') && <PrayerSettings key={JSON.stringify(prayerCampaigns)} communityId={communityId} campaigns={prayerCampaigns || []} />}

      {(hasModule(modules, 'notifications') || notificationSchedule) && <NotificationSettings
        key={JSON.stringify([notificationSchedule, modules])} communityId={communityId} initial={notificationSchedule}
        campaigns={prayerCampaigns || []} active={hasModule(modules, 'notifications')} prayerActive={hasModule(modules, 'prayer')}
        summary={notificationSummary || []} ready={pushConfigured()} />}

      <DashboardEditor key={JSON.stringify([modules, dashboardLayout])} communityId={communityId} modules={modules} initialLayout={dashboardLayout} />

      <CommunitySettings communityId={communityId} initialPassword={joinPassword} />

      <div className="grid md:grid-cols-2 gap-6">
        {hasModule(modules, 'cell') && <Card>
          <CardHeader>
            <CardTitle>셀 추가</CardTitle>
          </CardHeader>
          <CardContent>
            <CreateCellForm communityId={communityId} />
            <div className="mt-6 space-y-2">
              <h3 className="font-semibold text-sm text-muted-foreground">현재 셀 목록</h3>
              <CellManager cells={cells || []} />
            </div>
          </CardContent>
        </Card>}

        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle>공동체 인원 및 셀 배정</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>이름</TableHead>
                  <TableHead>권한</TableHead>
                  {hasModule(modules, 'cell') && <TableHead>소속 셀</TableHead>}

                  <TableHead>관리</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {members?.map((member) => {
                  const profile = member.profile as any
                  const name = profile?.name || '이름 없음'
                  const avatar = profile?.avatar_icon || '👤'
                  return (
                    <TableRow key={member.id}>
                      <TableCell className="font-medium flex items-center gap-2">
                        <span className="text-xl">{avatar}</span>
                        <span>{name}</span>
                      </TableCell>
                      <TableCell>
                        {member.role === 'admin' ? (
                          <span className="font-bold text-primary">관리자</span>
                        ) : member.role === 'sub_admin' ? (
                          <span className="font-semibold text-blue-600">부관리자</span>
                        ) : '일반 멤버'}
                      </TableCell>
                      {hasModule(modules, 'cell') && <TableCell>
                        <CellAssigner
                          membershipId={member.id}
                          currentCellId={member.cell_id}
                          cells={cells || []}
                        />
                      </TableCell>}

                      <TableCell className="space-x-1">
                        {myMembership.role === 'admin' && member.role !== 'admin' && (
                          <ChangeRoleButton
                            membershipId={member.id}
                            currentRole={member.role}
                            memberName={name}
                          />
                        )}
                        {(myMembership.role === 'admin' || member.role === 'member') && member.role !== 'admin' && (
                          <RemoveMemberButton 
                            membershipId={member.id} 
                            memberName={name} 
                          />
                        )}
                      </TableCell>
                    </TableRow>
                  )})}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {hasModule(modules, 'shepherd') && <AdminShepherdManager communityId={communityId} members={flatMembers} relationships={relationships || []} />}

        {hasModule(modules, 'talent') && <TalentPolicyManager policies={policies || []} communityId={communityId} />}

        {/* 달란트 초기화 */}
        {hasModule(modules, 'talent') && <div className="md:col-span-2 border border-destructive/30 rounded-lg p-4 space-y-3">
          <div>
            <h3 className="font-semibold text-sm">달란트 전체 초기화</h3>
            <p className="text-xs text-muted-foreground mt-1">
              공동체 전체 멤버의 달란트를 0으로 초기화합니다. 체크리스트 기록은 보존됩니다. 이 작업은 되돌릴 수 없습니다.
            </p>
          </div>
          <ResetTalentsButton communityId={communityId} />
        </div>}
      </div>
    </div>
  )
}
