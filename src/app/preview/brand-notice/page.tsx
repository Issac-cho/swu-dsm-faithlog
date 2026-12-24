import { notFound } from 'next/navigation'
import BrandChangeNotice from '@/components/BrandChangeNotice'

export default function BrandNoticePreview() {
  if (process.env.NODE_ENV !== 'development') notFound()
  return <main className="flex min-h-dvh items-center justify-center bg-background p-6">
    <p className="text-sm text-muted-foreground">FaithLog 이름 변경 안내 · 로컬 미리보기</p>
    <BrandChangeNotice preview />
  </main>
}
