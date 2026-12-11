'use client'

import { useState, useTransition } from 'react'
import { callAction } from '@/lib/client-action'
import { saveRankAlarmSettings } from '../engagement-actions'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'

export default function RankAlarmSettings({ community, name, available, initial }: { community: string; name: string; available: boolean; initial: { overtaken_enabled: boolean; leader_enabled: boolean } | null }) {
  const [overtaken, setOvertaken] = useState(initial?.overtaken_enabled || false)
  const [leader, setLeader] = useState(initial?.leader_enabled || false)
  const [status, setStatus] = useState('')
  const [pending, startTransition] = useTransition()
  return <div className="mx-auto max-w-2xl p-4 md:p-6"><Card><CardHeader><CardTitle>{name} · 셀 경쟁 알림</CardTitle></CardHeader><CardContent className="space-y-4">
    <p className="text-sm">발생한 추월과 1위 변경마다 알림을 보냅니다. 같은 사건의 중복만 막고 10분·일일 발송 제한은 두지 않습니다.</p>
    {!available && <p>사용하려면 공동체 알림·셀·달란트 모듈을 켜주세요. 사용 중지는 가능합니다.</p>}
    <form onSubmit={e => { e.preventDefault(); startTransition(async () => {
      const result = await callAction('saveRankAlarmSettings', () => saveRankAlarmSettings(community, overtaken, leader))
      setStatus(result.error || '공동체 순위 알림 설정을 저장했습니다. 구성원이 각자 수신을 켜야 받습니다.')
    }) }} className="space-y-3"><fieldset disabled={pending} className="space-y-3">
      <legend className="sr-only">공동체 셀 경쟁 알림 사용 여부</legend>
      <label className="flex gap-2"><input type="checkbox" checked={overtaken} disabled={!available && !overtaken} onChange={e => setOvertaken(e.target.checked)} />우리 셀 추월 알림 사용</label>
      <label className="flex gap-2"><input type="checkbox" checked={leader} disabled={!available && !leader} onChange={e => setLeader(e.target.checked)} />공동체 1위 변경 알림 사용</label>
      <Button type="submit">{pending ? '저장 중…' : '설정 저장'}</Button>
    </fieldset></form>
    <p className="text-xs text-muted-foreground">동점은 추월로 보지 않습니다. 달란트 초기화·셀 삭제·셀원 재배정은 기준만 갱신하고 경쟁 알림을 보내지 않습니다. 공동 1위 후 다른 셀이 단독 선두가 되면 변경을 알립니다.</p>
    <p role="status" className="text-sm">{status}</p>
  </CardContent></Card></div>
}
