import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { validUuid, koreanDateTime } from '@/lib/notification-items'
import { rankCellTotals, type CellTotal } from '@/lib/engagement-alarms'
import { checkServerRead } from '@/lib/server-errors'

export default async function CellRankingPage({ searchParams }: { searchParams: Promise<{ community?: string; event?: string }> }) {
  const params = await searchParams
  if (!validUuid(params.community)) redirect('/app/notifications/unavailable')
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) redirect('/login')
  const { data: totals, error } = await db.rpc('get_cell_talent_totals', { p_community_id: params.community })
  if (error?.code === 'P0001') redirect('/app/notifications/unavailable')
  checkServerRead('cellRanking.totals', error)
  const { data: event, error: eventError } = params.event && validUuid(params.event) ? await db.from('engagement_events').select('title,body,occurred_at').eq('id', params.event).eq('community_id', params.community).maybeSingle() : { data: null, error: null }
  checkServerRead('cellRanking.event', eventError)
  return <div className="mx-auto max-w-2xl p-4 md:p-6 space-y-4"><h1 className="text-2xl font-bold">공동체 셀 랭킹</h1>
    {event && <div className="rounded-xl border bg-muted/20 p-4 space-y-1"><p className="font-semibold">{event.title}</p><p className="text-sm">{event.body}</p><p className="text-xs text-muted-foreground">{koreanDateTime(event.occurred_at)} (한국 시간)의 소식입니다. 아래 순위는 현재 집계입니다.</p></div>}
    <ol className="space-y-2">{rankCellTotals((totals || []) as CellTotal[]).map(cell => <li key={cell.cell_id} className="flex justify-between rounded-xl border p-4"><span>{cell.rank}위 · {cell.cell_name}</span><strong>{cell.total_talent} T</strong></li>)}</ol>
    {totals?.length === 0 && <p>아직 셀이 없습니다.</p>}
  </div>
}
