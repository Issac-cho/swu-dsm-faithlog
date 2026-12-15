'use client'

import { useEffect, useRef } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import Link from 'next/link'
import { closureFrozen, closureTime, closureFingerprint, type ClosureStatus } from '@/lib/community-closure'

export default function CommunityClosureBoundary({ status, blocked, community, children }: { status: ClosureStatus | null; blocked: boolean; community: string | null; children: React.ReactNode }) {
  const path = usePathname()
  const router = useRouter()
  const root = useRef<HTMLDivElement>(null)
  const exempt = path.startsWith('/app/operator') || path.startsWith('/app/community') || path.startsWith('/app/contact') || path.startsWith('/app/notifications') || path === '/app/settings'
  const frozen = closureFrozen(status)
  const fingerprint = closureFingerprint(status, blocked, community)
  useEffect(() => {
    if (!status && !blocked) return
    let controller: AbortController | null = null
    let disposed = false
    async function check() {
      if (controller || document.visibilityState !== 'visible') return
      controller = new AbortController()
      const timeout = setTimeout(() => controller?.abort(), 5000)
      try {
        const response = await fetch('/api/community-closure', { cache: 'no-store', signal: controller.signal })
        if (!response.ok) return
        const data = await response.json()
        if (!disposed && typeof data.fingerprint === 'string' && data.fingerprint !== fingerprint) router.refresh()
      } catch { /* Preserve the current fence on network or admission failures. */ }
      finally { clearTimeout(timeout); controller = null }
    }
    const timer = setInterval(check, 30000)
    const due = status?.state === 'scheduled' && status.dueAt && !status.expired ? setTimeout(check, Math.max(1, Date.parse(status.dueAt) - Date.now())) : null
    return () => { disposed = true; clearInterval(timer); if (due) clearTimeout(due); controller?.abort() }
  }, [status, blocked, fingerprint, router])
  useEffect(() => {
    if (!frozen || exempt || !root.current) return
    const changed = new Set<HTMLInputElement | HTMLButtonElement>()
    const readScreen = ['/app/history', '/app/cell', '/app/shepherd', '/app/directory'].some(prefix => path.startsWith(prefix))
    const selector = readScreen ? '[data-community-write]' : 'input:not([type=hidden]),textarea,select,button[role=checkbox],[data-slot=select-trigger],[data-community-write]'
    const disable = () => root.current?.querySelectorAll<HTMLInputElement | HTMLButtonElement>(selector).forEach(element => {
      if (!element.disabled && !element.closest('[data-closure-controls]')) { changed.add(element); element.disabled = true }
    })
    disable()
    const observer = new MutationObserver(disable)
    observer.observe(root.current, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] })
    return () => { observer.disconnect(); changed.forEach(element => { element.disabled = false }) }
  }, [frozen, exempt, path])
  if ((blocked || status?.expired) && !exempt) return <section className="space-y-4 p-4">
    <h1 className="text-2xl font-bold">공동체 폐쇄 절차가 진행 중입니다</h1>
    <p>이 공동체의 기록은 더 이상 열람하거나 변경할 수 없습니다.</p>
    <div className="flex flex-wrap gap-4"><Link href="/app/community/join" className="underline">다른 공동체 가입</Link><Link href="/app/community/create" className="underline">공동체 만들기</Link><Link href="/app/contact" className="underline">운영자 문의</Link><Link href="/app/settings" className="underline">내 정보</Link></div>
  </section>
  return <div ref={root}>
    {frozen && !exempt && <aside role="status" className="border-b bg-muted p-4 text-sm leading-relaxed">이 공동체는 {closureTime(status?.dueAt || null)} (한국 시간)에 폐쇄됩니다. 지금은 읽기 전용이며 새 기록·보상·설정 변경은 중단됩니다. {status?.canManage && <Link href="/app/community/closure" className="underline">폐쇄 예약 관리</Link>}</aside>}
    {children}
  </div>
}
