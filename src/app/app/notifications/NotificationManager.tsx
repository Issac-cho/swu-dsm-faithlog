'use client'

import { callAction } from '@/lib/client-action'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { PRAYER_INTERVAL_HOURS } from '@/lib/notifications'
import { ITEM_STATES, koreanDateTime, koreanInputTime, personalNextRun, validNotificationInput,
  type NotificationInput, type NotificationItem, type NotificationKind } from '@/lib/notification-items'
import { saveNotificationItem, controlNotificationItem, previewNotificationAudience } from './item-actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'

type Preview = { accounts: number; subscribed: number; devices: number }
const audienceLabel = (audience: string) => ({ all: '전체 사용자 (공동체 미소속 포함)', admins: '공동체 관리자·부관리자', community: '해당 공동체 구성원', self: '본인의 모든 등록 기기' }[audience] || audience)

function Composer({ kind, community, label, initial, active, onSaved }: {
  kind: NotificationKind; community: string | null; label: string; initial: NotificationItem | null; active: boolean; onSaved: () => void
}) {
  const [id] = useState(() => initial?.id || crypto.randomUUID())
  const [title, setTitle] = useState(initial?.title || '')
  const [body, setBody] = useState(initial?.body || '')
  const [audience, setAudience] = useState<NotificationInput['audience']>(initial?.audience || (kind === 'personal' ? 'self' : kind === 'community_announcement' ? 'community' : 'all'))
  const [mode, setMode] = useState<'now' | 'schedule'>(kind === 'personal' || initial?.state === 'scheduled' || initial?.state === 'paused' ? 'schedule' : 'now')
  const [when, setWhen] = useState(() => koreanInputTime(initial?.scheduled_at || new Date(Date.now() + 5 * 60000).toISOString()))
  const [repeat, setRepeat] = useState<number | null>(initial?.repeat_hours || null)
  const [end, setEnd] = useState(initial?.end_date || '')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [status, setStatus] = useState('')
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  function input(intent: NotificationInput['mode']): NotificationInput {
    return { id, kind, community, title, body, audience, when: intent === 'now' || !when ? null : new Date(`${when}:00+09:00`).toISOString(),
      repeat: kind === 'personal' ? repeat : null, end: kind === 'personal' && repeat ? end || null : null, mode: intent }
  }
  function work(task: () => Promise<void>) {
    startTransition(async () => { setStatus(''); try { await task() } catch { setStatus('요청하지 못했습니다. 입력과 연결 상태를 확인해주세요.') } })
  }
  async function save(intent: NotificationInput['mode']) {
    const value = input(intent)
    if (!validNotificationInput(value)) { setStatus('제목 40자·본문 160자 이내로 작성하고 날짜·시각을 확인해주세요.'); return }
    const result = await callAction('saveNotificationItem', () => saveNotificationItem(value))
    if (result.error) { setStatus(result.error); return }
    setPreview(null); onSaved(); router.refresh()
  }
  return <Card><CardHeader><CardTitle>{initial ? '알림 수정' : kind === 'personal' ? '개인 알림 만들기' : '새 공지 작성'}</CardTitle></CardHeader><CardContent>
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); work(async () => {
      if (!validNotificationInput(input(mode))) { setStatus('제목 40자·본문 160자 이내로 작성하고 날짜·시각을 확인해주세요.'); return }
      const result = await callAction('previewNotificationAudience', () => previewNotificationAudience(kind, community, audience))
      if (result.error) { setStatus(result.error); return }
      setPreview(result.data!)
    }) }}>
      <fieldset disabled={pending || !active} className="space-y-4">
        <legend className="sr-only">알림 내용과 일정</legend>
        {kind === 'operator_announcement' && <label className="grid gap-1 text-sm">받는 대상<select aria-label="운영자 알림 대상" className="rounded-md border bg-background p-2" value={audience} onChange={e => setAudience(e.target.value as 'all' | 'admins')}>
          <option value="all">전체 사용자 (공동체 미소속 포함)</option><option value="admins">공동체 관리자·부관리자</option>
        </select></label>}
        <label className="grid gap-1 text-sm">제목<Input required aria-label="알림 제목" value={title} onChange={e => setTitle(e.target.value)} /></label>
        <label className="grid gap-1 text-sm">본문<textarea required aria-label="알림 본문" className="min-h-28 w-full rounded-md border bg-background p-3" value={body} onChange={e => setBody(e.target.value)} /></label>
        <p className="text-xs text-muted-foreground">제목 40자·본문 160자까지 입력할 수 있습니다.</p>
        {kind !== 'personal' && <label className="grid gap-1 text-sm">발송 방식<select aria-label="발송 방식" className="rounded-md border bg-background p-2" value={mode} onChange={e => setMode(e.target.value as 'now' | 'schedule')}>
          <option value="now">즉시 발송</option><option value="schedule">지정 시각에 1회 예약</option>
        </select></label>}
        {mode === 'schedule' && <label className="grid gap-1 text-sm">{kind === 'personal' ? '시작 날짜·시각' : '예약 날짜·시각'} (한국 시간)<Input required type="datetime-local" aria-label="알림 시작 날짜와 시각" value={when} onChange={e => setWhen(e.target.value)} /></label>}
        {kind === 'personal' && <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">반복<select aria-label="개인 알림 반복" className="rounded-md border bg-background p-2" value={repeat ?? ''} onChange={e => setRepeat(e.target.value ? Number(e.target.value) : null)}>
            <option value="">한 번만</option>{PRAYER_INTERVAL_HOURS.map(h => <option key={h} value={h}>{h}시간마다</option>)}
          </select></label>
          {repeat && <label className="grid gap-1 text-sm">종료 날짜 (선택, 한국 시간)<Input type="date" aria-label="개인 알림 종료 날짜" value={end} onChange={e => setEnd(e.target.value)} /></label>}
        </div>}
        <div className="rounded-xl border bg-muted/30 p-4"><p className="text-xs text-muted-foreground">{label} · {audienceLabel(audience)}</p><p className="mt-1 font-semibold break-words">{title || '제목 미리보기'}</p><p className="mt-1 whitespace-pre-wrap break-words text-sm">{body || '본문 미리보기'}</p></div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => work(async () => { await save('draft') })}>초안 저장</Button>
          <Button type="button" variant="outline" onClick={() => work(async () => {
            if (!validNotificationInput(input('draft'))) { setStatus('테스트할 제목과 본문을 확인해주세요.'); return }
            const response = await fetch('/api/notifications/device', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'test', message: { title, body } }) })
            const result = await response.json(); if (!response.ok) { setStatus(result.error || '테스트 발송 실패'); return }
            setStatus('현재 기기에만 테스트를 접수했습니다. 실제 수신 여부를 확인해주세요.')
          })}>내 기기에 테스트</Button>
          <Button type="submit">{pending ? '확인 중…' : '내용 및 대상 확인'}</Button>
        </div>
      </fieldset>
      <p role="status" className="text-sm">{status}</p>
    </form>
    <Dialog open={preview !== null} onOpenChange={open => { if (!pending && !open) setPreview(null) }}>
      <DialogContent className="sm:max-w-lg"><DialogHeader><DialogTitle>{kind === 'personal' ? '개인 알림 예약 확인' : '발송 전 최종 확인'}</DialogTitle><DialogDescription>발송 시작 시 소속·역할·수신 동의를 다시 확인하므로 실제 대상 수는 달라질 수 있습니다.</DialogDescription></DialogHeader>
        <div className="space-y-2 text-sm"><p className="font-semibold">{label} → {audienceLabel(audience)}</p><p>{mode === 'now' ? '즉시 대기열에 등록' : `${when.replace('T', ' ')} (한국 시간)`}{repeat ? `부터 ${repeat}시간마다` : ''}</p>
          <p>대상 계정 {preview?.accounts}명 · 수신 동의 {preview?.subscribed}명 · 활성 기기 {preview?.devices}개</p>
          {preview?.devices === 0 && <p className="text-amber-700 dark:text-amber-400">현재 수신 가능한 기기가 없습니다. 종류별 수신 동의와 기기 등록을 확인해주세요.</p>}
          <div className="rounded-lg border p-3"><p className="font-semibold break-words">{title}</p><p className="whitespace-pre-wrap break-words">{body}</p></div>
          <p className="text-xs text-muted-foreground">푸시 서비스에 접수된 알림은 취소할 수 없습니다. 실제 도착 시각·소리는 기기 설정에 따라 달라집니다.</p>
          <p role="status">{status}</p>
        </div>
        <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={pending} onClick={() => setPreview(null)}>돌아가기</Button><Button type="button" disabled={pending || !active} onClick={() => work(async () => { await save(mode) })}>{pending ? '저장 중…' : mode === 'now' ? '발송 확정' : '예약 확정'}</Button></div>
      </DialogContent>
    </Dialog>
  </CardContent></Card>
}

export default function NotificationManager({ kind, community, label, active, items, backHref }: {
  kind: NotificationKind; community: string | null; label: string; active: boolean; items: NotificationItem[]; backHref?: string
}) {
  const [editing, setEditing] = useState<NotificationItem | null>(null)
  const [version, setVersion] = useState(0)
  const [status, setStatus] = useState('')
  const [control, setControl] = useState<{ id: string; action: string; title: string } | null>(null)
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  function saved() { setEditing(null); setVersion(v => v + 1); setStatus('저장했습니다. 즉시 발송도 서버 작업에서 처리합니다.') }
  return <div className="mx-auto max-w-3xl p-4 md:p-6 space-y-6">
    {backHref && <Link href={backHref} className="inline-flex min-h-11 items-center text-sm underline">← 공지·알림 관리로 돌아가기</Link>}
    <div><h1 className="text-2xl font-bold">{label}</h1><p className="mt-1 text-sm text-muted-foreground">한국 시간 기준입니다. <Link href="/app/settings" className="underline">기기 및 종류별 수신 설정</Link></p></div>
    {!active && <p className="rounded-md border p-3">공동체 알림 모듈이 꺼져 있습니다. 기존 설정과 이력은 보관되며, 모듈을 켜야 새 공지를 작성할 수 있습니다. 예약 취소는 가능합니다.</p>}
    {kind === 'personal' && <p className="text-sm text-muted-foreground">이전 자유 작성 예약은 중지·보관되었습니다. 내 정보에서 통독·기도·큐티·적용 미완료 알림을 각각 설정해주세요.</p>}
    {kind !== 'personal' && <Composer key={`${editing?.id || 'new'}-${version}`} kind={kind} community={community} label={label} initial={editing} active={active} onSaved={saved} />}
    {editing && <Button variant="outline" onClick={() => { setEditing(null); setVersion(v => v + 1) }}>편집 닫기</Button>}
    <p role="status" className="text-sm">{status}</p>
    <section className="space-y-3" aria-label="알림 목록"><h2 className="text-lg font-semibold">{kind === 'personal' ? '이전 개인 예약 보관함' : '공지와 발송 결과'}</h2>
      <p className="text-xs text-muted-foreground">진행 중 예약을 우선해 최대 100개를 표시합니다. 결과는 기기별 접수이며 도착·열람을 뜻하지 않습니다. 새로고침하면 갱신됩니다.</p>
      {items.length === 0 && <p className="text-sm">아직 등록한 알림이 없습니다.</p>}
      {items.map(item => <Card key={item.id}><CardHeader><p className="text-xs text-muted-foreground">{ITEM_STATES[item.state] || item.state} · {audienceLabel(item.audience)}</p><CardTitle className="break-words">{item.title}</CardTitle></CardHeader><CardContent className="space-y-3">
        <p className="whitespace-pre-wrap break-words text-sm">{item.body}</p>
        <p className="text-xs text-muted-foreground">시작: {koreanDateTime(item.scheduled_at)}{item.repeat_hours ? ` · ${item.repeat_hours}시간마다` : ' · 1회'}{item.end_date ? ` · ${item.end_date}까지` : ''}</p>
        {kind === 'personal' && item.state === 'scheduled' && <p className="text-xs">다음 예정: {koreanDateTime(personalNextRun(item))}</p>}
        <p className="text-xs">대상 {item.counts.accounts}계정 / {item.counts.total}기기 · 접수 {item.counts.accepted} · 생략 {item.counts.skipped} · 대기 {item.counts.pending} · 실패/만료/불명 {item.counts.failed}</p>
        <div className="flex flex-wrap gap-2">
          {(kind !== 'personal' && !item.published_at && !['sending', 'sent'].includes(item.state)) && <Button variant="outline" disabled={!active || pending} onClick={() => { setEditing(item); setVersion(v => v + 1); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>수정·재예약</Button>}
          {kind !== 'personal' && item.published_at && <Button variant="outline" disabled={!active || pending} onClick={() => {
            setEditing({ ...item, id: crypto.randomUUID(), state: 'draft', published_at: null }); setVersion(v => v + 1); window.scrollTo({ top: 0, behavior: 'smooth' })
          }}>복사해 새 공지</Button>}
          {kind === 'personal' ? <>
            {['scheduled', 'sending'].includes(item.state) && <Button variant="outline" disabled={pending} onClick={() => setControl({ id: item.id, action: item.state === 'paused' ? 'resume' : 'pause', title: item.state === 'paused' ? '다음 미래 회차부터 재개할까요?' : '이 개인 알림을 중지할까요?' })}>{item.state === 'paused' ? '재개' : '중지'}</Button>}
            <Button variant="outline" disabled={pending} onClick={() => setControl({ id: item.id, action: 'delete', title: '개인 알림을 삭제할까요?' })}>삭제</Button>
          </> : !['sent', 'cancelled', 'expired'].includes(item.state) && <Button variant="outline" disabled={pending} onClick={() => setControl({ id: item.id, action: 'cancel', title: '예약 또는 남은 발송을 취소할까요?' })}>예약·남은 발송 취소</Button>}
          {(item.published_at || kind === 'personal') && <Link href={`/app/notifications/detail/${item.id}`} className="self-center text-sm underline">상세 보기</Link>}
        </div>
        {item.events && item.events.length > 0 && <details className="text-xs text-muted-foreground"><summary>최근 관리 이력</summary><ul className="mt-2 space-y-1">{item.events.map((event, i) => <li key={i}>{koreanDateTime(event.at)} · {event.actor} · {({ draft: '초안 저장', schedule: '예약 저장', now: '즉시 발송 등록', dispatch: '발송 회차 생성', pause: '중지', resume: '재개', cancel: '취소', delete: '삭제' } as Record<string, string>)[event.action] || event.action}</li>)}</ul></details>}
      </CardContent></Card>)}
    </section>
    <Dialog open={control !== null} onOpenChange={open => { if (!pending && !open) setControl(null) }}><DialogContent><DialogHeader><DialogTitle>{control?.title}</DialogTitle><DialogDescription>이미 푸시 서비스에 접수한 알림은 취소할 수 없습니다. 중지 기간의 지난 회차는 다시 보내지 않습니다.</DialogDescription></DialogHeader>
      <div className="flex justify-end gap-2"><Button variant="outline" disabled={pending} onClick={() => setControl(null)}>돌아가기</Button><Button disabled={pending} onClick={() => startTransition(async () => {
        if (!control) return
        try { const result = await callAction('controlNotificationItem', () => controlNotificationItem(control.id, control.action)); if (result.error) { setStatus(result.error); return }
          setControl(null); setStatus('변경했습니다.'); if (editing?.id === control.id) setEditing(null); router.refresh()
        } catch { setStatus('변경하지 못했습니다. 다시 시도해주세요.') }
      })}>확인</Button></div><p role="status" className="text-sm">{status}</p>
    </DialogContent></Dialog>
  </div>
}
