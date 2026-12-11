'use client'

import { useRef, useState, useTransition } from 'react'
import { registerMaintenancePeriod, cancelMaintenancePeriod } from './maintenance-actions'

const inputClass = 'rounded-md border bg-background p-2'
const buttonClass = 'rounded-md border px-3 py-2 text-sm disabled:opacity-50'

export function RegisterMaintenancePeriod() {
  const [pending, startTransition] = useTransition()
  const [message, setMessage] = useState('')
  const request = useRef<{ key: string; id: string } | null>(null)
  return <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
    event.preventDefault()
    if (pending) return
    const form = event.currentTarget
    const data = new FormData(form)
    const start = String(data.get('start') || ''), end = String(data.get('end') || ''), reason = String(data.get('reason') || '')
    if (!window.confirm(`${start.replace('T', ' ')} 이상 ~ ${end.replace('T', ' ')} 미만 (한국 시간)\n해당 시간의 모든 사용자 활동이 분석에서 제외됩니다. 등록할까요?`)) return
    const key = JSON.stringify([start, end, reason])
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() }
    const id = request.current.id
    setMessage('')
    startTransition(async () => {
      try {
        const result = await registerMaintenancePeriod(id, start, end, reason)
        if (result.error) setMessage(result.error)
        else { form.reset(); request.current = null; setMessage('점검 구간을 등록하고 분석에 반영했습니다.') }
      } catch { setMessage('등록 결과를 확인하지 못했습니다. 입력을 유지한 채 다시 시도해주세요.') }
    })
  }}>
    <fieldset disabled={pending} className="flex flex-wrap items-end gap-3">
      <legend className="mb-2 text-sm font-medium">과거 점검 등록 · 한국 시간</legend>
      <label className="grid gap-1 text-sm">시작<input required name="start" type="datetime-local" className={inputClass} /></label>
      <label className="grid gap-1 text-sm">종료<input required name="end" type="datetime-local" className={inputClass} /></label>
      <label className="grid gap-1 text-sm">사유<input required name="reason" maxLength={300} className={inputClass} /></label>
      <button type="submit" disabled={pending} className={buttonClass}>{pending ? '등록 중…' : '구간 등록'}</button>
    </fieldset>
    <p role="status" className="w-full text-sm">{message}</p>
  </form>
}

export function CancelMaintenancePeriod({ id }: { id: string }) {
  const [pending, startTransition] = useTransition()
  const [message, setMessage] = useState('')
  return <form className="flex flex-wrap gap-2" onSubmit={event => {
    event.preventDefault()
    if (pending) return
    const reason = String(new FormData(event.currentTarget).get('reason') || '')
    if (!window.confirm('이 구간의 제외를 취소하고 활동을 분석에 다시 포함할까요? 원본과 점검 이력은 보존됩니다. 다른 활성 구간과 겹치는 활동은 계속 제외됩니다.')) return
    setMessage('')
    startTransition(async () => {
      try {
        const result = await cancelMaintenancePeriod(id, reason)
        setMessage(result.error || '제외를 취소했습니다.')
      } catch { setMessage('취소 결과를 확인하지 못했습니다. 다시 시도해주세요.') }
    })
  }}>
    <label className="grid gap-1 text-sm">취소 사유<input required name="reason" maxLength={300} disabled={pending} className={inputClass} /></label>
    <button type="submit" disabled={pending} className={buttonClass}>{pending ? '처리 중…' : '제외 취소'}</button>
    <p role="status" className="w-full text-sm">{message}</p>
  </form>
}
