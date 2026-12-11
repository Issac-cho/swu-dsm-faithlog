'use client'

import { useUnsavedChanges } from './useUnsavedChanges'

import { callAction } from '@/lib/client-action'

import { trackAction } from '@/lib/analytics/client'

import { useState } from 'react'
import { Card, CardHeader, CardTitle, CardContent, CardDescription } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { updateCommunityPassword } from './actions'

export default function CommunitySettings({ communityId, initialPassword }: { communityId: string, initialPassword?: string | null }) {
  const [password, setPassword] = useState(initialPassword || '')
  const markSaved = useUnsavedChanges(password)
  const [pending, setPending] = useState(false)
  return (
    <Card>
      <CardHeader>
        <CardTitle>공동체 설정</CardTitle>
        <CardDescription>가입 비밀번호를 설정하세요. (비워두면 비밀번호 없이 가입 가능)</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-2 sm:flex-row max-w-sm"
          onSubmit={async event => {
            event.preventDefault()
            if (pending) return
            const fd = new FormData(event.currentTarget)
            setPending(true)
            const res = await trackAction('updateCommunityPassword', () => callAction('updateCommunityPassword', () => updateCommunityPassword(fd)))
            setPending(false)
            if (res.success) {
              markSaved()
              window.alert('가입 비밀번호가 변경되었습니다.')
            } else {
              window.alert(res.error || '오류가 발생했습니다.')
            }
          }}
        >
          <input type="hidden" name="communityId" value={communityId} />
          <Input
            name="password"
            placeholder="가입 비밀번호"
            aria-label="가입 비밀번호"
            value={password}
            onChange={event => setPassword(event.target.value)}
            disabled={pending}
          />
          <Button type="submit" disabled={pending}>{pending ? '저장 중…' : '저장'}</Button>
        </form>
      </CardContent>
    </Card>
  )
}
