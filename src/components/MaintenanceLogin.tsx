'use client'

import { useState } from 'react'
import { login } from '@/app/auth/actions'
import { callAction } from '@/lib/client-action'

export default function MaintenanceLogin() {
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  return <form className="space-y-4" onSubmit={async event => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setPending(true)
    setError('')
    try {
      const result = await callAction('login', () => login(form))
      if (result?.error) setError(result.error)
    } finally { setPending(false) }
  }}>
    <label className="block space-y-2"><span>이메일</span><input className="w-full rounded-md border p-3" name="email" type="email" autoComplete="username" required /></label>
    <label className="block space-y-2"><span>비밀번호</span><input className="w-full rounded-md border p-3" name="password" type="password" autoComplete="current-password" required /></label>
    <p role="alert" className="text-sm text-destructive">{error}</p>
    <button className="w-full rounded-md bg-primary p-3 text-primary-foreground disabled:opacity-50" disabled={pending}>{pending ? '확인 중…' : '운영자 로그인'}</button>
  </form>
}
