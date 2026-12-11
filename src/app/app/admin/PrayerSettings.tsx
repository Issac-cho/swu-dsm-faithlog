'use client'

import { useUnsavedChanges } from './useUnsavedChanges'

import { callAction } from '@/lib/client-action'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { type PrayerCampaign } from '@/lib/prayer'
import { savePrayerCampaign } from '../prayer/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import Link from 'next/link'

export default function PrayerSettings({ communityId, campaigns, notificationHref = "?group=messages&task=notifications" }: { communityId: string; campaigns: PrayerCampaign[]; notificationHref?: string }) {
  const [id, setId] = useState(campaigns[0]?.id || '')
  const current = campaigns.find(c => c.id === id)
  const [start, setStart] = useState(current?.start_date || '')
  const [end, setEnd] = useState(current?.end_date || '')
  const [hours, setHours] = useState(current ? String(current.target_minutes / 60) : '')
  const [message, setMessage] = useState('')
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  const markSaved = useUnsavedChanges(JSON.stringify([id, start, end, hours]))
  return <Card><CardHeader><CardTitle>일천번제 설정</CardTitle></CardHeader><CardContent>
    <form className="space-y-4" onSubmit={e => {
      e.preventDefault()
      startTransition(async () => {
        setMessage('')
        try {
          const result = await callAction('savePrayerCampaign', () => savePrayerCampaign(communityId, id || null, start, end, hours))
          if (result.error) { setMessage(result.error); return }
          markSaved()
          setMessage('일천번제 설정을 저장했습니다.')
          router.refresh()
        } catch { setMessage('저장하지 못했습니다. 연결을 확인해주세요.') }
      })
    }}>
      <fieldset disabled={pending} className="space-y-3">
        <label className="block text-sm">설정 대상<select className="mt-1 block w-full rounded-md border p-2" value={id} onChange={e => {
          const c = campaigns.find(c => c.id === e.target.value)
          setId(e.target.value); setStart(c?.start_date || ''); setEnd(c?.end_date || ''); setHours(c ? String(c.target_minutes / 60) : ''); setMessage('')
        }}><option value="">새 차수 만들기</option>{campaigns.map(c => <option key={c.id} value={c.id}>{c.start_date} ~ {c.end_date}</option>)}</select></label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm">시작일<Input required type="date" value={start} onChange={e => setStart(e.target.value)} /></label>
          <label className="text-sm">종료일<Input required type="date" value={end} min={start} onChange={e => setEnd(e.target.value)} /></label>
          <label className="text-sm">공동체 목표 (시간)<Input required type="number" min="1" step="1" value={hours} onChange={e => setHours(e.target.value)} /></label>
        </div>
        <Button type="submit">{pending ? '저장 중…' : '일천번제 설정 저장'}</Button>
      </fieldset>
      <p className="text-xs text-muted-foreground">차수의 기간은 겹칠 수 없습니다. 기록이 있는 날짜를 기간에서 제외할 수 없습니다.</p>
      <p className="text-sm">기도 예약 알림은 공동체 기능에서 알림을 켠 뒤 <Link href={notificationHref} className="underline">알림 관리</Link>에서 설정하세요.</p>
      <p role="status" className="text-sm">{message}</p>
    </form>
  </CardContent></Card>
}
