'use client'

import { useUnsavedChanges } from './useUnsavedChanges'

import { callAction } from '@/lib/client-action'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { DEFAULT_PRAYER_MESSAGES, PRAYER_INTERVAL_HOURS, prayerNotificationTimes, type StoredPrayerNotification } from '@/lib/notifications'
import PrayerMessageEditor from './PrayerMessageEditor'
import { type PrayerCampaign } from '@/lib/prayer'
import { savePrayerNotification } from '../notifications/actions'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export type NotificationSummary = { scheduled_at: string; accepted: number; skipped: number; failed: number; pending: number }

export default function NotificationSettings({ communityId, initial, campaigns, active, prayerActive, summary, ready }: {
  communityId: string; initial: StoredPrayerNotification | null; campaigns: PrayerCampaign[]; active: boolean;
  prayerActive: boolean; summary: NotificationSummary[]; ready: boolean
}) {
  const [campaign, setCampaign] = useState(initial?.campaign_id || campaigns[0]?.id || '')
  const [startTime, setStartTime] = useState(initial?.start_time || initial?.times[0] || '21:00')
  const [intervalHours, setIntervalHours] = useState(initial?.interval_hours || 24)
  const [messages, setMessages] = useState(initial?.messages || [DEFAULT_PRAYER_MESSAGES[0]])
  const [enabled, setEnabled] = useState(initial?.enabled || false)
  const [status, setStatus] = useState('')
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  const markSaved = useUnsavedChanges(JSON.stringify([campaign, startTime, intervalHours, messages, enabled]))
  return <Card id="notifications"><CardHeader><CardTitle>알림 관리</CardTitle></CardHeader><CardContent className="space-y-4">
    {!ready && <p role="alert">서버 발송 설정이 필요합니다. 설정을 저장해도 서버 설정 전에는 발송되지 않습니다.</p>}
    {!active && <p>공동체 알림 사용이 중지되었습니다. 예약과 문구는 보관됩니다. 공동체 기능에서 알림을 켜면 이후 일정부터 재개합니다.</p>}
    {!prayerActive && <p>기도 알림을 설정하려면 체크리스트와 일천번제를 켜주세요. 공동체 공지는 별도의 공지 알림 관리에서 사용할 수 있습니다.</p>}
    <form className="space-y-4" onSubmit={e => {
      e.preventDefault()
      startTransition(async () => {
        setStatus('')
        try {
          const result = await callAction('savePrayerNotification', () => savePrayerNotification({ community_id: communityId, campaign_id: campaign, start_time: startTime, interval_hours: intervalHours, messages, enabled }))
          if (result.error) { setStatus(result.error); return }
          markSaved()
          setStatus('알림 설정을 저장했습니다. 지난 시각의 알림은 발송하지 않습니다.')
          router.refresh()
        } catch { setStatus('저장하지 못했습니다. 연결을 확인해주세요.') }
      })
    }}>
      <fieldset disabled={pending || !active || !prayerActive || campaigns.length === 0} className="space-y-4">
        <legend className="sr-only">공동체 기도 알림</legend>
        <label className="flex gap-2"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />기도 예약 알림 사용</label>
        <label className="block text-sm">일천번제 차수<select className="block w-full border rounded-md p-2 mt-1" required value={campaign} onChange={e => setCampaign(e.target.value)}>
          <option value="">차수를 선택해주세요</option>{campaigns.map(c => <option key={c.id} value={c.id}>{c.start_date} ~ {c.end_date}</option>)}
        </select></label>
        {initial && initial.start_time === null && <p className="rounded-md bg-muted p-3 text-sm">기존 예약 시각: {initial.times.join(' · ')}. 현재 발송은 유지됩니다. 아래 설정을 저장하면 시작 시각·반복 주기 방식으로 전환됩니다.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">시작 시각 (한국 시간)<Input aria-label="기도 알림 시작 시각" required type="time" value={startTime} onChange={e => setStartTime(e.target.value)} /></label>
          <label className="grid gap-1 text-sm">알림 주기<select aria-label="기도 알림 주기" className="rounded-md border bg-background p-2" value={intervalHours} onChange={e => setIntervalHours(Number(e.target.value))}>
            {PRAYER_INTERVAL_HOURS.map(hours => <option key={hours} value={hours}>{hours}시간마다</option>)}
          </select></label>
        </div>
        <div className="rounded-xl border bg-muted/20 p-3 text-sm space-y-1">
          <p className="font-medium">{startTime}부터 {intervalHours}시간마다 · 하루 {24 / intervalHours}회</p>
          <p className="break-words text-muted-foreground">{prayerNotificationTimes(startTime, intervalHours).join(' → ')}</p>
          <p className="text-xs text-muted-foreground">자정을 넘어 반복됩니다. 저장 전에 지난 회차는 발송하지 않습니다.</p>
        </div>
        <PrayerMessageEditor initialMessages={messages} onChange={setMessages} disabled={pending || !active || !prayerActive || campaigns.length === 0} />
        <p className="text-sm text-muted-foreground">오늘 기도 완료를 저장한 사람에게는 남은 기도 알림을 보내지 않습니다. 각 구성원이 기기 등록과 수신 동의를 해야 합니다.</p>
        <Button type="submit">{pending ? '저장 중…' : '알림 설정 저장'}</Button>
      </fieldset>
      <p role="status" className="text-sm">{status}</p>
    </form>
    <div className="space-y-2"><h3 className="font-medium">최근 발송 결과</h3>
      <p className="text-xs text-muted-foreground">기기별 건수입니다. 푸시 서비스 접수는 실제 기기 도착·열람을 뜻하지 않습니다. 결과를 갱신하려면 페이지를 새로고침해주세요.</p>
      {summary.length === 0 ? <p className="text-sm">아직 발송 회차가 없습니다.</p> : summary.map(row => <div key={row.scheduled_at} className="rounded-md border p-3 text-sm">
        <p>{new Date(row.scheduled_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })} (한국 시간)</p>
        <p>접수 {row.accepted} · 조건 미충족 {row.skipped} · 실패/만료/불명 {row.failed} · 대기/처리 {row.pending}</p>
      </div>)}
    </div>
  </CardContent></Card>
}
