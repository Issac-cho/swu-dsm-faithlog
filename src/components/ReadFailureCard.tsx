'use client'

import { useRouter } from 'next/navigation'
import { useTransition } from 'react'

export default function ReadFailureCard({ title, reference }: { title: string; reference: string }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  return <section role="alert" className="space-y-3 rounded-xl border p-6">
    <h2 className="font-semibold">{title}</h2>
    <p className="text-sm">정보를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.</p>
    <button type="button" disabled={pending} onClick={() => startTransition(() => router.refresh())} className="rounded-md border px-4 py-2 text-sm disabled:opacity-50">{pending ? '불러오는 중…' : '다시 불러오기'}</button>
    <p className="break-all text-xs text-muted-foreground">문의 번호: {reference}</p>
  </section>
}
