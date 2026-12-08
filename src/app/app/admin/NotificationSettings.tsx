'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { DEFAULT_PRAYER_MESSAGES, type PrayerNotification } from '@/lib/notifications'
import { type PrayerCampaign } from '@/lib/prayer'
import { savePrayerNotification } from '../notifications/actions'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export type NotificationSummary = { scheduled_at: string; accepted: number; skipped: number; failed: number; pending: number }

export default function NotificationSettings({ communityId, initial, campaigns, active, prayerActive, summary, ready }: {
  communityId: string; initial: PrayerNotification | null; campaigns: PrayerCampaign[]; active: boolean;
  prayerActive: boolean; summary: NotificationSummary[]; ready: boolean
}) {
  const [campaign, setCampaign] = useState(initial?.campaign_id || campaigns[0]?.id || '')
  const [times, setTimes] = useState(initial?.times || ['21:00'])
  const [messages, setMessages] = useState(initial?.messages || [DEFAULT_PRAYER_MESSAGES[0]])
  const [enabled, setEnabled] = useState(initial?.enabled || false)
  const [status, setStatus] = useState('')
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  return <Card id="notifications"><CardHeader><CardTitle>알림 관리</CardTitle></CardHeader><CardContent className="space-y-4">
    {!ready && <p role="alert">서버 발송 설정이 필요합니다. 설정을 저장해도 서버 설정 전에는 발송되지 않습니다.</p>}
    {!active && <p>공동체 알림 사용이 중지되었습니다. 예약과 문구는 보관됩니다. 공동체 기능에서 알림을 켜면 이후 일정부터 재개합니다.</p>}
    {!prayerActive && <p>기도 알림을 설정하려면 체크리스트와 일천번제를 켜주세요. 공동체 공지는 후속 업데이트에서 제공됩니다.</p>}
    <form className="space-y-4" onSubmit={e => {
      e.preventDefault()
      startTransition(async () => {
        setStatus('')
        try {
          const result = await savePrayerNotification({ community_id: communityId, campaign_id: campaign, times, messages, enabled })
          if (result.error) { setStatus(result.error); return }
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
        <div className="space-y-2"><p className="text-sm">매일 기도 시각 · 한국 시간 · 최대 3개</p>
          {times.map((time, i) => <div className="flex gap-2" key={i}>
            <Input aria-label={`기도 시각 ${i + 1}`} required type="time" value={time} onChange={e => setTimes(times.map((t, j) => i === j ? e.target.value : t))} />
            <Button type="button" variant="outline" disabled={times.length === 1} onClick={() => setTimes(times.filter((_, j) => j !== i))}>삭제</Button>
          </div>)}
          <Button type="button" variant="outline" disabled={times.length >= 3} onClick={() => setTimes([...times, '22:00'])}>시각 추가</Button>
        </div>
        <div className="space-y-3"><p className="font-medium">알림 문구 · 순서대로 순환 · 최대 30개</p>
          {messages.map((m, i) => <div key={i} className="rounded-md border p-3 space-y-2">
            <label className="block text-sm">제목 {i + 1}<Input required value={m.title} onChange={e => setMessages(messages.map((v, j) => i === j ? { ...v, title: e.target.value } : v))} /></label>
            <label className="block text-sm">본문<textarea required className="block w-full rounded-md border p-2 mt-1" value={m.body} onChange={e => setMessages(messages.map((v, j) => i === j ? { ...v, body: e.target.value } : v))} /></label>
            <div className="flex gap-2">
              <Button type="button" variant="outline" disabled={i === 0} onClick={() => { const next = [...messages]; [next[i - 1], next[i]] = [next[i], next[i - 1]]; setMessages(next) }}>위로</Button>
              <Button type="button" variant="outline" disabled={messages.length === 1} onClick={() => setMessages(messages.filter((_, j) => j !== i))}>문구 삭제</Button>
            </div>
            <div className="bg-muted rounded-md p-3 text-sm"><p className="font-semibold">{m.title || '제목 미리보기'}</p><p className="whitespace-pre-wrap">{m.body || '본문 미리보기'}</p></div>
          </div>)}
          <p className="text-xs text-muted-foreground">제목 40자·본문 160자 이내. 실제 알림 모양과 표시 길이는 기기에 따라 다릅니다.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={messages.length >= 30} onClick={() => setMessages([...messages, { title: '', body: '' }])}>직접 문구 추가</Button>
            {DEFAULT_PRAYER_MESSAGES.map((m, i) => <Button key={m.title} type="button" variant="outline" disabled={messages.length >= 30 || messages.some(v => v.title === m.title && v.body === m.body)} onClick={() => setMessages([...messages, { ...m }])}>{['재밌는', '아련한', '버럭', '다정한'][i]} 기본 문구 추가</Button>)}
          </div>
        </div>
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
