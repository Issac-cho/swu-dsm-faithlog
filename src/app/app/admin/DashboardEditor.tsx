'use client'

import { useUnsavedChanges } from './useUnsavedChanges'

import { callAction } from '@/lib/client-action'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { DASHBOARD_CARDS, cardAvailable, moveDashboardCard, visibleDashboardCards, type DashboardLayout } from '@/lib/dashboard-layout'
import { MODULES, type ModuleId } from '@/lib/community-modules'
import { updateDashboardLayout } from './dashboard-actions'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'

export default function DashboardEditor({ communityId, modules, initialLayout, noticeBody }: {
  communityId: string; modules: ModuleId[]; initialLayout: DashboardLayout; noticeBody: string
}) {
  const [layout, setLayout] = useState(initialLayout)
  const [message, setMessage] = useState('')
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  const markSaved = useUnsavedChanges(JSON.stringify(layout))
  const preview = visibleDashboardCards(layout, modules).filter(id => id !== 'notice' || noticeBody.trim())

  return <Card id="dashboard-editor" className="scroll-mt-20">
    <CardHeader>
      <CardTitle>대시보드 편집</CardTitle>
      <CardDescription>공동체 전체 회원에게 보여줄 카드를 선택하고 순서를 정하세요. 기능 사용 여부와 대시보드 표시는 별도로 관리됩니다.</CardDescription>
    </CardHeader>
    <CardContent className="space-y-6">
      <fieldset disabled={pending} className="space-y-3">
        <legend className="sr-only">대시보드 카드 표시와 순서</legend>
        {layout.map((entry, index) => {
          const card = DASHBOARD_CARDS.find(card => card.id === entry.id)!
          const available = cardAvailable(entry.id, modules)
          return <div key={entry.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
            <label className="flex min-w-0 flex-1 items-start gap-3">
              <input type="checkbox" className="mt-1 h-4 w-4" checked={entry.visible} onChange={event => {
                setMessage('')
                setLayout(current => current.map(item => item.id === entry.id ? { ...item, visible: event.target.checked } : item))
              }} />
              <span><span className="block font-medium">{card.title}</span>
                <span className="block text-sm text-muted-foreground">{card.description}</span>
                {entry.id === 'notice' && available && !noticeBody.trim() && <span className="block text-sm text-muted-foreground">공지 내용이 없어 현재 숨겨집니다.</span>}
                {!available && <span className="block text-sm text-muted-foreground">지금은 표시되지 않음 · 필요한 기능: {card.requires.map(id => MODULES.find(module => module.id === id)!.name).join(', ')}. 선택과 순서는 보관됩니다.</span>}
              </span>
            </label>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={pending || index === 0} aria-label={`${card.title} 위로 이동`} onClick={() => { setMessage(''); setLayout(current => moveDashboardCard(current, index, -1)) }}>위로</Button>
              <Button variant="outline" size="sm" disabled={pending || index === layout.length - 1} aria-label={`${card.title} 아래로 이동`} onClick={() => { setMessage(''); setLayout(current => moveDashboardCard(current, index, 1)) }}>아래로</Button>
            </div>
          </div>
        })}
      </fieldset>
      <details className="space-y-3">
        <summary className="min-h-11 cursor-pointer py-3 font-medium">미리보기 펼치기</summary>
      <section aria-label="대시보드 배치 미리보기" className="space-y-3 rounded-md bg-muted/40 p-4">
        <h3 className="font-semibold">배치 미리보기</h3>
        <p className="text-sm text-muted-foreground">현재 켜진 기능을 기준으로 표시합니다. 실제 기록과 수치는 회원마다 다릅니다.</p>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {preview.map(id => {
            const card = DASHBOARD_CARDS.find(card => card.id === id)!
            return <Card key={id}><CardHeader><CardTitle>{card.title}</CardTitle><CardDescription>{id === 'notice' ? noticeBody : card.description}</CardDescription></CardHeader></Card>
          })}
        </div>
        {preview.length === 0 && <p className="text-sm text-muted-foreground">표시할 카드가 없습니다. 회원은 메뉴에서 사용 중인 기능에 접근할 수 있습니다.</p>}
      </section>
      </details>
      <Button disabled={pending} onClick={() => startTransition(async () => {
        try {
          const result = await callAction('updateDashboardLayout', () => updateDashboardLayout(communityId, layout))
          if (result.error) { setMessage(result.error); return }
          markSaved()
          setMessage('대시보드 구성을 저장했습니다.')
          router.refresh()
        } catch { setMessage('저장하지 못했습니다. 연결을 확인하고 다시 시도해주세요.') }
      })}>{pending ? '저장 중…' : '대시보드 저장'}</Button>
      <p role="status" className="text-sm">{message}</p>
    </CardContent>
  </Card>
}
