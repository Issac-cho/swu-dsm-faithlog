import Link from 'next/link'
import { redirect } from 'next/navigation'
import { maintenanceConfig } from '@/lib/maintenance'
import MaintenanceLogin from '@/components/MaintenanceLogin'

export const dynamic = 'force-dynamic'
export default function MaintenanceLoginPage() {
  if (maintenanceConfig().mode !== 'verify') redirect('/maintenance')
  return <main className="flex min-h-dvh items-center justify-center p-6"><section className="w-full max-w-md space-y-6 rounded-2xl border p-6">
    <h1 className="text-xl font-bold">시스템 운영자 검증</h1>
    <p className="text-sm text-muted-foreground">현재 시스템 운영자 계정만 진입할 수 있습니다. 공동체 관리자·부관리자는 점검 종료 후 이용해주세요.</p>
    <MaintenanceLogin />
    <Link href="/maintenance" className="block text-center text-sm underline">점검 안내로 돌아가기</Link>
  </section></main>
}
