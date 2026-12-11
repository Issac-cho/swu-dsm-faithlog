'use client'

import { callAction } from '@/lib/client-action'

import { trackAction } from '@/lib/analytics/client'

import { Button } from '@/components/ui/button'
import { leaveCommunity } from './actions'
import { useState } from 'react'
import { useRouter } from 'next/navigation'

export default function LeaveCommunityButton({ communityName }: { communityName: string }) {
  const [isPending, setIsPending] = useState(false)
  const router = useRouter()

  const handleLeave = async () => {
    if (!confirm(`정말로 ${communityName} 공동체에서 탈퇴하시겠습니까?`)) return
    
    setIsPending(true)
    try {
      const res = await trackAction('leaveCommunity', () => callAction('leaveCommunity', () => leaveCommunity()))
      if (res?.error) {
        alert('오류가 발생했습니다: ' + res.error)
        setIsPending(false)
      } else if (res?.success && res.redirectUrl) {
        router.push(res.redirectUrl)
      }
    } catch {
      alert('요청 결과를 확인하지 못했습니다. 현재 상태를 확인해주세요.')
      setIsPending(false)
    }
  }

  return (
    <Button 
      variant="destructive" 
      onClick={handleLeave} 
      disabled={isPending}
    >
      {isPending ? '처리중...' : '공동체 탈퇴하기'}
    </Button>
  )
}
