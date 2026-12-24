'use client'

import { useState, useSyncExternalStore } from 'react'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { ArrowRight, BookOpen, Check } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { brandNoticeSnapshot, serverBrandNoticeSnapshot, subscribeBrandNotice, dismissBrandNotice } from '@/lib/brand-notice'

export default function BrandChangeNotice({ preview = false }: { preview?: boolean }) {
  const pathname = usePathname()
  const unread = useSyncExternalStore(subscribeBrandNotice, brandNoticeSnapshot, serverBrandNoticeSnapshot)
  const [previewOpen, setPreviewOpen] = useState(true)
  const eligible = pathname === '/' || pathname === '/login' || pathname === '/signup' || pathname.startsWith('/app/')
  const dismiss = () => preview ? setPreviewOpen(false) : dismissBrandNotice()

  return <Dialog open={preview ? previewOpen : eligible && unread} onOpenChange={open => { if (!open) dismiss() }}>
    <DialogContent showCloseButton={false} className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-md">
      <div className="space-y-5 p-5 sm:p-6">
        <div className="flex items-center gap-2 text-sm font-medium text-primary"><BookOpen className="size-4" aria-hidden="true" /> 새로운 이름으로 만나요</div>
        <div className="space-y-3">
          <DialogTitle className="text-2xl font-bold leading-snug">슈데페가<br /><span className="text-primary">FaithLog</span>로 바뀌었어요</DialogTitle>
          <DialogDescription className="leading-relaxed">우리의 믿음과 일상을 기록하는 곳.<br />이제 FaithLog라는 이름으로 함께해요.</DialogDescription>
        </div>
        <div className="flex gap-3 rounded-xl bg-muted p-4 text-sm leading-relaxed">
          <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
          <p><strong>기존 앱도 계속 이용할 수 있어요.</strong><br />계정·공동체·기록과 주소는 그대로예요.</p>
        </div>
        <div className="space-y-2 text-sm leading-relaxed">
          <h3 className="font-semibold">홈 화면에 예전 이름이 보이나요?</h3>
          <p className="text-muted-foreground">앱을 완전히 닫고 다시 열어보세요. 홈 화면에 예전 이름이 남아 있다면, 기존 앱을 제거한 뒤 같은 주소에서 재설치해 FaithLog 이름을 적용해주세요.</p>
          <p className="text-muted-foreground">재설치 전 입력을 저장하고 로그인 정보를 확인해주세요. 설치 후 로그인·기기 알림 설정을 다시 확인해주세요.</p>
        </div>
        <div className="flex flex-col gap-2 pt-1">
          <Button className="min-h-11 w-full" onClick={dismiss}>확인했어요</Button>
          <Link href="/reinstall" onClick={dismiss} className={buttonVariants({ variant: 'ghost', className: 'min-h-11 w-full gap-2' })}>재설치 안내 보기 <ArrowRight className="size-4" aria-hidden="true" /></Link>
        </div>
        <p className="text-center text-xs text-muted-foreground">이 안내는 확인한 브라우저·앱에서 다시 표시하지 않아요.</p>
      </div>
    </DialogContent>
  </Dialog>
}
