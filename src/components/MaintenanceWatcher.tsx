'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'

export default function MaintenanceWatcher({ verifyAllowed }: { verifyAllowed: boolean }) {
  const pathname = usePathname()
  useEffect(() => {
    let active = true
    let pending = false
    async function check() {
      if (pending || document.visibilityState === 'hidden') return
      pending = true
      try {
        const response = await fetch('/api/maintenance', { cache: 'no-store', signal: AbortSignal.timeout(8000) })
        if (!response.ok) return
        const { mode } = await response.json()
        if (active && mode !== 'off' && !(mode === 'verify' && verifyAllowed)) window.location.replace('/maintenance')
      } catch { /* Existing requests still pass the server and database guards. */ }
      finally { pending = false }
    }
    void check()
    const timer = setInterval(() => void check(), 30000)
    const focus = () => void check()
    window.addEventListener('focus', focus)
    document.addEventListener('visibilitychange', focus)
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', focus) }
  }, [pathname, verifyAllowed])
  return null
}
