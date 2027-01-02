'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { formatInTimeZone } from 'date-fns-tz'
import { MoreHorizontal, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { callAction } from '@/lib/client-action'
import { mutateIntercession } from './actions'

export type PrayerRequest = {
  id: string
  author_name: string
  body: string
  created_at: string
  own: boolean
  participated: boolean
  participant_count: number
}

function PrayerEditor({ communityId, request, onClose }: { communityId: string; request?: PrayerRequest; onClose: () => void }) {
  const [body, setBody] = useState(request?.body || '')
  const [id] = useState(() => request?.id || crypto.randomUUID())
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  const count = Array.from(body).length
  return <form className="space-y-3" onSubmit={event => {
    event.preventDefault()
    if (pending || !body.trim() || count > 2000) return
    setError('')
    startTransition(async () => {
      const result = await callAction('mutateIntercession', () => mutateIntercession(communityId, id, request ? 'edit' : 'create', body))
      if (result.error) { setError(result.error); return }
      onClose()
      if (request) router.refresh()
      else { router.replace('/app/intercession'); router.refresh() }
    })
  }}>
    <label className="block space-y-2 text-sm font-medium">기도제목
      <textarea rows={4} value={body} disabled={pending} onChange={event => setBody(event.target.value)}
        className="block w-full rounded-md border bg-background p-3 text-base focus-visible:outline-2 focus-visible:outline-ring" placeholder="함께 기도하고 싶은 제목을 나눠주세요." />
    </label>
    <p className="text-right text-xs text-muted-foreground">{count}/2000자</p>
    {error && <p role="alert" className="text-sm text-destructive break-words">{error}</p>}
    <div className="flex justify-end gap-2">
      <Button type="button" variant="outline" disabled={pending} onClick={onClose}>취소</Button>
      <Button data-community-write type="submit" disabled={pending || !body.trim() || count > 2000}>{pending ? '저장 중…' : request ? '수정하기' : '등록하기'}</Button>
    </div>
  </form>
}

function PrayerCard({ communityId, request, canModerate }: { communityId: string; request: PrayerRequest; canModerate: boolean }) {
  const [menu, setMenu] = useState(false)
  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  function change(operation: 'delete' | 'participate') {
    setError('')
    startTransition(async () => {
      const result = await callAction('mutateIntercession', () => mutateIntercession(communityId, request.id, operation, undefined, operation === 'participate' ? !request.participated : undefined))
      if (result.error) { setError(result.error); return }
      setConfirmDelete(false)
      setMenu(false)
      router.refresh()
    })
  }
  return <Card><CardContent className="space-y-4">
    <div className="flex items-center justify-between gap-2">
      <div className="min-w-0"><span className="font-semibold break-words">{request.author_name}</span><span className="ml-2 text-xs text-muted-foreground">{formatInTimeZone(request.created_at, 'Asia/Seoul', 'yyyy.MM.dd')}</span></div>
      {(request.own || canModerate) && <Button data-community-write variant="ghost" size="icon" aria-label="기도제목 관리" aria-expanded={menu} disabled={pending || editing} onClick={() => setMenu(!menu)}><MoreHorizontal /></Button>}
    </div>
    {menu && !editing && <div className="flex justify-end gap-2">
      {request.own && <Button data-community-write variant="outline" disabled={pending} onClick={() => { setEditing(true); setMenu(false) }}>수정</Button>}
      <Button data-community-write variant="destructive" disabled={pending} onClick={() => { setConfirmDelete(true); setMenu(false) }}>삭제</Button>
    </div>}
    {editing ? <PrayerEditor communityId={communityId} request={request} onClose={() => setEditing(false)} /> : <p className="whitespace-pre-wrap break-words text-base leading-relaxed">{request.body}</p>}
    {confirmDelete && <div className="space-y-2 rounded-lg border p-3">
      <p className="text-sm">이 기도제목을 삭제하시겠어요?</p>
      <div className="flex justify-end gap-2"><Button variant="outline" disabled={pending} onClick={() => setConfirmDelete(false)}>취소</Button><Button data-community-write variant="destructive" disabled={pending} onClick={() => change('delete')}>{pending ? '삭제 중…' : '삭제하기'}</Button></div>
    </div>}
    <div className="border-t pt-3">
      {request.own ? <p className="text-sm text-muted-foreground">🙏 함께 기도했어요 · {request.participant_count}명</p> :
        <Button data-community-write variant={request.participated ? 'default' : 'outline'} aria-pressed={request.participated} disabled={pending || confirmDelete} onClick={() => change('participate')}>
          🙏 {request.participated ? '함께 기도했어요 ✓' : '함께 기도했어요'} · {request.participant_count}명
        </Button>}
    </div>
    {error && <p className="text-sm text-destructive break-words" role="alert">{error}</p>}
  </CardContent></Card>
}

export default function IntercessionBoard({ communityId, requests, canModerate }: { communityId: string; requests: PrayerRequest[]; canModerate: boolean }) {
  const [creating, setCreating] = useState(false)
  return <div className="space-y-4">
    {creating ? <Card><CardContent><PrayerEditor communityId={communityId} onClose={() => setCreating(false)} /></CardContent></Card> :
      <Button data-community-write className="w-full" size="lg" onClick={() => setCreating(true)}><Plus />기도제목 나누기</Button>}
    {requests.length === 0 && <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">표시할 기도제목이 없습니다. 기도제목을 나눠보세요.</CardContent></Card>}
    {requests.map(request => <PrayerCard key={request.id} communityId={communityId} request={request} canModerate={canModerate} />)}
  </div>
}
