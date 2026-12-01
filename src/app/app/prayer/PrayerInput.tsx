'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { savePrayerRecord } from './actions'

export default function PrayerInput({ campaignId, date, initialMinutes, completed }: {
  campaignId: string; date: string; initialMinutes: number; completed: boolean
}) {
  const [hours, setHours] = useState(String(Math.floor(initialMinutes / 60)))
  const [minutes, setMinutes] = useState(String(initialMinutes % 60))
  const [checked, setChecked] = useState(completed)
  const [message, setMessage] = useState('')
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  return <div className="space-y-2 rounded-md border p-3">
    <div className="flex flex-wrap items-end gap-2">
      <label className="flex min-h-11 items-center gap-2 font-medium"><input type="checkbox" checked={checked} disabled={pending} onChange={e => setChecked(e.target.checked)} />기도</label>
      <label className="text-sm">시간<Input type="number" min="0" max="24" step="1" className="w-24" value={hours} disabled={pending} onChange={e => setHours(e.target.value)} /></label>
      <label className="text-sm">분<Input type="number" min="0" max="59" step="1" className="w-24" value={minutes} disabled={pending} onChange={e => setMinutes(e.target.value)} /></label>
      <Button disabled={pending} onClick={() => startTransition(async () => {
        setMessage('')
        try {
          const result = await savePrayerRecord(campaignId, date, hours, minutes, checked)
          if (result.error) { setMessage(result.error); return }
          if (!checked) { setHours('0'); setMinutes('0') }
          setMessage('저장했습니다.')
          router.refresh()
        } catch { setMessage('저장하지 못했습니다. 입력 내용은 유지됩니다. 다시 시도해주세요.') }
      })}>{pending ? '저장 중…' : '기도 기록 저장'}</Button>
    </div>
    <p className="text-xs text-muted-foreground">하루 합계를 입력하세요. 체크와 시간은 저장 버튼을 누르면 함께 반영됩니다. 체크 해제 시 시간도 제거됩니다.</p>
    <p role="status" className="text-sm">{message}</p>
  </div>
}
