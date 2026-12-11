import Link from 'next/link'
import { redirect } from 'next/navigation'
import { maintenanceConfig } from '@/lib/maintenance'
import MaintenanceLogin from '@/components/MaintenanceLogin'

export const dynamic = 'force-dynamic'
export default function MaintenanceLoginPage() {
  if (maintenanceConfig().mode !== 'verify') redirect('/maintenance')
  return <main className="flex min-h-dvh items-center justify-center p-6"><section className="w-full max-w-md space-y-6 rounded-2xl border p-6">
    <h1 className="text-xl font-bold">점검 검증 로그인</h1>
    <p className="text-sm text-muted-foreground">시스템 운영자와 사전에 지정한 테스트 계정만 진입할 수 있습니다. 테스트 계정은 기존 관리자·일반회원 권한으로 이용합니다.</p>
    <MaintenanceLogin />
    <Link href="/maintenance" className="block text-center text-sm underline">점검 안내로 돌아가기</Link>
  </section></main>
}
