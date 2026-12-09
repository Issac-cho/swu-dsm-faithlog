'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { setErrorAlerts, testErrorAlert } from './error-alert-actions'

export default function ErrorAlertControls({ enabled, available }: { enabled: boolean; available: boolean }) {
  const [message, setMessage] = useState('')
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  function work(test: boolean) {
    startTransition(async () => {
      setMessage('')
      try {
        const result = test ? await testErrorAlert() : await setErrorAlerts(!enabled)
        setMessage(result.error || (test ? '푸시 서비스에 접수되었습니다. 실제 기기에서 받았는지 확인해주세요.' : enabled ? '오류 푸시 수신을 껐습니다.' : '지금부터 발생하는 오류의 푸시를 받습니다.'))
        if (!result.error) router.refresh()
      } catch { setMessage('요청 결과를 확인하지 못했습니다. 연결 상태를 확인한 뒤 새로고침해주세요.') }
    })
  }
  return <div className="space-y-3">
    <p className="text-sm">오류 푸시 받기: <strong>{enabled ? '켜짐' : '꺼짐'}</strong></p>
    <div className="flex flex-wrap gap-2">
      <Button disabled={pending || !available} variant={enabled ? 'outline' : 'default'} onClick={() => work(false)}>{enabled ? '오류 푸시 끄기' : '오류 푸시 받기'}</Button>
      <Button disabled={pending || !available} variant="outline" onClick={() => work(true)}>현재 기기로 테스트</Button>
      <Button disabled={pending} variant="outline" onClick={() => router.refresh()}>상태 새로고침</Button>
    </div>
    <Link href="/app/settings" className="inline-flex min-h-11 items-center text-sm underline">내 정보에서 기기 등록·알림 권한 확인</Link>
    <p role="status" className="text-sm">{message}</p>
  </div>
}
