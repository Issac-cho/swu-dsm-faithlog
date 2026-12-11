'use client'

import { callAction } from '@/lib/client-action'

import { useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import { saveNotificationPreference } from '../notifications/actions'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'

export default function NotificationPreferences({ community, active, initial }: { community: string | null; active: boolean; initial: boolean }) {
  const [enabled, setEnabled] = useState(initial)
  const [registered, setRegistered] = useState(false)
  const [configured, setConfigured] = useState(false)
  const [supported, setSupported] = useState(false)
  const [install, setInstall] = useState(false)
  const [permission, setPermission] = useState<string>('확인 중')
  const [message, setMessage] = useState('')
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    let cancelled = false
    fetch('/api/notifications/device').then(r => r.json()).then(data => {
      if (cancelled) return
      if (data.error) { setMessage(data.error); return }
      setRegistered(data.registered); setConfigured(data.configured)
    }).catch(() => { if (!cancelled) setMessage('기기 상태를 확인하지 못했습니다. 새로고침해주세요.') }).finally(() => {
      if (cancelled) return
      const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
      const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone
      setInstall(ios && !standalone)
      setSupported('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)
      setPermission('Notification' in window ? Notification.permission : 'unsupported')
    })
    return () => { cancelled = true }
  }, [])

  async function api(action: string, subscription?: PushSubscription) {
    const response = await fetch('/api/notifications/device', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, subscription }) })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || '요청을 처리하지 못했습니다.')
  }

  function work(task: () => Promise<void>) {
    startTransition(async () => {
      setMessage('')
      try { await task() } catch (e) { setMessage(e instanceof Error ? e.message : '연결 상태를 확인해주세요.') }
    })
  }

  return <Card><CardHeader><CardTitle>알림 설정</CardTitle></CardHeader><CardContent className="space-y-4">
    <p className="text-sm">앱 화면을 닫아도 푸시를 받을 수 있습니다. 소리와 도착 시각은 휴대폰 설정·네트워크에 따라 달라집니다.</p>
    {install && <p>아이폰·아이패드는 iOS/iPadOS 16.4 이상에서 홈 화면에 추가하고, 홈 화면 아이콘으로 실행한 뒤 알림을 허용해주세요. <Link href="/install" className="underline">설치 방법</Link></p>}
    {!supported && !install && <p>이 환경은 웹 푸시를 지원하지 않습니다. Android Chrome 또는 지원되는 iOS 홈 화면 앱을 이용해주세요.</p>}
    {!configured && <p className="text-sm">알림 서버 준비 상태를 확인해주세요. 준비 전에는 기기를 등록할 수 없습니다.</p>}
    <p className="text-sm">현재 기기: {registered ? '등록됨' : '미등록'} · 시스템 권한: {({ granted: '허용', denied: '차단', default: '미설정', unsupported: '미지원' } as Record<string, string>)[permission] || permission}</p>
    {permission === 'denied' && <p className="text-sm">브라우저 또는 휴대폰 설정에서 이 앱의 알림을 허용한 뒤 다시 열어주세요.</p>}
    <div className="flex flex-wrap gap-2">
      <Button disabled={pending || !supported || install || !configured || permission === 'denied'} onClick={() => {
        // Invoke from the tap, before awaiting registration or network requests (required on iOS).
        const asked = Notification.requestPermission()
        work(async () => {
          const status = await asked; setPermission(status)
          if (status !== 'granted') throw new Error('알림을 허용해야 기기를 등록할 수 있습니다.')
          await navigator.serviceWorker.register('/sw.js')
          const registration = await navigator.serviceWorker.ready
          const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!
          const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - key.length % 4) % 4)), c => c.charCodeAt(0))
          const previous = await registration.pushManager.getSubscription()
          if (previous) await previous.unsubscribe()
          const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes })
          await api('register', subscription)
          setRegistered(true); setMessage('현재 기기를 등록했습니다. 받을 알림 종류의 수신도 켜주세요.')
        })
      }}>{registered ? '현재 기기 다시 등록' : '현재 기기 알림 허용·등록'}</Button>
      <Button variant="outline" disabled={pending || !registered} onClick={() => work(async () => {
        await api('test'); setMessage('푸시 서비스에 접수했습니다. 실제로 알림을 받았는지 확인해주세요. 재시도는 1분 후 가능합니다.')
      })}>테스트 알림</Button>
      <Button variant="outline" disabled={pending || !registered} onClick={() => work(async () => {
        await api('remove'); setRegistered(false)
        const registration = await navigator.serviceWorker.getRegistration()
        const subscription = await registration?.pushManager.getSubscription()
        await subscription?.unsubscribe()
        setMessage('현재 기기 수신을 해제했습니다. 다른 등록 기기는 유지됩니다.')
      })}>현재 기기 해제</Button>
    </div>
    {community && <div className="space-y-2 border-t pt-4">
      {!active && <p className="text-sm">공동체에서 알림 사용을 중지했습니다. 기존 설정은 보관되며 수신 해제는 가능합니다.</p>}
      <label className="flex items-center gap-2"><input type="checkbox" checked={enabled} disabled={pending || (!active && !enabled)} onChange={e => {
        const next = e.target.checked
        work(async () => {
          const result = await callAction('saveNotificationPreference', () => saveNotificationPreference(community, next))
          if (result.error) throw new Error(result.error)
          setEnabled(next); setMessage(next ? '기도 알림 수신을 켰습니다. 등록된 기기로 받습니다.' : '모든 기기에서 이 공동체의 기도 알림 수신을 껐습니다.')
        })
      }} />공동체 기도 알림 받기 (계정의 모든 등록 기기)</label>
      <p className="text-xs text-muted-foreground">오늘 기도 완료를 저장하면 남은 기도 알림만 생략됩니다. 공지·개인·운영자 수신은 아래에서 따로 설정합니다.</p>
    </div>}
    <p role="status" className="text-sm whitespace-pre-wrap">{message}</p>
  </CardContent></Card>
}
