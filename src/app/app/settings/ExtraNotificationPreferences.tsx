'use client'

import { callAction } from '@/lib/client-action'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { setExtraNotificationPreference } from '../notifications/item-actions'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'

export default function ExtraNotificationPreferences({ communities, initialPersonal, initialOperator }: {
  communities: { id: string; name: string; active: boolean; enabled: boolean }[]; initialPersonal: boolean; initialOperator: boolean
}) {
  const [personal, setPersonal] = useState(initialPersonal)
  const [operator, setOperator] = useState(initialOperator)
  const [communitySettings, setCommunitySettings] = useState(() => Object.fromEntries(communities.map(c => [c.id, c.enabled])))
  const [status, setStatus] = useState('')
  const [pending, startTransition] = useTransition()
  function save(kind: 'personal' | 'operator_announcement' | 'community_announcement', community: string | null, enabled: boolean) {
    startTransition(async () => {
      try {
        const result = await callAction(() => setExtraNotificationPreference(kind, community, enabled))
        if (result.error) { setStatus(result.error); return }
        if (kind === 'personal') setPersonal(enabled)
        else if (kind === 'operator_announcement') setOperator(enabled)
        else if (community) setCommunitySettings(current => ({ ...current, [community]: enabled }))
        setStatus(enabled ? '수신을 켰습니다. 이후 알림부터 등록된 모든 기기로 받습니다.' : '이 종류의 알림을 모든 등록 기기에서 받지 않습니다. 예약은 보관됩니다.')
      } catch { setStatus('수신 설정을 저장하지 못했습니다. 다시 시도해주세요.') }
    })
  }
  return <Card><CardHeader><CardTitle>공지·개인·운영자 알림 수신</CardTitle></CardHeader><CardContent className="space-y-4">
    <p className="text-sm text-muted-foreground">새 종류는 직접 켜야 받습니다. 위의 현재 기기 등록과 휴대폰 알림 허용도 필요합니다.</p>
    {communities.map(c => <div key={c.id}><label className="flex items-center gap-2"><input type="checkbox" checked={communitySettings[c.id] || false} disabled={pending || (!c.active && !communitySettings[c.id])}
      onChange={e => save('community_announcement', c.id, e.target.checked)} />{c.name} 공지 받기</label>{!c.active && <p className="mt-1 text-xs text-muted-foreground">공동체에서 알림을 중지했습니다. 기존 수신 설정은 보관됩니다.</p>}</div>)}
    <label className="flex items-center gap-2"><input type="checkbox" checked={personal} disabled={pending} onChange={e => save('personal', null, e.target.checked)} />개인 알림 받기</label>
    <label className="flex items-center gap-2"><input type="checkbox" checked={operator} disabled={pending} onChange={e => save('operator_announcement', null, e.target.checked)} />서비스 운영자 알림 받기</label>
    <p className="text-xs text-muted-foreground">개인·운영자 알림은 공동체 모듈이나 기도 완료 여부와 무관합니다. 꺼진 동안 지난 알림은 다시 보내지 않습니다.</p>
    <Link href="/app/notifications/manage?kind=personal" className="inline-block text-sm underline">내 개인 알림 만들기·관리</Link>
    <p role="status" className="text-sm">{status}</p>
  </CardContent></Card>
}
