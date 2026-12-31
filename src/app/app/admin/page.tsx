import { closureFrozen } from '@/lib/community-closure'
import CommunityClosureControls from '@/components/CommunityClosureControls'
import { closureStatus, closureEnabled, closureAdmission } from '@/lib/community-closure-server'
import AdminNavigation from '@/app/app/admin/AdminNavigation'
import { adminGroups, adminHref, type AdminQuery } from '@/lib/admin-navigation'
import ThemeSettings from '@/app/app/admin/ThemeSettings'
import { getCommunityTheme } from '@/lib/community-theme-server'
import { checkServerRead } from '@/lib/server-errors'
import PrayerSettings from './PrayerSettings'
import NotificationSettings from './NotificationSettings'
import { pushConfigured } from '@/lib/notifications-server'
import NoticeSettings from '@/app/app/admin/NoticeSettings'
import DashboardEditor from '@/app/app/admin/DashboardEditor'
import { getDashboardLayout } from '@/lib/dashboard-layout-server'
import { getCommunityModules } from '@/lib/community-modules-server'
import { hasModule } from '@/lib/community-modules'
import ModuleManager from '@/app/app/admin/ModuleManager'
import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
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

export default async function AdminPage({ searchParams }: { searchParams?: Promise<AdminQuery> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  // Verify admin access
  const admission = await closureAdmission(supabase)
  let adminMembershipQuery = supabase
    .from('community_memberships')
    .select('community_id, role, community:communities(name)')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(1)
  if (admission?.membershipId) adminMembershipQuery = adminMembershipQuery.eq('id', admission.membershipId)
  const { data: myMembership } = await adminMembershipQuery.single()

  if (!myMembership || !['admin', 'sub_admin'].includes(myMembership.role)) {
    return (
      <div className="p-4 md:p-6 text-center text-destructive">
        관리자 권한이 없습니다.
      </div>
    )
  }

  const communityId = myMembership.community_id
  const base = '/app/admin'
  const query = await searchParams || {}
  const requestedTask = typeof query.task === 'string' ? query.task : undefined

  // Fetch community details
  const { data: communityInfo, error: communityError } = await supabase
    .from('communities')
    .select('name, join_password')
    .eq('id', communityId)
    .single()

  checkServerRead('admin.community', communityError)
  const communityName = communityInfo?.name || ''
  const joinPassword = communityInfo?.join_password || ''

  const modules = await getCommunityModules(supabase, communityId)
  const { data: notificationSchedule, error: notificationError } = await supabase.from('notification_schedules')
    .select('community_id,campaign_id,times,start_time,interval_hours,messages,enabled').eq('community_id', communityId).maybeSingle()
  checkServerRead('admin.notificationSchedule', notificationError)
  const groups = adminGroups(modules, !!notificationSchedule, closureEnabled() && myMembership.role === 'admin')
  const group = groups.find(item => item.id === query.group)
  const task = group?.tasks.find(item => item.id === requestedTask)
  if ((query.group && !group) || (query.task && !task)) redirect(adminHref(base, group?.id))
  const currentTask = task?.id
  const closure = closureEnabled() ? await closureStatus(supabase, communityId) : null
  const { data: notificationSummary, error: summaryError } = currentTask === 'notifications'
    ? await supabase.rpc('notification_summary', { p_community: communityId }) : { data: [], error: null }
  checkServerRead('admin.notificationSummary', summaryError)
  const { data: prayerCampaigns, error: prayerError } = hasModule(modules, 'prayer') && ['prayer', 'notifications'].includes(currentTask || '')
    ? await supabase.from('prayer_campaigns').select('*').eq('community_id', communityId).order('start_date', { ascending: false })
    : { data: [], error: null }
  checkServerRead('page.app.admin.prayerError', prayerError)
  const theme = currentTask === 'theme' ? await getCommunityTheme(supabase, communityId) : { theme: 'pink' as const, failed: false }
  const { data: notice, error: noticeError } = hasModule(modules, 'notice') && ['notice', 'dashboard'].includes(currentTask || '')
    ? await supabase.from('community_notices').select('body').eq('community_id', communityId).maybeSingle() : { data: null, error: null }
  checkServerRead('admin.notice.read', noticeError)
  const dashboardLayout = currentTask === 'dashboard' ? await getDashboardLayout(supabase, communityId) : []

  // Fetch cells
  const { data: cells, error: cellsError } = hasModule(modules, 'cell') && ['cells', 'members'].includes(currentTask || '') ? await supabase
    .from('cells')
    .select('*')
    .eq('community_id', communityId)
    .order('created_at', { ascending: true }) : { data: [], error: null }

  // Fetch all members in this community
  const { data: members, error: membersError } = ['members', 'shepherd'].includes(currentTask || '') ? await supabase
    .from('community_memberships')
    .select('id, user_id, role, cell_id, profile:profiles(name, avatar_icon)')
    .eq('community_id', communityId)
    .order('created_at', { ascending: true }) : { data: [], error: null }

  // Transform members for shepherd manager
  const flatMembers = members?.map(m => ({
    id: m.id,
    user_id: m.user_id,
    name: (Array.isArray(m.profile) ? m.profile[0] : m.profile)?.name || '이름 없음',
    avatar_icon: (Array.isArray(m.profile) ? m.profile[0] : m.profile)?.avatar_icon || '👤',
  })) || []

  // Fetch shepherd relationships for this community
  const memberIds = flatMembers.map(m => m.user_id)
  const { data: relationships, error: relationshipsError } = currentTask === 'shepherd' && memberIds.length > 0 && hasModule(modules, 'shepherd') ? await supabase
    .from('shepherd_relationships')
    .select('*')
    .in('shepherd_id', memberIds)
    .eq('community_id', communityId) : { data: [], error: null }

  // Fetch talent policies
  const { data: policies, error: policiesError } = currentTask === 'policies' && hasModule(modules, 'talent') ? await supabase
    .from('talent_policies')
    .select('*')
    .eq('community_id', communityId)
    .order('checklist_name', { ascending: true }) : { data: [], error: null }

  checkServerRead('admin.data', cellsError || membersError || policiesError || relationshipsError)

  return (
    <fieldset className="min-w-0" disabled={closureFrozen(closure) && currentTask !== 'closure'}>
    <div className="admin-workspace min-w-0 w-full max-w-5xl mx-auto p-4 md:p-6 space-y-4">
      <div>
        <h1 className="text-2xl font-bold">관리자 페이지</h1>
        <p className="text-muted-foreground">{communityName} 공동체 관리</p>
      </div>

      <AdminNavigation base={base} groups={groups} groupId={group?.id} taskId={currentTask} />

      {currentTask === 'theme' && <ThemeSettings key={communityId + String(theme.failed)} communityId={communityId} communityName={communityName} initialTheme={theme.theme} failed={theme.failed} />}

      {currentTask === 'modules' && <ModuleManager key={communityId + modules.join(',')} communityId={communityId} enabled={modules} />}
      {currentTask === 'notice' && <NoticeSettings key={communityId} communityId={communityId} initialBody={notice?.body || ''} />}
      {currentTask === 'announcements' && <Card><CardHeader><CardTitle>공동체 공지 알림</CardTitle></CardHeader><CardContent>
        <Link className="underline" href={`/app/notifications/manage?kind=community_announcement&community=${communityId}&returnTo=${encodeURIComponent(adminHref(base, 'messages', 'announcements'))}`}>공지 작성·즉시 발송·예약 관리</Link>
      </CardContent></Card>}
      {currentTask === 'rank-alarms' && <Card><CardHeader><CardTitle>셀 경쟁 알림</CardTitle></CardHeader><CardContent><Link className="underline" href={`/app/notifications/rank-settings?community=${communityId}`}>추월·1위 변경 알림 설정</Link></CardContent></Card>}

      {currentTask === 'prayer' && <PrayerSettings key={JSON.stringify([communityId, prayerCampaigns])} communityId={communityId} campaigns={prayerCampaigns || []} notificationHref={adminHref(base, 'messages', 'notifications')} />}

      {currentTask === 'notifications' && <NotificationSettings
        key={JSON.stringify([communityId, notificationSchedule, modules])} communityId={communityId} initial={notificationSchedule}
        campaigns={prayerCampaigns || []} active={hasModule(modules, 'notifications')} prayerActive={hasModule(modules, 'prayer')}
        summary={notificationSummary || []} ready={pushConfigured()} />}

      {currentTask === 'dashboard' && <DashboardEditor key={JSON.stringify([communityId, modules, dashboardLayout])} communityId={communityId} modules={modules} initialLayout={dashboardLayout} noticeBody={notice?.body || ''} />}

      {currentTask === 'closure' && closure && <CommunityClosureControls community={communityId} status={closure} />}
      {currentTask === 'password' && <CommunitySettings key={communityId} communityId={communityId} initialPassword={joinPassword} />}

      <div className="min-w-0 space-y-4">
        {currentTask === 'cells' && <Card>
          <CardHeader>
            <CardTitle>셀 추가</CardTitle>
          </CardHeader>
          <CardContent>
            <CreateCellForm key={communityId} communityId={communityId} />
            <div className="mt-6 space-y-2">
              <h3 className="font-semibold text-sm text-muted-foreground">현재 셀 목록</h3>
              <CellManager key={communityId} cells={cells || []} />
            </div>
          </CardContent>
        </Card>}

        {currentTask === 'members' && <Card>
          <CardHeader>
            <CardTitle>공동체 인원 및 셀 배정</CardTitle>
          </CardHeader>
          <CardContent>
            <Table className="admin-members">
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
                  const profile = (Array.isArray(member.profile) ? member.profile[0] : member.profile)
                  const name = profile?.name || '이름 없음'
                  const avatar = profile?.avatar_icon || '👤'
                  return (
                    <TableRow key={member.id}>
                      <TableCell data-label="이름" className="font-medium">
                        <span className="inline-flex items-center gap-2">
                        <span className="text-xl">{avatar}</span>
                        <span className="break-all">{name}</span></span>
                      </TableCell>
                      <TableCell data-label="권한">
                        {member.role === 'admin' ? (
                          <span className="font-bold text-primary">관리자</span>
                        ) : member.role === 'sub_admin' ? (
                          <span className="font-semibold text-blue-600">부관리자</span>
                        ) : '일반 멤버'}
                      </TableCell>
                      {hasModule(modules, 'cell') && <TableCell data-label="소속 셀">
                        <CellAssigner
                          membershipId={member.id}
                          currentCellId={member.cell_id}
                          cells={cells || []}
                        />
                      </TableCell>}

                      <TableCell data-label="관리" className="space-x-1">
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
            {members?.length === 0 && <p className="py-4 text-sm text-muted-foreground">아직 구성원이 없습니다.</p>}
          </CardContent>
        </Card>}

        {currentTask === 'shepherd' && <AdminShepherdManager key={communityId} communityId={communityId} members={flatMembers} relationships={relationships || []} />}

        {currentTask === 'policies' && <TalentPolicyManager key={communityId} policies={policies || []} communityId={communityId} />}

        {/* 달란트 초기화 */}
        {currentTask === 'reset' && <div className="md:col-span-2 border border-destructive/30 rounded-lg p-4 space-y-3">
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
    </fieldset>
  )
}
