import Link from 'next/link'
import { formatInTimeZone } from 'date-fns-tz'
import type { createClient } from '@/utils/supabase/server'
import { ERROR_CATEGORIES, ERROR_SOURCES, categoryLabels, sourceLabels, clientFailureLabels, validReference, type ErrorRecord } from '@/lib/error-record'

export type ErrorLogFilters = { q?: string; category?: string; source?: string; severity?: string; errorPage?: string }
type Row = { job_recovered_at?: string | null; reference: string; occurred_at: string; record: ErrorRecord; sources: ErrorRecord['source'][] }

export default async function ErrorLogPanel({ db, days, filters }: {
  db: Awaited<ReturnType<typeof createClient>>; days: number; filters: ErrorLogFilters
}) {
  const reference = typeof filters.q === 'string' ? filters.q.trim() : ''
  const category = ERROR_CATEGORIES.find(value => value === filters.category)
  const source = ERROR_SOURCES.find(value => value === filters.source)
  const severity = ['error', 'warning'].includes(filters.severity || '') ? filters.severity : 'all'
  const page = Math.min(10000, Math.max(1, Number.parseInt(filters.errorPage || '1') || 1))
  const invalidReference = !!reference && !validReference(reference) && !/^\d{1,20}$/.test(reference)
  let rows: Row[] = []
  let failed = false
  if (!invalidReference) {
    let query = db.from('app_errors').select('reference,occurred_at,record,sources,job_recovered_at')
      .gte('occurred_at', new Date(new Date().getTime() - Math.min(days, 30) * 86400000).toISOString())
      .order('occurred_at', { ascending: false }).order('reference', { ascending: false })
      .range((page - 1) * 20, page * 20)
    if (reference) query = query.or(`reference.eq.${reference},record->>digest.eq.${reference}`)
    if (category) query = query.eq('record->>category', category)
    if (source) query = query.contains('sources', [source])
    if (severity !== 'all') query = query.eq('record->>severity', severity)
    try {
      const result = await query
      failed = !!result.error
      rows = (result.data || []) as Row[]
    } catch { failed = true }
  }
  const pageLink = (next: number) => {
    const params = new URLSearchParams({ days: String(days), errorPage: String(next), severity: severity || 'error' })
    if (reference) params.set('q', reference)
    if (category) params.set('category', category)
    if (source) params.set('source', source)
    return `?${params}#error-records`
  }
  return <section id="error-records" className="space-y-4 border-t pt-6">
    <h2 className="text-lg font-semibold">오류 기록</h2>
    {typeof process !== 'undefined' && !process.env.SUPABASE_SERVICE_ROLE_KEY && <p role="alert" className="text-sm text-destructive">서버 오류 저장 키가 설정되지 않았습니다. 배포 환경의 SUPABASE_SERVICE_ROLE_KEY를 확인해주세요.</p>}
    {typeof process !== 'undefined' && !process.env.CRON_SECRET && <p role="alert" className="text-sm text-destructive">자동 정리 인증이 설정되지 않았습니다. 배포 환경의 CRON_SECRET을 확인해주세요.</p>}
    <p className="text-sm text-muted-foreground">최근 {Math.min(days, 30)}일 · 한국 시간 · 문의 번호별 기록입니다. 입력 조건·로그인·접근 제한 등 정상적인 거절은 경고로 구분합니다.</p>
    <form method="get" action="#error-records" className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="days" value={days} />
      <label className="grid gap-1 text-sm">문의 번호 또는 기존 오류 번호
        <input name="q" defaultValue={reference} maxLength={96} placeholder="FL-… 또는 숫자 오류 번호" className="w-64 rounded-md border bg-background p-2" />
      </label>
      <label className="grid gap-1 text-sm">심각도<select name="severity" defaultValue={severity} className="rounded-md border bg-background p-2">
        <option value="error">장애</option><option value="warning">경고</option><option value="all">전체</option>
      </select></label>
      <label className="grid gap-1 text-sm">분류<select name="category" defaultValue={category || ''} className="rounded-md border bg-background p-2">
        <option value="">전체</option>{ERROR_CATEGORIES.map(value => <option key={value} value={value}>{categoryLabels[value]}</option>)}
      </select></label>
      <label className="grid gap-1 text-sm">발생 계층<select name="source" defaultValue={source || ''} className="rounded-md border bg-background p-2">
        <option value="">전체</option>{ERROR_SOURCES.map(value => <option key={value} value={value}>{sourceLabels[value]}</option>)}
      </select></label>
      <button type="submit" className="rounded-md border px-4 py-2 text-sm">조회</button>
    </form>
    {invalidReference ? <p role="alert" className="text-sm text-destructive">화면에 표시된 문의 번호 전체 또는 숫자 오류 번호를 입력해주세요.</p>
      : failed ? <p role="alert" className="text-sm text-destructive">오류 기록을 불러오지 못했습니다. 오류 수집 SQL 적용 여부와 DB 연결을 확인해주세요.</p>
        : rows.length === 0 ? <p className="text-sm text-muted-foreground">조건에 맞는 수집 기록이 없습니다. 수집 시작 전 오류나 통신·DB 장애로 전달되지 않은 오류는 포함되지 않습니다.</p>
          : <ul className="space-y-3">{rows.slice(0, 20).map(row => <li key={row.reference} className="rounded-lg border p-4">
            <details>
              <summary className="cursor-pointer space-y-1 text-sm">
                <span className="block">{formatInTimeZone(row.occurred_at, 'Asia/Seoul', 'yyyy/MM/dd HH:mm:ss')} · {row.record.severity === 'warning' ? '경고' : '장애'} · {categoryLabels[row.record.category]} · {row.sources.map(value => sourceLabels[value]).join(', ')}</span>
                <span className="block font-medium break-all">{row.record.operation}</span>
                <span className="block break-all text-xs text-muted-foreground">문의 번호: {row.reference}</span>
              </summary>
              <dl className="mt-4 grid gap-2 text-sm">
                <div><dt className="font-medium">안내</dt><dd>{row.record.publicMessage || '정보를 처리하는 중 오류가 발생했습니다.'}</dd></div>
                {row.record.route && <div><dt className="font-medium">화면·경로</dt><dd className="break-all">{row.record.route}</dd></div>}
                {row.record.digest && <div><dt className="font-medium">기존 오류 번호</dt><dd>{row.record.digest}</dd></div>}
                {row.record.code && <div><dt className="font-medium">원인 코드</dt><dd>{row.record.code}</dd></div>}
                {row.record.status && <div><dt className="font-medium">응답 상태</dt><dd>{row.record.status}</dd></div>}
                {row.record.action && <div><dt className="font-medium">브라우저 요청 작업</dt><dd>{row.record.action}</dd></div>}
                {row.record.failureType && <div><dt className="font-medium">브라우저 실패 유형</dt><dd>{clientFailureLabels[row.record.failureType]} ({row.record.failureType})</dd></div>}
                {(row.record.source === 'job' || row.job_recovered_at) && <div><dt className="font-medium">예약 작업 후속 실행</dt><dd>{row.job_recovered_at ? `${formatInTimeZone(row.job_recovered_at, 'Asia/Seoul', 'yyyy/MM/dd HH:mm:ss')} 이후 준비 단계 성공 확인` : '후속 성공 확인 기록이 없습니다.'}</dd><p className="text-xs text-muted-foreground">같은 대기열 준비 단계의 성공 여부이며, 알림의 실제 수신을 뜻하지 않습니다.</p></div>}
                <div><dt className="font-medium">정제한 진단 정보</dt><dd><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-3 text-xs">{JSON.stringify({ message: row.record.message, details: row.record.details, hint: row.record.hint, cause: row.record.cause, connectionCodes: row.record.connectionCodes, stack: row.record.stack }, null, 2)}</pre></dd></div>
                {row.sources.includes('browser') && <div className="text-xs text-muted-foreground">브라우저 보고는 클라이언트 관측값입니다. 작업의 실제 저장 여부를 보장하지 않습니다.</div>}
              </dl>
            </details>
          </li>)}</ul>}
    {!failed && !invalidReference && <nav aria-label="오류 기록 페이지" className="flex gap-4 text-sm">
      {page > 1 && <Link href={pageLink(page - 1)} className="underline">이전</Link>}
      <span>{page}페이지</span>{rows.length > 20 && <Link href={pageLink(page + 1)} className="underline">다음</Link>}
    </nav>}
    <p className="text-xs text-muted-foreground">30일이 지난 기록은 매일 자동 정리합니다. 상세 입력·기도/메모 내용·토큰은 수집하지 않습니다. DB 자체 장애나 브라우저 종료로 기록이 누락될 수 있습니다.</p>
  </section>
}
