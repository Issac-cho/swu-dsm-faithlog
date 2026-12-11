import Link from 'next/link'
import { formatInTimeZone } from 'date-fns-tz'
import type { createClient } from '@/utils/supabase/server'
import type { MaintenancePeriod } from '@/lib/maintenance-periods'
import { maintenanceConfig } from '@/lib/maintenance'
import { CancelMaintenancePeriod, RegisterMaintenancePeriod } from './MaintenancePeriodControls'

const time = (value: string) => formatInTimeZone(value, 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss')

export default async function MaintenancePeriodPanel({ db, days, page, query }: {
  db: Awaited<ReturnType<typeof createClient>>; days: number; page: number; query: Record<string, string | undefined>
}) {
  let status: { rows: MaintenancePeriod[]; ongoing: boolean } | null = null
  try {
    const { data, error } = await db.rpc('list_maintenance_periods', { p_days: days, p_page: page })
    if (!error && data) status = data
  } catch { /* Show the load failure without hiding diagnostic panels. */ }
  const writable = maintenanceConfig().mode === 'off'
  const link = (next: number) => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, value)
    params.set('days', String(days)); params.set('maintenancePage', String(next))
    return '?' + params + '#maintenance-periods'
  }
  return <section id="maintenance-periods" aria-labelledby="maintenance-period-title" className="space-y-4 rounded-xl border p-4">
    <h2 id="maintenance-period-title" className="text-lg font-semibold">점검 제외 구간</h2>
    <p className="text-sm text-muted-foreground">한국 시간 · 시작 포함, 종료 제외 · 해당 시간의 모든 사용자 활동을 사용 통계에서 제외합니다. 원본과 별도 오류 진단 기록은 보존합니다.</p>
    {!status ? <p role="alert" className="text-sm text-destructive">점검 구간을 불러오지 못했습니다. 점검 분석 SQL 적용 여부와 연결 상태를 확인해주세요.</p> : <>
      <p role="status" className="text-sm">{status.ongoing ? '자동 점검 진행 중 · 시작 이후 활동 제외' : '진행 중인 자동 점검 없음'}</p>
      {writable ? <RegisterMaintenancePeriod /> : <p className="text-sm">점검 구간 등록·취소는 정상 운영 중에만 가능합니다.</p>}
      <p className="text-sm">최근 {days}일과 겹치는 구간 · {page}페이지</p>
      <ul className="space-y-4">{status.rows.slice(0, 20).map(row => <li key={row.id} className="space-y-2 border-t pt-3">
        <p className="text-sm font-medium">{time(row.started_at)} ~ {row.ended_at ? time(row.ended_at) : '종료 미정'} · {row.source === 'automatic' ? '자동' : '수동'} · {row.cancelled_at ? '제외 취소' : row.ended_at ? '제외 적용' : '진행 중'}</p>
        <p className="break-words text-sm">{row.reason}</p>
        {row.cancelled_at ? <p className="break-words text-sm text-muted-foreground">취소: {time(row.cancelled_at)} · {row.cancellation_reason}</p>
          : row.ended_at && writable && <CancelMaintenancePeriod id={row.id} />}
      </li>)}</ul>
      {!status.rows.length && <p className="text-sm text-muted-foreground">해당 기간의 점검 구간이 없습니다.</p>}
      <nav aria-label="점검 구간 페이지" className="flex gap-4 text-sm">
        {page > 1 && <Link href={link(page - 1)}>이전</Link>}
        {status.rows.length > 20 && page < 10000 && <Link href={link(page + 1)}>다음</Link>}
      </nav>
    </>}
    <p className="text-xs text-muted-foreground">자동 기록은 DB 점검 모드 전환 시각 기준입니다. 분석은 행동 시각이 아닌 DB 저장 시각을 사용하므로 전송 지연으로 경계 부근에 오차가 있을 수 있습니다.</p>
  </section>
}
