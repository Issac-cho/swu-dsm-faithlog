'use client'

import ErrorRecovery from '@/components/ErrorRecovery'

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return <html lang="ko"><body><ErrorRecovery error={error} retry={() => window.location.reload()} /></body></html>
}
