import RecoveryPageMarker from '@/components/RecoveryPageMarker'
import ReadFailureCard from '@/components/ReadFailureCard'
import { logServerFailure, checkServerRead } from '@/lib/server-errors'
import type { ReactNode } from 'react'
import { rankCellTotals } from '@/lib/engagement-alarms'
import { DASHBOARD_CARDS, visibleDashboardCards, type DashboardCardId } from '@/lib/dashboard-layout'
import { getDashboardLayout } from '@/lib/dashboard-layout-server'
import { getCommunityContext } from '@/lib/community-modules-server'
import { hasModule } from '@/lib/community-modules'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { formatInTimeZone } from 'date-fns-tz'
import { startOfWeek, format } from 'date-fns'
import WeeklyProgressCard from './WeeklyProgressCard'
import { calculateDayProgress } from '@/utils/progress'
import { ChristmasCard } from '@/components/ChristmasEffects'

export default async function DashboardPage() {
  const { supabase, user, membership, modules } = await getCommunityContext()
  const { data: community, error: communityError } = await supabase.from('communities').select('name').eq('id', membership.community_id).single()
  checkServerRead('community.name.read', communityError)

  const layout = await getDashboardLayout(supabase, membership.community_id)
  const shown = visibleDashboardCards(layout, modules)
  const failures: Partial<Record<DashboardCardId, string>> = {}
  const cardFailure = (card: DashboardCardId, operation: string, error: unknown) => {
    if (error) failures[card] = logServerFailure(operation, error)
  }

  const today = new Date()
  const todayInKST = formatInTimeZone(today, 'Asia/Seoul', 'yyyy-MM-dd')
  
  // Check for active bonus policy
  const { data: activeBonus, error: bonusError } = shown.includes('today') && hasModule(modules, 'talent') ? await supabase
    .from('talent_policies')
    .select('bonus_title, bonus_start_date, bonus_end_date')
    .eq('community_id', membership.community_id)
    .eq('is_bonus', true)
    .lte('bonus_start_date', todayInKST)
    .gte('bonus_end_date', todayInKST)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle() : { data: null, error: null }
  cardFailure('today', 'dashboard.bonus.read', bonusError)
  
  // 1. Fetch today's checklist stats
  const { data: items, error: itemsError } = shown.includes('today') ? await supabase
    .from('checklist_items')
    .select('id, type, is_active, created_at, updated_at, deleted_at')
    .eq('user_id', user.id)
    .eq('community_id', membership.community_id) : { data: [], error: null }
  cardFailure('today', 'dashboard.items.read', itemsError)

  const itemIds = items?.map(i => i.id) || []

  const { data: todayRecords, error: recordsError } = shown.includes('today') ? await supabase
    .from('checklist_records')
    .select('checklist_item_id, record_date, completed')
    .is('deleted_at', null)
    .eq('user_id', user.id)
    .in('checklist_item_id', itemIds.length > 0 ? itemIds : ['00000000-0000-0000-0000-000000000000'])
    .eq('record_date', todayInKST)
    .eq('completed', true) : { data: [], error: null }
  cardFailure('today', 'dashboard.records.read', recordsError)

  const { total: totalItems, completed: completedItems, percentage } = calculateDayProgress(items || [], todayRecords || [], todayInKST)
  const todayProgress = Math.round(percentage)

  // 2. Fetch Cell Rankings using the RPC function
  let cellRankings: { cell_id: string; cell_name: string; total_talent: number; rank: number }[] = []
  const { data: rankingData, error: rankingError } = shown.includes('ranking') ? await supabase.rpc('get_cell_talent_totals', {
    p_community_id: membership.community_id
  }) : { data: [], error: null }
  
  cardFailure('ranking', 'dashboard.ranking.read', rankingError)
  if (!rankingError && rankingData) {
    // Sort by total_talent descending
    cellRankings = rankCellTotals(rankingData)
  }

  // 3. Fetch Weekly Reflection
  const weekStart = startOfWeek(today, { weekStartsOn: 0 })
  const weekStartStr = format(weekStart, 'yyyy-MM-dd')
  const { data: reflection, error: reflectionError } = shown.includes('commitment') ? await supabase
    .from('weekly_reflections')
    .select('commitment')
    .eq('user_id', user.id)
    .eq('community_id', membership.community_id)
    .eq('week_start_date', weekStartStr)
    .is('deleted_at', null)
    .maybeSingle() : { data: null, error: null }
  cardFailure('commitment', 'dashboard.reflection.read', reflectionError)

  const { data: notice, error: noticeError } = shown.includes('notice') ? await supabase
    .from('community_notices').select('body').eq('community_id', membership.community_id).maybeSingle() : { data: null, error: null }
  cardFailure('notice', 'dashboard.notice.read', noticeError)
  const visible = shown.filter(id => id !== 'notice' || failures.notice || notice?.body?.trim())

  const cards: Partial<Record<DashboardCardId, ReactNode>> = {
    notice: (<Card className="border-primary/20 bg-primary/5"><CardHeader><CardTitle>공동체 공지</CardTitle></CardHeader>
      <CardContent><p className="min-h-[4.5rem] whitespace-pre-wrap break-words text-sm leading-6">{notice?.body}</p></CardContent></Card>),
    today: (<Card className={`flex flex-col relative overflow-hidden transition-all duration-300 ${activeBonus ? 'border-yellow-400 bg-gradient-to-br from-yellow-50 to-orange-50 shadow-md ring-1 ring-yellow-400/50' : ''}`}>
          {activeBonus && (
            <div className="absolute top-0 right-0 bg-gradient-to-r from-yellow-400 to-yellow-600 text-yellow-950 text-xs font-bold px-3 py-1 rounded-bl-lg shadow-sm animate-pulse">
              보너스 기간!
            </div>
          )}
          <CardHeader>
            <div className="flex justify-between items-start gap-2">
              <div>
                <CardTitle>오늘의 체크리스트</CardTitle>
                <CardDescription>{todayInKST}</CardDescription>
              </div>
              {activeBonus && (
                <div className="text-right flex-shrink-0 mt-3 sm:mt-0 pr-1">
                  <div className="text-sm font-bold text-yellow-700 flex items-center justify-end">
                    ✨ {activeBonus.bonus_title} ✨
                  </div>
                  <div className="text-xs text-yellow-700/70 font-medium">
                    {activeBonus.bonus_start_date} ~ {activeBonus.bonus_end_date}
                  </div>
                </div>
              )}
            </div>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col justify-between space-y-6">
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span>진행률</span>
                <span className="font-bold">{todayProgress}% ({completedItems}/{totalItems})</span>
              </div>
              <div className="h-4 w-full bg-muted rounded-full overflow-hidden">
                <div 
                  className="h-full bg-primary transition-all duration-500 ease-in-out" 
                  style={{ width: `${todayProgress}%` }}
                />
              </div>
            </div>
            <Link href="/app/checklist" className="w-full">
              <Button className="w-full">체크리스트 작성하기</Button>
            </Link>
          </CardContent>
        </Card>),
    weekly: shown.includes('weekly') ? <WeeklyProgressCard userId={user.id} communityId={membership.community_id} talentEnabled={hasModule(modules, 'talent')} /> : null,
    commitment: (<Card className="flex flex-col">
          <CardHeader>
            <CardTitle>이번 주 다짐</CardTitle>
            <CardDescription>잊지 말고 실천해보세요.</CardDescription>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col justify-between space-y-4">
            <div className="p-4 bg-muted/50 rounded-lg flex-1">
              {reflection?.commitment ? (
                <p className="text-sm whitespace-pre-wrap">{reflection.commitment}</p>
              ) : (
                <p className="text-sm text-muted-foreground italic">이번 주 다짐을 아직 작성하지 않았습니다.</p>
              )}
            </div>
            <Link href="/app/reflection" className="w-full">
              <Button variant="outline" className="w-full">다짐/평가 보러가기</Button>
            </Link>
          </CardContent>
        </Card>),
    ranking: (<Card className="flex flex-col">
          <CardHeader>
            <CardTitle>공동체 셀 랭킹</CardTitle>
            <CardDescription>우리 셀의 달란트 현황입니다.</CardDescription>
          </CardHeader>
          <CardContent>
            {cellRankings.length === 0 ? (
              <p className="text-sm text-muted-foreground">아직 랭킹 정보가 없습니다.</p>
            ) : (
              <ul className="space-y-4">
                {cellRankings.map((cell) => (
                  <li key={cell.cell_id} className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <span className={`font-bold w-5 text-center ${cell.rank === 1 ? 'text-yellow-500' : cell.rank === 2 ? 'text-slate-400' : cell.rank === 3 ? 'text-amber-700' : 'text-muted-foreground'}`}>
                        {cell.rank}
                      </span>
                      <span className="font-medium">{cell.cell_name}</span>
                    </div>
                    <span className="text-sm font-bold bg-primary/10 text-primary px-2 py-1 rounded-md">
                      {cell.total_talent} T
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>),
  }
  for (const id of ['notice', 'today', 'ranking', 'commitment'] as const) {
    const reference = failures[id]
    if (reference) cards[id] = <ReadFailureCard title={DASHBOARD_CARDS.find(card => card.id === id)!.title} reference={reference} />
  }
  const shortcuts = { cell: '/app/cell', shepherd: '/app/shepherd', directory: '/app/directory' } as const
  for (const id of ['cell', 'shepherd', 'directory'] as const) {
    const title = DASHBOARD_CARDS.find(card => card.id === id)!.title
    cards[id] = <Card><CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent><Link href={shortcuts[id]} className="text-primary underline">이동하기</Link></CardContent></Card>
  }
  const isAdmin = ['admin', 'sub_admin'].includes(membership.role)

  return (
    <div className="p-4 md:p-6 space-y-8 overflow-x-clip">
      <RecoveryPageMarker />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="text-2xl font-bold">대시보드</h1>
          <p className="text-muted-foreground">{community?.name} 공동체에서의 영성생활</p></div>
        {isAdmin && <Link href="/app/admin?group=appearance&task=dashboard" className="text-sm text-primary underline">대시보드 편집</Link>}
      </div>
      {modules.length === 0 ? <Card><CardHeader>
        <CardTitle>아직 추가된 기능이 없습니다</CardTitle>
        <CardDescription>{isAdmin ? '관리자 페이지에서 공동체가 사용할 기능을 선택하세요.' : '공동체 관리자가 기능을 추가하면 이곳에서 사용할 수 있습니다.'}</CardDescription>
        {isAdmin && <Link href="/app/admin" className="text-primary underline">공동체 기능 설정하기</Link>}
      </CardHeader></Card> : visible.length === 0 ? <Card><CardHeader>
        <CardTitle>표시할 대시보드 카드가 없습니다</CardTitle>
        <CardDescription>메뉴에서 공동체가 사용 중인 기능에 접근할 수 있습니다.</CardDescription>
      </CardHeader></Card> : null}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {visible.map((id, index) => <ChristmasCard key={id} snowman={index === 0}>{cards[id]}</ChristmasCard>)}
      </div>
    </div>
  )
}
