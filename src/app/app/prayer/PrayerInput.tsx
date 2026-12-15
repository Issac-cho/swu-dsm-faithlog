'use client'

import { callAction } from '@/lib/client-action'

import { useRef, useState, useTransition } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { savePrayerRecord } from './actions'
import { prayerMinutes } from '@/lib/prayer'

export default function PrayerInput({ campaignId, date, initialMinutes, completed }: {
  campaignId: string; date: string; initialMinutes: number; completed: boolean
}) {
  const [hours, setHours] = useState(String(Math.floor(initialMinutes / 60)))
  const [minutes, setMinutes] = useState(String(initialMinutes % 60))
  const [checked, setChecked] = useState(completed)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [pending, startTransition] = useTransition()
  const savedRecord = useRef({ completed, minutes: initialMinutes })
  const saving = useRef(false)
  const retryCompleted = useRef(completed)
  const checkboxId = `prayer-${campaignId}-${date}`

  function save(nextChecked: boolean) {
    if (saving.current) return
    const total = nextChecked ? prayerMinutes(hours, minutes) : 0
    setSaved(false)
    if (total === null) { setError('기도 시간은 하루 최대 24시간, 분은 0~59로 입력해주세요.'); return }
    if (!error && nextChecked === savedRecord.current.completed && total === savedRecord.current.minutes) return
    retryCompleted.current = nextChecked
    setError('')
    setChecked(nextChecked)
    saving.current = true
    startTransition(async () => {
      try {
        const result = await callAction('savePrayerRecord', () => savePrayerRecord(campaignId, date, nextChecked ? hours : '0', nextChecked ? minutes : '0', nextChecked))
        if (result.error) {
          setChecked(savedRecord.current.completed)
          setError(result.error)
          return
        }
        savedRecord.current = { completed: nextChecked, minutes: total }
        if (!nextChecked) { setHours('0'); setMinutes('0') }
        setSaved(true)
      } catch {
        setChecked(savedRecord.current.completed)
        setError('저장하지 못했습니다. 입력 내용은 유지됩니다. 다시 시도해주세요.')
      } finally { saving.current = false }
    })
  }

  return <div className="rounded-md p-3 hover:bg-muted/50" aria-busy={pending}
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget) && checked) save(checked)
    }}>
    <div className="flex items-center gap-2">
      <Checkbox id={checkboxId} aria-label="기도" checked={checked} onCheckedChange={save} disabled={pending} className="h-6 w-6 shrink-0" />
      <label htmlFor={checkboxId} className={`flex min-h-11 min-w-0 flex-1 items-center text-base font-medium ${checked ? 'text-muted-foreground line-through' : ''}`}>기도</label>
    </div>
    <div className="mt-1 flex items-center gap-2 pl-8">
      <Input aria-label="기도 시간" type="number" min="0" max="24" step="1" className="w-20 bg-background/50 text-base" value={hours} disabled={pending || !checked}
        onChange={e => { setHours(e.target.value); setSaved(false); setError('') }} />
      <span className="text-sm">시간</span>
      <Input aria-label="기도 분" type="number" min="0" max="59" step="1" className="w-20 bg-background/50 text-base" value={minutes} disabled={pending || !checked}
        onChange={e => { setMinutes(e.target.value); setSaved(false); setError('') }} />
      <span className="text-sm">분</span>
    </div>
    <p role="status" className="mt-1 text-xs text-muted-foreground">{pending ? '저장 중…' : saved ? '저장됨' : ''}</p>
    {error && <div role="alert" className="text-sm text-destructive">{error}<Button data-community-write variant="outline" disabled={pending} onClick={() => save(retryCompleted.current)}>기도 다시 저장</Button></div>}
  </div>
}
