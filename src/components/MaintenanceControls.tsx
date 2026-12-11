'use client'

import { useState } from 'react'

export default function MaintenanceControls() {
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  async function retry() {
    setPending(true)
    try {
      const response = await fetch('/api/maintenance', { cache: 'no-store', signal: AbortSignal.timeout(8000) })
      // Reload the document to discard layouts/prefetches from before the maintenance deployment.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      if (response.ok && (await response.json()).mode === 'off') window.location.assign('/app/dashboard')
      else setMessage('아직 점검 중이에요. 완료 후 다시 이용해주세요.')
    } catch { setMessage('연결을 확인한 뒤 다시 시도해주세요.') }
    finally { setPending(false) }
  }
  return <div className="space-y-3">
    <button className="w-full rounded-lg bg-primary px-4 py-3 text-primary-foreground disabled:opacity-50" onClick={() => void retry()} disabled={pending}>{pending ? '확인 중…' : '다시 확인'}</button>
    <p role="status" className="text-sm text-muted-foreground">{message}</p>
  </div>
}
