'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { callAction } from '@/lib/client-action'
import ReauthenticationNotice from '@/components/ReauthenticationNotice'
import { contactDate, roleLabels, type Inquiry, type OperatorPost } from '@/lib/operator-contact'
import { contactPosts, contactPost, savePost, deleteDraft, inquiryList, readInquiry, setContactPreference } from '../../contact/actions'

const states = { draft: '초안', published: '게시 중', hidden: '게시 내림' }
export default function ContactManager({ initialEnabled, initialUnread, initialTab }: { initialEnabled: boolean; initialUnread: number; initialTab: 'posts' | 'inquiries' }) {
  const router = useRouter()
  const [tab, setTab] = useState(initialTab)
  const [posts, setPosts] = useState<Omit<OperatorPost, 'body'>[]>([])
  const [inquiries, setInquiries] = useState<Omit<Inquiry, 'body'>[]>([])
  const [unreadOnly, setUnreadOnly] = useState(initialTab === 'inquiries')
  const [more, setMore] = useState(false)
  const [enabled, setEnabled] = useState(initialEnabled)
  const [error, setError] = useState('')
  const [authRequired, setAuthRequired] = useState(false)
  const mutating = useRef(false)
  const [status, setStatus] = useState('')
  const [editing, setEditing] = useState<OperatorPost | null>(null)
  const [preview, setPreview] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [inquiry, setInquiry] = useState<Inquiry | null>(null)
  const [pending, startTransition] = useTransition()

  function fail(result: { error?: string; code?: string }, fallback = '요청을 처리하지 못했습니다.') {
    setAuthRequired(result.code === 'authentication')
    setError(result.error || fallback)
  }
  async function load(reset = true) {
    if (tab === 'posts') {
      const result = await callAction('contactPosts', () => contactPosts(reset ? 0 : posts.length, true))
      if (!result.data) { fail(result, '목록을 불러오지 못했습니다.'); return }
      setPosts(current => reset ? result.data : [...current, ...result.data]); setMore(result.data.length === 20)
    } else {
      const result = await callAction('inquiryList', () => inquiryList(reset ? 0 : inquiries.length, unreadOnly))
      if (!result.data) { fail(result, '목록을 불러오지 못했습니다.'); return }
      setInquiries(current => reset ? result.data : [...current, ...result.data]); setMore(result.data.length === 20)
    }
    setError(''); setAuthRequired(false)
  }
  useEffect(() => {
    let active = true
    startTransition(async () => {
      if (tab === 'posts') {
        const result = await callAction('contactPosts', () => contactPosts(0, true))
        if (!active) return
        if (!result.data) { fail(result, '목록을 불러오지 못했습니다.'); return }
        setPosts(result.data); setMore(result.data.length === 20)
      } else {
        const result = await callAction('inquiryList', () => inquiryList(0, unreadOnly))
        if (!active) return
        if (!result.data) { fail(result, '목록을 불러오지 못했습니다.'); return }
        setInquiries(result.data); setMore(result.data.length === 20)
      }
      setError(''); setAuthRequired(false)
    })
    return () => { active = false }
  }, [tab, unreadOnly])
  function closeEditor(open: boolean) {
    if (pending) return
    if (!open && dirty && !window.confirm('저장하지 않은 내용을 지울까요?')) return
    if (!open) { setEditing(null); setPreview(false); setDirty(false); setError('') }
  }
  function changePost(patch: Partial<OperatorPost>) { setEditing(current => current && { ...current, ...patch }); setDirty(true); setPreview(false) }
  function save(state: OperatorPost['state']) {
    if (!editing || mutating.current) return
    mutating.current = true
    startTransition(async () => {
      try {
        const result = await callAction('savePost', () => savePost(editing.id, editing.kind, editing.title, editing.body, state))
        if (result.error) { fail(result); return }
        setEditing(null); setPreview(false); setDirty(false); setStatus('공지를 저장했습니다.'); await load()
      } finally { mutating.current = false }
    })
  }
  return <div className="mx-auto max-w-3xl space-y-5 p-4 md:p-6">
    <Link href="/app/operator" className="text-sm underline">운영자 대시보드</Link>
    <h1 className="text-2xl font-bold">소통 창구 관리</h1>
    <div className="flex flex-wrap gap-2"><Button disabled={pending} variant={tab === 'posts' ? 'default' : 'outline'} onClick={() => { setTab('posts'); setStatus('') }}>공지 관리</Button><Button disabled={pending} variant={tab === 'inquiries' ? 'default' : 'outline'} onClick={() => { setTab('inquiries'); setStatus('') }}>받은 문의 · 안 읽음 {initialUnread}건</Button></div>
    {status && <p role="status" className="text-sm text-primary">{status}</p>}
    {authRequired && !editing && <ReauthenticationNotice />}
    {error && !editing && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {tab === 'posts' ? <>
      <Button disabled={pending} onClick={() => { setError(''); setDirty(false); setEditing({ id: crypto.randomUUID(), kind: 'notice', title: '', body: '', state: 'draft', published_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }) }}>공지 작성</Button>
      <div className="divide-y rounded-xl border">{posts.map(post => <button key={post.id} disabled={pending} className="w-full space-y-1 p-4 text-left hover:bg-muted" onClick={() => startTransition(async () => {
        const result = await callAction('contactPost', () => contactPost(post.id, true))
        if (!result.data) { fail(result, '공지를 불러오지 못했습니다.'); return }
        setEditing(result.data); setDirty(false); setPreview(false); setError(''); setAuthRequired(false)
      })}><span className="text-xs text-muted-foreground">{post.kind === 'update' ? '업데이트' : '공지'} · {states[post.state]}</span><span className="block break-words font-medium">{post.title}</span><span className="text-xs text-muted-foreground">{contactDate(post.published_at || post.created_at)}</span></button>)}</div>
      {!posts.length && !pending && !error && <p className="text-muted-foreground">등록된 공지가 없습니다.</p>}
    </> : <>
      <div className="space-y-2 rounded-xl border p-4">
        <label className="flex items-center gap-2"><input type="checkbox" checked={enabled} disabled={pending} onChange={event => { const next = event.target.checked; startTransition(async () => {
          const result = await callAction('setContactPreference', () => setContactPreference(next))
          if (result.error) { fail(result); return }
          setEnabled(next); setStatus('문의 요약 알림 설정을 저장했습니다.'); setError(''); setAuthRequired(false)
        }) }} />문의 요약 알림 받기 (3시간마다)</label>
        <p className="text-xs text-muted-foreground">한국 시간 0·3·6·9·12·15·18·21시에 안 읽은 문의가 있을 때 개수만 알려드립니다. 내 정보에서 기기 등록과 알림 허용도 필요합니다.</p>
        <Link href="/app/settings" className="text-sm underline">기기 알림 설정</Link>
      </div>
      <div className="flex items-center justify-between"><label className="flex items-center gap-2"><input type="checkbox" checked={unreadOnly} disabled={pending} onChange={event => setUnreadOnly(event.target.checked)} />안 읽은 문의만</label><Button variant="outline" disabled={pending} onClick={() => { router.refresh(); startTransition(() => load()) }}>새로고침</Button></div>
      <div className="divide-y rounded-xl border">{inquiries.map(item => <button key={item.id} disabled={pending} className="w-full space-y-1 p-4 text-left hover:bg-muted" onClick={() => startTransition(async () => {
        const result = await callAction('readInquiry', () => readInquiry(item.id))
        if (!result.data) { fail(result, '문의를 불러오지 못했습니다.'); return }
        setInquiry(result.data); setError(''); router.refresh(); await load()
      })}><span className="text-xs text-primary">{item.read_at ? '읽음' : '안 읽음'}</span><span className="block break-words font-medium">{item.title}</span><span className="text-xs text-muted-foreground">{item.sender.nickname || '닉네임 미설정'} · {contactDate(item.created_at)}</span></button>)}</div>
      {!inquiries.length && !pending && !error && <p className="text-muted-foreground">{unreadOnly ? '안 읽은 문의가 없습니다.' : '접수된 문의가 없습니다.'}</p>}
    </>}
    {pending && <p role="status" className="text-sm text-muted-foreground">처리 중…</p>}
    {more && <Button variant="outline" disabled={pending} onClick={() => startTransition(() => load(false))}>더 보기</Button>}
    {error && !editing && <Button variant="outline" disabled={pending} onClick={() => startTransition(() => load())}>다시 시도</Button>}
    <Dialog open={!!editing} onOpenChange={closeEditor}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
      <DialogTitle>운영자 공지 작성</DialogTitle><DialogDescription>초안을 저장하거나 미리보기 후 발행하세요. 발행해도 사용자 푸시를 자동 발송하지 않습니다.</DialogDescription>
      {editing && <form className="space-y-4" onSubmit={event => { event.preventDefault(); setPreview(true) }}>
        <label className="block space-y-2"><span>구분</span><select value={editing.kind} disabled={pending} onChange={event => changePost({ kind: event.target.value as OperatorPost['kind'] })} className="w-full rounded border bg-background p-2"><option value="notice">공지</option><option value="update">업데이트</option></select></label>
        <label className="block space-y-2"><span>제목</span><Input required maxLength={100} disabled={pending} value={editing.title} onChange={event => changePost({ title: event.target.value })} /></label>
        <label className="block space-y-2"><span>본문</span><textarea required maxLength={20000} disabled={pending} value={editing.body} onChange={event => changePost({ body: event.target.value })} className="min-h-52 w-full rounded border bg-background p-3" /></label>
        {preview && <section aria-label="공지 미리보기" className="space-y-3 rounded-lg border bg-muted/40 p-4"><span className="text-xs">{editing.kind === 'update' ? '업데이트' : '공지'} · {contactDate(editing.published_at || new Date().toISOString())}</span><h2 className="break-words font-bold">{editing.title}</h2><p className="whitespace-pre-wrap break-words leading-relaxed">{editing.body}</p></section>}
        {authRequired && <ReauthenticationNotice />}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="outline" disabled={pending}>미리보기</Button>
          {!editing.published_at && <Button type="button" variant="outline" disabled={pending} onClick={() => save('draft')}>초안 저장</Button>}
          <Button type="button" disabled={pending || !preview} onClick={() => save('published')}>{editing.published_at ? '게시 내용 저장' : '발행'}</Button>
          {editing.published_at && <Button type="button" variant="outline" disabled={pending} onClick={() => save('hidden')}>게시 내리기</Button>}
          {!editing.published_at && posts.some(post => post.id === editing.id) && <Button type="button" variant="destructive" disabled={pending} onClick={() => { if (mutating.current || !window.confirm('이 초안을 삭제할까요?')) return; mutating.current = true; startTransition(async () => {
            try {
              const result = await callAction('deleteDraft', () => deleteDraft(editing.id))
              if (result.error) { fail(result); return }
              setEditing(null); setDirty(false); await load()
            } finally { mutating.current = false }
          }) }}>초안 삭제</Button>}
        </div>
      </form>}
    </DialogContent></Dialog>
    <Dialog open={!!inquiry} onOpenChange={open => { if (!open) setInquiry(null) }}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
      <DialogTitle className="pr-8 leading-relaxed break-words">{inquiry?.title}</DialogTitle><DialogDescription>{inquiry && contactDate(inquiry.created_at)}</DialogDescription>
      {inquiry && <><dl className="space-y-2 rounded-lg bg-muted p-3 text-sm">
        <div><dt className="text-muted-foreground">이메일</dt><dd className="break-words">{inquiry.sender.email || '이메일 없음'}</dd></div>
        <div><dt className="text-muted-foreground">닉네임</dt><dd>{inquiry.sender.nickname || '닉네임 미설정'}</dd></div>
        <div><dt className="text-muted-foreground">공동체 · 직함</dt><dd>{inquiry.sender.communities.length ? inquiry.sender.communities.map(c => <p key={c.id}>{c.name} · {roleLabels[c.role] || c.role}</p>) : '소속 없음 · 해당 없음'}</dd></div>
        <div><dt className="text-muted-foreground">최초 열람</dt><dd>{inquiry.read_at && contactDate(inquiry.read_at)}<span className="block break-all text-xs">운영자 계정: {inquiry.read_by}</span></dd></div>
      </dl><p className="whitespace-pre-wrap break-words leading-relaxed">{inquiry.body}</p></>}
    </DialogContent></Dialog>
  </div>
}
