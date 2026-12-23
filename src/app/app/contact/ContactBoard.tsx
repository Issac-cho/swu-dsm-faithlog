'use client'

import { useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { Bell, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { callAction } from '@/lib/client-action'
import ReauthenticationNotice from '@/components/ReauthenticationNotice'
import { contactDate, type OperatorPost } from '@/lib/operator-contact'
import PostReadReceipt from './PostReadReceipt'
import { usePostUnread } from '@/components/PostUnreadProvider'
import { contactPost, contactPosts, submitInquiry } from './actions'

export default function ContactBoard({ initial, initialError, initialAuthRequired = false }: { initial: Omit<OperatorPost, 'body'>[]; initialError: string; initialAuthRequired?: boolean }) {
  const unread = usePostUnread()
  const [posts, setPosts] = useState(initial)
  const [more, setMore] = useState(initial.length === 20)
  const [error, setError] = useState(initialError)
  const [authRequired, setAuthRequired] = useState(initialAuthRequired)
  const [message, setMessage] = useState('')
  const [post, setPost] = useState<OperatorPost | null>(null)
  const [writing, setWriting] = useState(false)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const requestId = useRef('')
  const submitting = useRef(false)
  const [pending, startTransition] = useTransition()
  function fail(result: { error?: string; code?: string }, fallback: string) {
    setAuthRequired(result.code === 'authentication')
    setError(result.error || fallback)
  }
  function load(reset = false) {
    startTransition(async () => {
      const result = await callAction('contactPosts', () => contactPosts(reset ? 0 : posts.length))
      if (!result.data) { fail(result, '목록을 불러오지 못했습니다.'); return }
      setPosts(current => reset ? result.data : [...current, ...result.data])
      setMore(result.data.length === 20); setError(''); setAuthRequired(false); void unread.refresh(true)
    })
  }
  function closeWriting(open: boolean) {
    if (pending) return
    if (!open && (title || body) && !window.confirm('작성한 내용을 지울까요?')) return
    setWriting(open)
    if (!open) { setTitle(''); setBody(''); requestId.current = ''; setError('') }
  }
  return <div className="mx-auto max-w-2xl space-y-5 p-4 pb-28 md:p-6 md:pb-28">
    <Link href="/app/settings" className="text-sm underline">내 정보로 돌아가기</Link>
    <h1 className="flex items-center gap-2 text-2xl font-bold"><Bell className="size-6" />운영자 공지</h1>
    <p className="text-sm text-muted-foreground">새로운 업데이트와 서비스 소식을 확인하세요. 문의와 버그 제보는 + 버튼으로 보내주세요.</p>
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <p role="status">{unread.count === null ? (unread.error ? '읽지 않은 소식 수 확인 필요' : '읽지 않은 소식 수 확인 중…') : `읽지 않은 소식 ${unread.count}개`}</p>
      <Button variant="outline" disabled={pending} onClick={() => load(true)}>새로고침</Button>
    </div>
    {unread.error && <p role="status" className="text-sm text-destructive">{unread.count === null ? '미확인 개수를 불러오지 못했어요.' : '미확인 개수를 갱신하지 못해 마지막 확인 상태를 표시합니다.'} 연결을 확인하고 새로고침해주세요.</p>}
    {message && <p role="status" className="text-sm text-primary">{message}</p>}
    {authRequired && !writing && <ReauthenticationNotice />}
    {error && !writing && <div role="alert" className="space-y-2"><p>{error}</p><Button variant="outline" disabled={pending} onClick={() => load(true)}>다시 시도</Button></div>}
    {!posts.length && !error && <p className="py-12 text-center text-muted-foreground">아직 등록된 운영자 공지가 없어요.</p>}
    <div className="divide-y rounded-xl border">{posts.map(item => <button key={item.id} disabled={pending} className="flex w-full items-start gap-3 p-4 text-left hover:bg-muted disabled:opacity-60" onClick={() => startTransition(async () => {
      const result = await callAction('contactPost', () => contactPost(item.id))
      if (!result.data) { fail(result, '공지를 불러오지 못했습니다.'); return }
      setError(''); setAuthRequired(false); setPost(result.data)
    })}>
      <span className="shrink-0 rounded bg-primary/10 px-2 py-1 text-xs text-primary">{item.kind === 'update' ? '업데이트' : '공지'}</span>
      <span className="min-w-0"><span className="block break-words font-medium">{item.title}{unread.unreadIds.includes(item.id) && <span className="ml-2 inline-block text-xs font-semibold text-red-700 dark:text-red-300">미확인</span>}</span><span className="text-xs text-muted-foreground">{item.published_at && contactDate(item.published_at)}</span></span>
    </button>)}</div>
    {more && <Button variant="outline" disabled={pending} onClick={() => load()}>더 보기</Button>}
    <Button className="fixed right-5 bottom-[calc(20px+env(safe-area-inset-bottom))] size-14 rounded-full shadow-lg" aria-label="운영자에게 문의 또는 버그 제보" onClick={() => { requestId.current = crypto.randomUUID(); setError(''); setMessage(''); setWriting(true) }}><Plus className="size-6" /></Button>
    <Dialog open={!!post} onOpenChange={open => { if (!open) setPost(null) }}><DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
      <DialogTitle className="pr-8 leading-relaxed break-words">{post?.title}</DialogTitle>
      <DialogDescription>{post?.kind === 'update' ? '업데이트' : '공지'} · {post?.published_at && contactDate(post.published_at)}{post?.published_at && post.updated_at > post.published_at && ` · 수정 ${contactDate(post.updated_at)}`}</DialogDescription>
      <p className="whitespace-pre-wrap break-words leading-relaxed">{post?.body}</p>
      {post && <PostReadReceipt key={post.id} postId={post.id} />}
    </DialogContent></Dialog>
    <Dialog open={writing} onOpenChange={closeWriting}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
      <DialogTitle>운영자에게 보내기</DialogTitle><DialogDescription>궁금한 점이나 발견한 오류를 알려주세요.</DialogDescription>
      <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (submitting.current) return; submitting.current = true; startTransition(async () => {
        try {
          const result = await callAction('submitInquiry', () => submitInquiry(requestId.current, title, body))
          if (result.error) { fail(result, '메시지를 보내지 못했습니다.'); return }
          setWriting(false); setTitle(''); setBody(''); requestId.current = ''; setError(''); setAuthRequired(false); setMessage('운영자에게 메시지를 보냈어요.')
        } finally { submitting.current = false }
      }) }}>
        <label className="block space-y-2"><span>제목</span><Input required maxLength={100} value={title} disabled={pending} onChange={event => setTitle(event.target.value)} /></label>
        <label className="block space-y-2"><span>본문</span><textarea required maxLength={5000} value={body} disabled={pending} onChange={event => setBody(event.target.value)} placeholder="어떤 화면에서 어떤 문제가 생겼는지 적어주세요." className="min-h-48 w-full rounded-md border bg-background p-3" /></label>
        <p className="text-xs leading-relaxed text-muted-foreground">익명으로 전송되지 않습니다. 이메일, 닉네임, 소속 공동체와 직함이 운영자에게 함께 전달됩니다.</p>
        {authRequired && <ReauthenticationNotice />}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={pending} onClick={() => closeWriting(false)}>취소</Button><Button type="submit" disabled={pending}>{pending ? '보내는 중…' : '보내기'}</Button></div>
      </form>
    </DialogContent></Dialog>
  </div>
}
