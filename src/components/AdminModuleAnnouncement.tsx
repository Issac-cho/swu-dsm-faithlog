'use client'

import { useMemo, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { HeartHandshake, Megaphone, Sparkles } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { canSeeModuleAnnouncement, createModuleAnnouncementStore } from '@/lib/admin-module-announcement'

export default function AdminModuleAnnouncement({ userId, communityId, role, preview = false }: {
  userId: string; communityId: string; role: string; preview?: boolean
}) {
  const store = useMemo(() => createModuleAnnouncementStore(userId, communityId), [userId, communityId])
  const unread = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot)
  const [previewOpen, setPreviewOpen] = useState(true)
  if (!canSeeModuleAnnouncement(role)) return null
  const dismiss = () => preview ? setPreviewOpen(false) : store.dismiss()

  return <Dialog open={preview ? previewOpen : unread} disablePointerDismissal onOpenChange={open => { if (!open) dismiss() }}>
    <DialogContent showCloseButton={false} className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 sm:max-w-md">
      <header className="space-y-3 px-5 pb-4 pt-5 sm:px-6 sm:pt-6">
        <p className="flex items-center gap-2 text-xs font-semibold text-primary"><Sparkles className="size-4" aria-hidden="true" /> 관리자·부관리자 새 기능 안내</p>
        <DialogTitle className="whitespace-nowrap text-[clamp(0.875rem,4.2vw,1.25rem)] font-bold leading-snug">공동체 새 기능이 추가됐어요</DialogTitle>
        <DialogDescription className="text-sm leading-relaxed">기도제목을 함께 나누고, 중요한 안내를<br className="hidden sm:block" /> 대시보드에 전해보세요.</DialogDescription>
      </header>
      <div className="space-y-5 overflow-y-auto px-5 pb-5 text-sm leading-relaxed sm:px-6">
        <section className="space-y-2">
          <h3 className="flex items-center gap-2 font-semibold"><HeartHandshake className="size-4 text-primary" aria-hidden="true" /> 1. 중보기도</h3>
          <p>공동체 안에서 기도제목을 나누고, ‘함께 기도했어요’로 중보기도에 참여할 수 있어요. 관리자·부관리자는 필요한 경우 게시된 기도제목을 삭제할 수 있어요.</p>
        </section>
        <section className="space-y-2">
          <h3 className="flex items-center gap-2 font-semibold"><Megaphone className="size-4 text-primary" aria-hidden="true" /> 2. 대시보드 공지</h3>
          <p>공동체 구성원에게 전할 안내를 대시보드에 표시할 수 있어요.</p>
          <p className="rounded-lg bg-muted p-3 font-medium">관리자 페이지 → 공지·알림 → 대시보드 공지</p>
          <p className="text-muted-foreground">푸시로 보내는 공지 알림과는 별도 기능이에요.</p>
        </section>
        <section className="space-y-2 rounded-xl border bg-muted/40 p-4">
          <h3 className="font-semibold">사용하려면</h3>
          <p><strong>관리자 페이지 → 공동체 설정 → 사용 기능</strong>에서 ‘중보기도’와 ‘공동체 공지 메모’를 켜주세요. 공동체에 필요한 기능만 선택하면 돼요.</p>
        </section>
      </div>
      <footer className="space-y-2 border-t bg-popover p-4">
        <Link href="/app/admin?group=community&task=modules" onClick={dismiss} className={buttonVariants({ className: 'min-h-11 w-full' })}>사용 기능 설정하기</Link>
        <Button variant="ghost" className="min-h-11 w-full" onClick={dismiss}>확인했어요</Button>
      </footer>
    </DialogContent>
  </Dialog>
}
