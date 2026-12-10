'use client'

import { useEffect, useState } from 'react'
import { usePostUnread } from '@/components/PostUnreadProvider'
import { Button } from '@/components/ui/button'

// Mounted inside DialogContent only after its body is committed, never by list fetch/prefetch.
export default function PostReadReceipt({ postId }: { postId: string }) {
  const { markRead } = usePostUnread()
  const [status, setStatus] = useState<'saving' | 'saved' | 'failed'>('saving')
  useEffect(() => {
    let mounted = true, started = false
    const visible = () => {
      if (started || document.visibilityState !== 'visible') return
      started = true
      void markRead(postId).then(success => { if (mounted) setStatus(success ? 'saved' : 'failed') })
    }
    visible(); document.addEventListener('visibilitychange', visible)
    return () => { mounted = false; document.removeEventListener('visibilitychange', visible) }
  }, [postId, markRead])
  return status === 'failed' ? <div role="status" className="space-y-2 text-sm text-destructive">
    <p>읽음 저장 결과를 확인하지 못했어요. 연결을 확인하고 다시 시도해주세요.</p>
    <Button variant="outline" onClick={() => { setStatus('saving'); void markRead(postId).then(success => setStatus(success ? 'saved' : 'failed')) }}>읽음 저장 다시 시도</Button>
  </div> : <p role="status" className="text-xs text-muted-foreground">{status === 'saving' ? '읽음 상태 확인 중…' : '읽음'}</p>
}
