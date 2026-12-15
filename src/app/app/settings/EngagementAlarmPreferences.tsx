'use client'

import { useState, useTransition } from 'react'
import { callAction } from '@/lib/client-action'
import { CHECKLIST_ALARM_ITEMS, type ChecklistAlarm } from '@/lib/engagement-alarms'
import { PRAYER_INTERVAL_HOURS } from '@/lib/notifications'
import { saveChecklistAlarm, setRankAlarmPreference } from '../notifications/engagement-actions'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'

export type EngagementCommunity = {
  id: string; name: string; closed?: boolean; checklistActive: boolean; availableItems: string[]; hasCell: boolean; rankActive: boolean;
  overtakenAvailable: boolean; leaderAvailable: boolean; overtakenEnabled: boolean; leaderEnabled: boolean;
  checklist: ChecklistAlarm | null
}
function CommunityAlarms({ community: c }: { community: EngagementCommunity }) {
  const [start, setStart] = useState(c.checklist?.start_time || '21:00')
  const [interval, setInterval] = useState(c.checklist?.interval_hours || 24)
  const [items, setItems] = useState(c.checklist?.enabled_items || [])
  const [overtaken, setOvertaken] = useState(c.overtakenEnabled)
  const [leader, setLeader] = useState(c.leaderEnabled)
  const [status, setStatus] = useState('')
  const [pending, startTransition] = useTransition()
  function rank(kind: 'cell_overtaken' | 'cell_leader', enabled: boolean) {
    startTransition(async () => {
      const result = await callAction('setRankAlarmPreference', () => setRankAlarmPreference(c.id, kind, enabled))
      if (result.error) { setStatus(result.error); return }
      if (kind === 'cell_overtaken') setOvertaken(enabled); else setLeader(enabled)
      setStatus(enabled ? '이후 발생하는 순위 알림을 받습니다.' : '선택한 순위 알림 수신을 껐습니다.')
    })
  }
  return <Card><CardHeader><CardTitle>{c.name} · 개인 체크리스트·셀 경쟁 알림</CardTitle></CardHeader><fieldset className="min-w-0" disabled={!!c.closed}><CardContent className="space-y-5">
    <form className="space-y-3" onSubmit={e => { e.preventDefault(); startTransition(async () => {
      const result = await callAction('saveChecklistAlarm', () => saveChecklistAlarm(c.id, { start_time: start, interval_hours: interval, enabled_items: items }))
      setStatus(result.error || '저장했습니다. 미완료인 항목만 알림을 보내며 완료하면 당일 남은 알림을 멈춥니다.')
    }) }}>
      <fieldset disabled={pending} className="space-y-3"><legend className="font-medium">미완료 체크리스트 알림</legend>
        <p className="text-sm text-muted-foreground">본인이 받을 항목을 각각 선택하세요. 네 항목이 아래의 한국 시간 일정을 함께 사용합니다.</p>
        {!c.checklistActive && <p className="text-sm">공동체에서 체크리스트를 중지했습니다. 기존 설정은 보관되며 수신 해제는 가능합니다.</p>}
        <div className="grid grid-cols-2 gap-3">{CHECKLIST_ALARM_ITEMS.map(name => <label key={name} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={items.includes(name)} disabled={(!c.checklistActive || !c.availableItems.includes(name)) && !items.includes(name)} onChange={e => setItems(current => e.target.checked ? [...current, name] : current.filter(item => item !== name))} />
          {name} 미완료{!c.availableItems.includes(name) && <span className="text-xs text-muted-foreground">(항목 없음)</span>}
        </label>)}</div>
        <div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-1 text-sm">시작 시각 (한국 시간)<Input required type="time" value={start} onChange={e => setStart(e.target.value)} /></label>
          <label className="grid gap-1 text-sm">알림 주기<select className="rounded-md border bg-background p-2" value={interval} onChange={e => setInterval(Number(e.target.value))}>{PRAYER_INTERVAL_HOURS.map(h => <option key={h} value={h}>{h}시간마다</option>)}</select></label>
        </div>
        <p className="text-xs text-muted-foreground">항목별로 앱 제공 문구를 순환합니다. 기도 미완료와 공동체 일천번제 기도 알림은 별개입니다. 항목을 모두 끄면 개인 체크리스트 알림을 받지 않습니다.</p>
        <Button type="submit">{pending ? '저장 중…' : '개인 체크리스트 알림 저장'}</Button>
      </fieldset>
    </form>
    <div className="border-t pt-4 space-y-3"><h3 className="font-medium">셀 경쟁 알림</h3>
      {!c.rankActive && <p className="text-sm text-muted-foreground">공동체의 알림·셀·달란트 기능이 켜져야 순위 알림을 받을 수 있습니다.</p>}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={overtaken} disabled={pending || ((!c.rankActive || !c.overtakenAvailable || !c.hasCell) && !overtaken)} onChange={e => rank('cell_overtaken', e.target.checked)} />우리 셀 추월 알림</label>
      {(!c.hasCell || !c.overtakenAvailable) && <p className="text-xs text-muted-foreground">{!c.hasCell ? '셀 미배정 상태입니다.' : '관리자가 추월 알림을 사용 중지했습니다.'}</p>}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={leader} disabled={pending || ((!c.rankActive || !c.leaderAvailable) && !leader)} onChange={e => rank('cell_leader', e.target.checked)} />공동체 1위 변경 알림</label>
      {!c.leaderAvailable && <p className="text-xs text-muted-foreground">관리자가 1위 변경 알림을 사용 중지했습니다.</p>}
      <p className="text-xs text-muted-foreground">변동이 생길 때마다 알림을 보냅니다. 빈도 제한은 없으며, 원하지 않으면 각 종류를 끌 수 있습니다. 여러 기기에서는 각각 받습니다.</p>
    </div>
    <p role="status" className="text-sm">{status}</p>
  </CardContent></fieldset></Card>
}
export default function EngagementAlarmPreferences({ communities }: { communities: EngagementCommunity[] }) {
  return <div className="space-y-4">{communities.length === 0 ? <p className="text-sm text-muted-foreground">체크리스트·셀 경쟁 알림은 공동체에 가입한 뒤 설정할 수 있습니다.</p> : communities.map(c => <CommunityAlarms key={c.id} community={c} />)}</div>
}
