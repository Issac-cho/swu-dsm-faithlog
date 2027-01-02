import Link from 'next/link'
import { notFound } from 'next/navigation'
import AdminModuleAnnouncement from '@/components/AdminModuleAnnouncement'

export default async function AdminModulesPreview({ searchParams }: { searchParams: Promise<{ role?: string }> }) {
  if (process.env.NODE_ENV !== 'development') notFound()
  const { role: requested } = await searchParams
  const role = requested === 'member' || requested === 'sub_admin' ? requested : 'admin'
  return <main className="min-h-dvh bg-background p-6">
    <h1 className="text-lg font-semibold">관리자 새 기능 안내 · 로컬 미리보기</h1>
    <p className="mt-2 text-sm text-muted-foreground">합성 계정으로 표시합니다. 실제 데이터와 연결되지 않습니다.</p>
    <nav className="mt-4 flex gap-4 text-sm underline">
      <Link href="?role=admin">관리자</Link><Link href="?role=sub_admin">부관리자</Link><Link href="?role=member">일반회원</Link>
    </nav>
    <AdminModuleAnnouncement key={role} userId="preview-account" communityId="preview-community" role={role} preview />
  </main>
}
