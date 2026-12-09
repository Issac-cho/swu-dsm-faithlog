import type { createClient } from '@/utils/supabase/server'
import { errorAlertsEnabled } from '@/lib/error-alerts-server'
import { pushConfigured } from '@/lib/notifications-server'
import ErrorAlertControls from './ErrorAlertControls'

type Status = {
  enabled: boolean; devices: number; limited: number; states: Record<string, number>;
  worker: { last_started_at: string | null; last_finished_at: string | null; failed: boolean }
}
const time = (value: string | null) => value ? new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '실행 기록 없음'

export default async function ErrorAlertPanel({ db }: { db: Awaited<ReturnType<typeof createClient>> }) {
  let status: Status | null = null
  try {
    const { data, error } = await db.rpc('error_alert_status')
    if (!error && data) status = data as Status
  } catch { /* A missing monitoring migration must not hide the original error list. */ }
  const ready = errorAlertsEnabled() && pushConfigured()
  return <section aria-labelledby="error-alert-title" className="space-y-3 rounded-xl border p-4">
    <h2 id="error-alert-title" className="text-lg font-semibold">운영자 오류 알림</h2>
    <p className="text-sm text-muted-foreground">시스템 운영자 전용입니다. 장애성 오류만 알리고 같은 오류는 묶습니다. 공동체 공지·문의 알림의 수신 설정과 별개입니다.</p>
    {!ready && <p role="alert" className="text-sm text-destructive">서버의 오류 알림 발송이 중지되었거나 설정이 필요합니다. 활성화 전에는 자동 발송되지 않습니다.</p>}
    {!status ? <p role="alert" className="text-sm text-destructive">오류 알림 상태를 불러오지 못했습니다. 오류 알림 SQL 적용 여부와 연결 상태를 확인해주세요.</p> : <>
      <ErrorAlertControls enabled={status.enabled} available={true} />
      <div className="space-y-1 text-sm text-muted-foreground">
        <p>본인 활성 기기 {status.devices}개 · 최근 24시간 기기별 발송 상태</p>
        <p>푸시 서비스 접수 {status.states.accepted || 0} · 대기 {status.states.pending || 0} · 처리 중 {status.states.sending || 0}</p>
        <p>실패 {status.states.failed || 0} · 구독 만료 {status.states.gone || 0} · 유효시간 만료 {status.states.expired || 0} · 접수 여부 불명 {status.states.unknown || 0} · 생략 {status.states.skipped || 0}</p>
        <p>계정 발송 한도로 제한한 회차 {status.limited}회</p>
        <p>마지막 작업 시작: {time(status.worker.last_started_at)} · 마지막 완료: {time(status.worker.last_finished_at)} (한국 시간)</p>
        {status.worker.failed && <p role="alert">최근 작업에서 처리 실패가 있었습니다. 서버 설정·로그와 다음 실행 결과를 확인해주세요.</p>}
      </div>
    </>}
    <p className="text-xs text-muted-foreground">서비스 접수는 실제 도착·열람을 뜻하지 않습니다. DB·푸시·작업 실행이 멈추면 알림도 누락될 수 있습니다. 기록 조회는 아래에서 계속 사용할 수 있습니다.</p>
  </section>
}
