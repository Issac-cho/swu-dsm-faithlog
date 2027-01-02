import CommunityClosureBoundary from '@/components/CommunityClosureBoundary'
import { closureAdmission, closureStatus } from '@/lib/community-closure-server'
import PostUnreadProvider from '@/components/PostUnreadProvider'
import MaintenanceWatcher from '@/components/MaintenanceWatcher'
import { maintenanceConfig } from '@/lib/maintenance'
import OperatorPostBell from '@/components/OperatorPostBell'
import CommunityTheme from '@/components/CommunityTheme'
import { getCommunityTheme } from '@/lib/community-theme-server'
import { getCommunityModules } from '@/lib/community-modules-server'
import { communityNav, hasModule } from '@/lib/community-modules'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import LogoutButton from '@/components/LogoutButton'
import Link from 'next/link'
import MobileNav from '@/components/MobileNav'
import AnalyticsTracker from '@/components/AnalyticsTracker'
import BackButton from '@/components/BackButton'
import { readAuthUser } from '@/lib/auth-server'
import { checkServerRead } from '@/lib/server-errors'
import { ChristmasEffects } from '@/components/ChristmasEffects'
import AdminModuleAnnouncement from '@/components/AdminModuleAnnouncement'
import { canSeeModuleAnnouncement } from '@/lib/admin-module-announcement'
import { closureFrozen } from '@/lib/community-closure'

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const supabase = await createClient()
  const user = await readAuthUser(supabase)

  if (!user) {
    redirect('/login')
  }

  // Fetch operator status
  const { data: operatorData, error: operatorError } = await supabase
    .from('system_operators')
    .select('user_id')
    .eq('user_id', user.id)
    .maybeSingle()
  
  checkServerRead('community.operator.read', operatorError)
  const isOperator = !!operatorData
  // In verify, createClient above already authenticated and admitted this user.
  const verifying = maintenanceConfig().mode === 'verify'

  // Fetch membership
  const admission = await closureAdmission(supabase)
  let membershipQuery = supabase
    .from('community_memberships')
    .select('*, community:communities(name), cell:cells(name)')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(1)
  if (admission?.membershipId) membershipQuery = membershipQuery.eq('id', admission.membershipId)
  const { data: membership, error: membershipError } = await membershipQuery.maybeSingle()

  checkServerRead('community.layout-membership.read', membershipError)
  const closure = membership ? await closureStatus(supabase, membership.community_id) : null
  const modules = membership ? await getCommunityModules(supabase, membership.community_id) : []

  const theme = membership ? await getCommunityTheme(supabase, membership.community_id) : { theme: 'pink' as const }

  return (
    <>
      <MaintenanceWatcher verifyAllowed={isOperator || verifying} />
      {verifying && <aside className="sticky top-0 z-20 bg-amber-100 px-4 py-3 text-center text-sm text-amber-950">
        서비스 점검 · 기능 검증 중입니다. 테스트한 변경은 실제 데이터에 반영됩니다.
        <form action="/api/maintenance/logout" method="post" className="inline ml-3"><button className="underline">검증 종료</button></form>
      </aside>}
      <CommunityTheme key={membership?.community_id || 'none'}
        communityId={membership?.community_id || null} initialTheme={theme.theme} />
    <PostUnreadProvider key={user.id} userId={user.id}>
    <ChristmasEffects>
    <div className="min-h-screen flex flex-col bg-background"
      data-maintenance-user={verifying ? user.id : undefined}
      data-maintenance-community={verifying ? membership?.community_id : undefined}
      data-maintenance-role={verifying ? membership?.role : undefined}
      data-maintenance-supabase={verifying ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin : undefined}>
      <header className="sticky top-0 z-10 flex min-h-16 items-center justify-between gap-2 border-b bg-background px-3 md:px-6">
        <div className="flex min-w-0 items-center gap-1 sm:gap-4 [&>button]:mr-0">
          <BackButton />
          <Link href="/app/dashboard" data-christmas-logo className="shrink-0 font-semibold text-lg">
            FaithLog
          </Link>
          <nav className="hidden xl:flex flex-wrap gap-3 ml-4 text-sm font-medium">
            {communityNav(modules).filter(item => item.href !== '/app/settings').map(item => (
              <Link key={item.href} href={item.href} className="hover:text-primary">{item.label}</Link>
            ))}
            {['admin', 'sub_admin'].includes(membership?.role) && (
              <Link href="/app/admin" className="text-primary hover:underline">관리자</Link>
            )}
            {isOperator && (
              <Link href="/app/operator" className="text-destructive font-bold hover:underline">👑 시스템 운영자</Link>
            )}
            <Link href="/app/settings" className="hover:text-primary">내 정보</Link>
          </nav>
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-3">
          <div className="text-sm text-muted-foreground hidden min-w-0 max-w-40 truncate xl:block">
            {membership ? `${membership.community?.name} ${hasModule(modules, 'cell') ? membership.cell?.name || '(셀 미배정)' : ''}` : '소속 없음'}
          </div>
          <OperatorPostBell />
          <MobileNav modules={modules} isAdmin={['admin', 'sub_admin'].includes(membership?.role)} isOperator={isOperator} />
          <LogoutButton />
        </div>
      </header>
      <AnalyticsTracker userId={user.id} />
      {!verifying && membership && canSeeModuleAnnouncement(membership.role) && !closureFrozen(closure) &&
        <AdminModuleAnnouncement key={`${user.id}:${membership.community_id}`} userId={user.id} communityId={membership.community_id} role={membership.role} />}
      <main className="flex-1 w-full max-w-5xl mx-auto">
        <CommunityClosureBoundary community={membership?.community_id || null} status={closure} blocked={!!admission?.blocked && !admission.membershipId}>{children}</CommunityClosureBoundary>
      </main>
    </div>
    </ChristmasEffects>
    </PostUnreadProvider>
    </>
  )
}
