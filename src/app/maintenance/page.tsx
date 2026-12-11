import Link from 'next/link'
import { maintenanceConfig } from '@/lib/maintenance'
import MaintenanceControls from '@/components/MaintenanceControls'

export const dynamic = 'force-dynamic'
const date = (value: string) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))

export default function MaintenancePage() {
  const config = maintenanceConfig()
  return <main className="flex min-h-dvh items-center justify-center bg-background p-6">
    <section className="w-full max-w-md space-y-6 rounded-2xl border bg-card p-6 shadow-sm sm:p-8">
      <p className="text-sm font-semibold text-primary">슈데페 서비스 점검</p>
      <h1 className="text-2xl font-bold">잠시 쉬어가고 있어요</h1>
      <p className="break-words leading-relaxed text-muted-foreground">{config.message}</p>
      {(config.start || config.end) && <div className="space-y-2 rounded-lg bg-muted p-4 text-sm">
        {config.start && <p>시작: {date(config.start)}</p>}
        {config.end && <p>종료 예정: {date(config.end)}</p>}
        <p className="text-muted-foreground">한국 시간 기준 · 점검 상황에 따라 변경될 수 있어요.</p>
      </div>}
      <MaintenanceControls />
      {config.mode === 'verify' ? <Link href="/maintenance/login" className="block text-center text-sm underline">시스템 운영자 로그인</Link>
        : <p className="text-center text-sm text-muted-foreground">지금은 운영자 검증 전 단계입니다.</p>}
    </section>
  </main>
}
