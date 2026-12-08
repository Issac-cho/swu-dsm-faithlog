import { checkServerRead } from '@/lib/server-errors'
import Link from 'next/link'
import { requireCommunityModule } from '@/lib/community-modules-server'
import { prayerTime, validDate, type PrayerCampaign } from '@/lib/prayer'
import { formatInTimeZone } from 'date-fns-tz'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export default async function PrayerPage({ searchParams }: {
  searchParams: Promise<{ campaign?: string; start?: string; end?: string }>
}) {
  const { supabase, membership } = await requireCommunityModule('prayer')
  const params = await searchParams
  const { data, error } = await supabase.from('prayer_campaigns').select('*').eq('community_id', membership.community_id).order('start_date', { ascending: false })
  checkServerRead('page.app.prayer.error', error)
  const campaigns = (data || []) as PrayerCampaign[]
  const today = formatInTimeZone(new Date(), 'Asia/Seoul', 'yyyy-MM-dd')
  const campaign = campaigns.find(c => c.id === params.campaign) || campaigns.find(c => c.start_date <= today && c.end_date >= today) || campaigns[0]
  if (!campaign) return <div className="p-6"><h1 className="text-2xl font-bold">일천번제</h1><p className="mt-4">관리자가 일천번제 기간과 목표를 설정하면 시작할 수 있습니다.</p></div>
  const start = params.start || campaign.start_date
  const end = params.end || (today < campaign.start_date ? campaign.start_date : today > campaign.end_date ? campaign.end_date : today)
  const validRange = validDate(start) && validDate(end) && start <= end && start >= campaign.start_date && end <= campaign.end_date
  const result = await supabase.rpc('prayer_summary', { p_campaign: campaign.id, p_start: validRange ? start : campaign.start_date, p_end: validRange ? end : campaign.end_date })
  checkServerRead('page.app.prayer.result.error', result?.error)
  const summary = result?.data?.[0]
  const percent = summary ? Number(summary.community_minutes) / campaign.target_minutes * 100 : 0
  return <div className="mx-auto max-w-3xl space-y-6 p-4 md:p-6">
    <h1 className="text-2xl font-bold">일천번제</h1>
    <form className="flex flex-wrap items-end gap-2">
      <label className="flex-1 text-sm">차수<select name="campaign" key={campaign.id} defaultValue={campaign.id} className="mt-1 block w-full rounded-md border p-2">{campaigns.map(c => <option value={c.id} key={c.id}>{c.start_date} ~ {c.end_date}</option>)}</select></label>
      <Button type="submit">차수 조회</Button>
    </form>
    <p>{campaign.start_date} ~ {campaign.end_date} · {today < campaign.start_date ? '시작 전' : today > campaign.end_date ? '종료' : '진행 중'}</p>
    <p>공동체 목표: {prayerTime(campaign.target_minutes)}</p>
    {summary && <div className="grid gap-4 sm:grid-cols-2">
      <Card><CardHeader><CardTitle>나의 누적 기도 시간</CardTitle></CardHeader><CardContent className="text-2xl font-bold">{prayerTime(Number(summary.personal_minutes))}</CardContent></Card>
      <Card>
        <CardHeader><CardTitle>공동체 누적 기도 시간</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <p className="text-2xl font-bold">{prayerTime(Number(summary.community_minutes))}</p>
          <div className="space-y-2">
            <div className="flex justify-between gap-2 text-sm">
              <span className="shrink-0">진행률</span>
              <span className="text-right font-bold">{percent.toFixed(1)}% ({prayerTime(Number(summary.community_minutes))} / {prayerTime(campaign.target_minutes)})</span>
            </div>
            <div role="progressbar" aria-label="공동체 목표 달성률" aria-valuemin={0} aria-valuemax={100}
              aria-valuenow={Math.min(percent, 100)} aria-valuetext={`목표 대비 ${percent.toFixed(1)}%`}
              className="h-4 w-full overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary transition-all duration-500 ease-in-out motion-reduce:transition-none"
                style={{ width: `${Math.min(percent, 100)}%` }} />
            </div>
          </div>
        </CardContent>
      </Card>
    </div>}
    <Card><CardHeader><CardTitle>기간별 공동체 기도 시간</CardTitle></CardHeader><CardContent className="space-y-4">
      <form key={`${campaign.id}-${start}-${end}`} className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="campaign" value={campaign.id} />
        <label className="text-sm">조회 시작일<Input required type="date" name="start" defaultValue={start} min={campaign.start_date} max={campaign.end_date} /></label>
        <label className="text-sm">조회 종료일<Input required type="date" name="end" defaultValue={end} min={campaign.start_date} max={campaign.end_date} /></label>
        <Button type="submit">합계 조회</Button>
      </form>
      {!validRange ? <p role="alert">일천번제 기간 안에서 시작일과 종료일을 올바르게 선택해주세요.</p> : <p className="text-xl font-bold">{prayerTime(Number(summary?.range_minutes || 0))}</p>}
    </CardContent></Card>
    {today >= campaign.start_date ? <Link href={`/app/checklist?date=${today > campaign.end_date ? campaign.end_date : today}`} className="inline-block underline">체크리스트에서 기도 시간 기록하기</Link> : <p>시작일부터 기도 시간을 기록할 수 있습니다.</p>}
  </div>
}
