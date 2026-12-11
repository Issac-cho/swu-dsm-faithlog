'use client'

import { useState, useTransition } from 'react'
import { logout } from '@/app/auth/actions'
import { Button } from '@/components/ui/button'
import { callAction } from '@/lib/client-action'

export default function LogoutButton() {
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState('')
  return <div>
    <Button variant="ghost" size="sm" disabled={pending} onClick={() => startTransition(async () => {
      setError('')
      const result = await callAction('logout', () => logout())
      if (result?.error) setError(result.error)
    })}>{pending ? '처리 중…' : '로그아웃'}</Button>
    {error && <p role="alert" className="max-w-xs text-xs text-destructive">{error}</p>}
  </div>
}
