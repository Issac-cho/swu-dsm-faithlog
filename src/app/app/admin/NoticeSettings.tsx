'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { callAction } from '@/lib/client-action'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useUnsavedChanges } from './useUnsavedChanges'
import { updateCommunityNotice } from './notice-actions'

export default function NoticeSettings({ communityId, initialBody }: { communityId: string; initialBody: string }) {
  const [body, setBody] = useState(initialBody)
  const [saved, setSaved] = useState(initialBody)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  const count = Array.from(body).length
  const markSaved = useUnsavedChanges(body)

  return <Card><CardHeader><CardTitle>대시보드 공지</CardTitle></CardHeader><CardContent>
    <form className="space-y-3" onSubmit={event => {
      event.preventDefault()
      if (pending || count > 300 || body === saved) return
      const requested = body.trim()
      setMessage(''); setError('')
      startTransition(async () => {
        const result = await callAction('updateCommunityNotice', () => updateCommunityNotice(communityId, body))
        if (result.error) { setError(result.error); return }
        setBody(requested); setSaved(requested); markSaved(requested)
        setMessage('공지를 저장했습니다.')
        router.refresh()
      })
    }}>
      <label className="block space-y-2 text-sm font-medium">공지 내용
        <textarea rows={3} value={body} disabled={pending} aria-describedby="notice-count"
          className="block w-full rounded-md border bg-background p-3 text-base focus-visible:outline-2 focus-visible:outline-ring"
          onChange={event => { setBody(event.target.value); setMessage(''); setError('') }} />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id="notice-count" className={`text-sm ${count > 300 ? 'text-destructive' : 'text-muted-foreground'}`}>{count}/300자 · 비워서 저장하면 숨겨집니다.</p>
        <Button type="submit" disabled={pending || count > 300 || body === saved}>{pending ? '저장 중…' : '저장하기'}</Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {message && <p role="status" className="text-sm">{message}</p>}
    </form>
  </CardContent></Card>
}
