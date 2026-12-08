'use client'

import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { AlignJustify, Plus, Smile, Trash2, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PRAYER_MESSAGE_CATEGORIES } from '@/lib/prayer-notification-messages'
import { moveNotificationMessage, validNotificationMessage, type NotificationMessage } from '@/lib/notifications'

type MessageRow = NotificationMessage & { id: string }
type Drag = { id: string; pointerId: number; x: number; y: number; active: boolean; timer: ReturnType<typeof setTimeout> | null; original: MessageRow[] }
const blankMessage = { title: '', body: '' }

function MessageFields({ value, onChange, prefix }: { value: NotificationMessage; onChange: (value: NotificationMessage) => void; prefix: string }) {
  return <div className="grid gap-3">
    <label className="grid gap-1 text-sm">제목<Input aria-label={`${prefix} 제목`} value={value.title} onChange={e => onChange({ ...value, title: e.target.value })} placeholder="함께 기도해요 🙏" /></label>
    <label className="grid gap-1 text-sm">본문<textarea aria-label={`${prefix} 본문`} className="min-h-24 w-full rounded-md border bg-background px-3 py-2" value={value.body} onChange={e => onChange({ ...value, body: e.target.value })} placeholder="공동체에 보낼 기도 알림 문구를 입력하세요." /></label>
  </div>
}

export default function PrayerMessageEditor({ initialMessages, onChange, disabled }: {
  initialMessages: NotificationMessage[]; onChange: (messages: NotificationMessage[]) => void; disabled: boolean
}) {
  const [rows, setRows] = useState<MessageRow[]>(() => initialMessages.map((m, i) => ({ ...m, id: `message-${i}` })))
  const [draft, setDraft] = useState<NotificationMessage>(blankMessage)
  const [editing, setEditing] = useState<MessageRow | null>(null)
  const [picker, setPicker] = useState(false)
  const [category, setCategory] = useState(0)
  const [dragging, setDragging] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  const nextId = useRef(initialMessages.length)
  const list = useRef<HTMLOListElement>(null)
  const drag = useRef<Drag | null>(null)
  const currentRows = useRef(rows)

  useEffect(() => () => { if (drag.current?.timer) clearTimeout(drag.current.timer) }, [])

  function update(next: MessageRow[]) {
    currentRows.current = next
    setRows(next)
    onChange(next.map(({ title, body }) => ({ title, body })))
  }

  function duplicate(message: NotificationMessage, except?: string) {
    return rows.some(row => row.id !== except && row.title.trim() === message.title.trim() && row.body.trim() === message.body.trim())
  }

  function add(message: NotificationMessage) {
    if (disabled) return false
    if (!validNotificationMessage(message)) { setStatus('제목 40자·본문 160자 이내로 입력해주세요. 빈 문구는 추가할 수 없습니다.'); return false }
    if (rows.length >= 30) { setStatus('문구는 최대 30개까지 등록할 수 있습니다.'); return false }
    if (duplicate(message)) { setStatus('이미 등록한 문구입니다.'); return false }
    update([...currentRows.current, { title: message.title.trim(), body: message.body.trim(), id: `message-${nextId.current++}` }])
    setStatus('문구를 추가했습니다. 아래의 알림 설정 저장을 눌러 반영해주세요.')
    return true
  }

  function move(id: string, to: number) {
    const from = currentRows.current.findIndex(row => row.id === id)
    if (from === to || to < 0 || to >= currentRows.current.length) return
    update(moveNotificationMessage(currentRows.current, from, to))
    setStatus(`${to + 1}번째로 이동했습니다.`)
  }

  function stopDrag(cancel = false) {
    const state = drag.current
    if (!state) return
    if (state.timer) clearTimeout(state.timer)
    if (cancel && state.active) update(state.original)
    drag.current = null
    setDragging(null)
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, row: MessageRow) {
    if (disabled || !event.isPrimary || event.button !== 0) return
    list.current?.setPointerCapture(event.pointerId)
    const state: Drag = { id: row.id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, active: false, timer: null, original: [...currentRows.current] }
    state.timer = setTimeout(() => {
      if (drag.current !== state) return
      state.active = true
      setDragging(row.id)
      setStatus('문구를 끌어 원하는 위치에 놓으세요.')
    }, 250)
    drag.current = state
  }

  function dragMove(event: PointerEvent<HTMLOListElement>) {
    const state = drag.current
    if (!state || state.pointerId !== event.pointerId) return
    if (!state.active) {
      if (Math.hypot(event.clientX - state.x, event.clientY - state.y) > 8) stopDrag()
      return
    }
    event.preventDefault()
    const elements = Array.from(list.current?.querySelectorAll<HTMLElement>('[data-message-id]') || [])
    const target = elements.reduce<HTMLElement | null>((nearest, element) => {
      const distance = (el: HTMLElement) => { const rect = el.getBoundingClientRect(); return Math.abs(event.clientY - rect.top - rect.height / 2) }
      return !nearest || distance(element) < distance(nearest) ? element : nearest
    }, null)
    if (target) move(state.id, currentRows.current.findIndex(row => row.id === target.dataset.messageId))
    if (event.clientY < 100) window.scrollBy(0, -20)
    else if (event.clientY > window.innerHeight - 100) window.scrollBy(0, 20)
  }

  const selected = PRAYER_MESSAGE_CATEGORIES[category]
  return <section aria-label="알림 문구 관리" className="space-y-4">
    <div className="rounded-xl border bg-muted/20 p-4 space-y-3">
      <h3 className="font-medium">새 알림 문구</h3>
      <MessageFields value={draft} onChange={setDraft} prefix="새 문구" />
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={disabled || rows.length >= 30} onClick={() => { if (add(draft)) setDraft(blankMessage) }} aria-label="입력한 문구 추가"><Plus className="size-4" />추가</Button>
        <Button type="button" variant="outline" disabled={disabled || rows.length >= 30} onClick={() => setPicker(true)}><Smile className="size-4" />기본 문구 고르기</Button>
      </div>
      <p className="text-xs text-muted-foreground">제목 40자·본문 160자 이내. 기본 문구 120개 중 골라 추가할 수도 있습니다.</p>
    </div>

    <div className="flex items-center justify-between gap-2"><h3 className="font-medium">알림 미리보기 스택</h3><span className="text-sm text-muted-foreground">{rows.length}/30</span></div>
    <p id="prayer-message-reorder-help" className="text-xs text-muted-foreground">왼쪽 ≡ 버튼을 길게 눌러 끌면 순서를 바꿀 수 있습니다. 키보드에서는 버튼에 초점을 두고 위·아래 방향키를 누르세요. 위에서 아래 순서로 순환 발송합니다.</p>
    <ol ref={list} className="space-y-3" aria-label="발송할 문구 순서" onPointerMove={dragMove} onPointerUp={() => stopDrag()} onPointerCancel={() => stopDrag(true)} onLostPointerCapture={() => stopDrag(true)}>
      {rows.map((row, i) => <li key={row.id} data-message-id={row.id} className={`flex items-center gap-2 rounded-xl border bg-background p-2 sm:p-3 ${dragging === row.id ? 'relative z-10 border-primary shadow-lg ring-2 ring-primary/20' : ''}`}>
        <Button type="button" size="icon" variant="ghost" disabled={disabled} className="shrink-0 touch-none select-none cursor-grab active:cursor-grabbing" aria-label={`문구 ${i + 1} 순서 이동`} aria-describedby="prayer-message-reorder-help"
          onPointerDown={e => startDrag(e, row)} onContextMenu={e => e.preventDefault()}
          onKeyDown={e => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); if (!disabled) move(row.id, i + (e.key === 'ArrowUp' ? -1 : 1)) }
            if (e.key === 'Escape') stopDrag(true)
          }}><AlignJustify className="size-5" /></Button>
        <div className="min-w-0 flex-1 py-2"><p className="text-xs text-muted-foreground">{i + 1}번째 알림</p><p className="font-semibold break-words">{row.title}</p><p className="mt-1 whitespace-pre-wrap break-words text-sm text-muted-foreground">{row.body}</p></div>
        <div className="flex shrink-0 flex-col sm:flex-row">
          <Button type="button" size="icon" variant="ghost" disabled={disabled} aria-label={`문구 ${i + 1} 수정`} onClick={() => { setStatus(''); setEditing({ ...row }) }}><Wrench className="size-4" /></Button>
          <Button type="button" size="icon" variant="ghost" disabled={disabled} className="text-destructive" aria-label={`문구 ${i + 1} 삭제`} onClick={() => {
            update(currentRows.current.filter(m => m.id !== row.id)); setStatus('문구를 삭제했습니다. 알림 설정을 저장해야 반영됩니다.')
          }}><Trash2 className="size-4" /></Button>
        </div>
      </li>)}
    </ol>
    {rows.length === 0 && <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">발송할 문구를 하나 이상 추가해주세요.</p>}
    <p className="text-xs text-muted-foreground">미리보기입니다. 실제 알림의 표시 길이와 모양은 기기에 따라 다릅니다.</p>
    <p role="status" className="text-sm">{status}</p>

    <Dialog open={editing !== null} onOpenChange={open => { if (!open) setEditing(null) }}>
      <DialogContent className="sm:max-w-lg"><DialogHeader><DialogTitle>알림 문구 수정</DialogTitle><DialogDescription>수정 후 적용하고, 알림 설정 저장을 눌러 반영해주세요.</DialogDescription></DialogHeader>
        {editing && <><MessageFields value={editing} onChange={value => setEditing({ ...value, id: editing.id })} prefix="수정 문구" />
          <p role="status" className="text-sm">{status}</p>
          <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setEditing(null)}>취소</Button><Button type="button" disabled={disabled} onClick={() => {
            if (!validNotificationMessage(editing)) { setStatus('제목 40자·본문 160자 이내로 입력해주세요.'); return }
            if (duplicate(editing, editing.id)) { setStatus('이미 등록한 문구입니다.'); return }
            update(currentRows.current.map(m => m.id === editing.id ? { ...editing, title: editing.title.trim(), body: editing.body.trim() } : m))
            setEditing(null); setStatus('문구를 수정했습니다. 알림 설정을 저장해야 반영됩니다.')
          }}>수정 적용</Button></div></>}
      </DialogContent>
    </Dialog>

    <Dialog open={picker} onOpenChange={setPicker}>
      <DialogContent className="max-h-[85dvh] overflow-hidden sm:max-w-2xl"><DialogHeader><DialogTitle>기본 기도 문구 고르기</DialogTitle><DialogDescription>네 가지 분위기별 30개, 총 120개입니다. 선택하면 미리보기 스택에 추가됩니다.</DialogDescription></DialogHeader>
        <div role="tablist" aria-label="문구 분위기" className="grid grid-cols-4 gap-1 rounded-lg bg-muted p-1">
          {PRAYER_MESSAGE_CATEGORIES.map((group, i) => <button key={group.id} type="button" id={`prayer-message-tab-${group.id}`} role="tab" aria-selected={category === i} aria-controls="prayer-message-panel" tabIndex={category === i ? 0 : -1}
            className={`rounded-md px-1 py-2 text-sm ${category === i ? 'bg-background font-semibold shadow-sm' : 'text-muted-foreground'}`}
            onClick={() => setCategory(i)} onKeyDown={e => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
              e.preventDefault()
              const next = e.key === 'Home' ? 0 : e.key === 'End' ? 3 : (i + (e.key === 'ArrowRight' ? 1 : 3)) % 4
              setCategory(next); document.getElementById(`prayer-message-tab-${PRAYER_MESSAGE_CATEGORIES[next].id}`)?.focus()
            }}>{group.label}</button>)}
        </div>
        <div id="prayer-message-panel" role="tabpanel" aria-labelledby={`prayer-message-tab-${selected.id}`} className="max-h-[48dvh] space-y-2 overflow-y-auto overscroll-contain p-1">
          {selected.messages.map((m, i) => <button key={m.body} type="button" disabled={disabled || rows.length >= 30 || duplicate(m)} className="block w-full rounded-xl border p-3 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-40" onClick={() => add(m)}>
            <span className="text-xs text-muted-foreground">{i + 1}. {duplicate(m) ? '추가됨' : '눌러서 추가'}</span><span className="mt-1 block">{m.body}</span>
          </button>)}
        </div>
        <div className="flex items-center justify-between gap-2"><p role="status" className="text-sm">{rows.length}/30개 선택됨</p><Button type="button" variant="outline" onClick={() => setPicker(false)}>선택 완료</Button></div>
      </DialogContent>
    </Dialog>
  </section>
}
